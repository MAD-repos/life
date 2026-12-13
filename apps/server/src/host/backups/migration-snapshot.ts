import { Database } from "bun:sqlite";
import {
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isMissing } from "../../core/files";
import type {
  MigrationReport,
  MigrationRoots,
} from "../../core/final-migration-contract";
import { sha256Hex, sha256Of } from "../../core/hash";
import {
  CORRECTIONS,
  LEDGER,
  MATTER_LOG,
  OWNER_REQUESTS,
  READ_REPLIES,
} from "../../memory/store/memory-paths";
import { prepareMigrationSettings } from "./prepare-migration-settings";

const service = "state/desk";
const destination = "state/agent-service";
const chat = "state/chat-changes.sqlite";
const settings = "state/settings.json";
const memory = (path: string): string => join("data", "memory", basename(path));
const changes = [
  [service, destination],
  ["data/memory/decisions.jsonl", memory(OWNER_REQUESTS)],
  [
    "state/watch/seen-decisions.json",
    "state/watch/seen-requests-for-owner.json",
  ],
  [settings, settings],
  [memory(LEDGER), memory(LEDGER)],
  ["state/spending", "state/spending"],
  [chat, chat],
  ...["-journal", "-wal", "-shm"].map((suffix): [string, string] => [
    chat + suffix,
    chat + suffix,
  ]),
] as const;
const evidence = [
  memory(CORRECTIONS),
  memory(READ_REPLIES),
  memory(MATTER_LOG),
];
interface Converter {
  convert: (source: MigrationRoots, stage: MigrationRoots) => Promise<void>;
  isPrior: (folders: Folders) => Promise<boolean>;
}
const requireConversion = (report: MigrationReport): void => {
  if (report.blockers.length > 0) {
    throw new Error(`Conversion refused: ${report.blockers[0]?.code}`);
  }
};

const readEntryStat = async (
  path: string
): Promise<Awaited<ReturnType<typeof lstat>> | undefined> => {
  try {
    return await lstat(path);
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }
    throw error;
  }
};
const directoryDigest = async (path: string): Promise<string> => {
  const children = (await readdir(path)).sort();
  const entries = await Promise.all(
    children.map(async (name) => [name, await fingerprint(join(path, name))])
  );
  return sha256Hex(JSON.stringify(entries));
};
const fingerprint = async (path: string): Promise<string> => {
  const stat = await readEntryStat(path);
  if (!stat) {
    return "absent";
  }
  if (!stat.isDirectory() && (!stat.isFile() || stat.nlink !== 1)) {
    throw new Error("Unsafe migration entry");
  }
  const digest = stat.isDirectory()
    ? await directoryDigest(path)
    : await sha256Of(path);
  return sha256Hex(`${stat.mode}:${digest}`);
};
const validateParents = async (root: string): Promise<void> => {
  const parents = ["", "state", "state/watch", "data", "data/memory"];
  await Promise.all(
    parents.map(async (name): Promise<void> => {
      const path = join(root, name);
      if ((await readEntryStat(path)) && (await realpath(path)) !== path) {
        throw new Error("Linked migration root");
      }
    })
  );
};
const copyEntry = async (
  source: string,
  copy: string,
  name: string
): Promise<void> => {
  const target = join(copy, name);
  const before = await fingerprint(source);
  if (before === "absent") {
    return;
  }
  await mkdir(dirname(target), { recursive: true });
  await cp(source, target, {
    recursive: true,
    force: false,
    errorOnExist: true,
    verbatimSymlinks: true,
  });
  if ((await fingerprint(target)) !== before) {
    throw new Error("Backup mismatch");
  }
};
const rootsOf = (base: string, finalState: string): MigrationRoots => ({
  machine: join(base, "machine"),
  state: join(base, "state"),
  ownerData: join(base, "data"),
  finalState,
});
const finalizeDatabaseCopy = (path: string): void => {
  using db = new Database(path, { create: false, readwrite: true });
  if (
    db.query("pragma journal_mode=delete").values().flat().join() !==
      "delete" ||
    db.query("pragma integrity_check").values().flat().join() !== "ok"
  ) {
    throw new Error("Damaged or busy database copy");
  }
};
// macOS SQLite can leave the shared index behind after checkpoint and close.
// Only private copies reach here. Never remove a journal containing data.
const clearSidecar = async (
  path: string,
  suffix: "-wal" | "-shm"
): Promise<void> => {
  const sidecar = path + suffix;
  const stat = await readEntryStat(sidecar);
  if (!stat) {
    return;
  }
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    (suffix === "-wal" && stat.size > 0)
  ) {
    throw new Error("Unexpected SQLite sidecar after checkpoint");
  }
  await unlink(sidecar);
};
const normalizeDb = async (path: string): Promise<void> => {
  if (!(await readEntryStat(path))) {
    return;
  }
  finalizeDatabaseCopy(path);
  await clearSidecar(path, "-wal");
  await clearSidecar(path, "-shm");
};
const hasPriorSettings = async (state: string): Promise<boolean> => {
  const path = join(state, basename(settings));
  const info = await readEntryStat(path);
  if (!info?.isFile()) {
    return false;
  }
  const raw: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path))
  );
  const prepared = prepareMigrationSettings(raw);
  return (
    Object.hasOwn(prepared.settings, basename(service)) ||
    Object.values(prepared.counts).some((count) => count > 0)
  );
};
const prepare = async (base: string): Promise<void> => {
  await Promise.all(
    ["machine", "state", "data/memory"].map((part) =>
      mkdir(join(base, part), { recursive: true })
    )
  );
  await Promise.all([
    normalizeDb(join(base, chat)),
    normalizeDb(join(base, service, "desk.sqlite")),
  ]);
  const path = join(base, settings);
  if (await readEntryStat(path)) {
    const prepared = prepareMigrationSettings(
      JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path))
      )
    );
    await writeFile(path, JSON.stringify(prepared.settings));
  }
};
interface Folders {
  data: string;
  state: string;
}
const stagedPath = (side: Folders, name: string): string =>
  join(
    name.startsWith("state/") ? side.state : side.data,
    name.slice(name.indexOf("/") + 1)
  );
const hasPriorInputs = async (
  side: Folders,
  adapter?: Converter
): Promise<boolean> => {
  const previous = await Promise.all(
    changes
      .filter(([from, to]) => from !== to)
      .map(([from]) => readEntryStat(stagedPath(side, from)))
  );
  return (
    previous.some(Boolean) ||
    (await hasPriorSettings(side.state)) ||
    (adapter !== undefined && (await adapter.isPrior(side)))
  );
};
const snapshot = async (
  side: Folders,
  work: string,
  convert: Converter,
  finalState = side.state
): Promise<void> => {
  const source = join(work, "source");
  const stage = join(work, "stage");
  const names = [...changes.map(([name]) => name), ...evidence];
  await Promise.all(
    names.map((name) => copyEntry(stagedPath(side, name), source, name))
  );
  await prepare(source);
  await cp(source, stage, { recursive: true });

  await convert.convert(
    rootsOf(source, finalState),
    rootsOf(stage, finalState)
  );
  await Promise.all([
    normalizeDb(join(stage, chat)),
    normalizeDb(join(stage, destination, "agent-service.sqlite")),
  ]);
};

export type { Converter, Folders };
export {
  changes,
  destination,
  fingerprint,
  hasPriorInputs,
  readEntryStat,
  requireConversion,
  service,
  snapshot,
  stagedPath,
  validateParents,
};
