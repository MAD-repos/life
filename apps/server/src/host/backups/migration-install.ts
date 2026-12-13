import { mkdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { readJson, writeJson } from "../../core/files";
import { IS_COMPILED_HELPER } from "../../core/helper-environment";
import { releasePath, SERVICES, takeOwned } from "../../core/lock";
import { LIFE_STATE_DIR, OWNER_DATA_DIR } from "../../core/paths";
import { APP_FOLDERS, APP_MACHINE_DIR, isAppState } from "../../core/platform";
import { commitMemory } from "../../memory/store/commit-memory";
import { memoryLockPath } from "../../memory/store/memory-lock";
import { finishDismissals } from "./migrate-request-dismissals";
import type { Converter } from "./migration-snapshot";
import {
  changes,
  fingerprint,
  hasPriorInputs,
  readEntryStat,
  snapshot,
  validateParents,
} from "./migration-snapshot";
import { pointWorktrees } from "./migration-worktrees";

type Checkpoint = (step: string) => void;
const hash = z.string().regex(/^(?:[0-9a-f]{64}|absent)$/u);
const inventory = z
  .array(z.object({ before: hash, after: hash }))
  .length(changes.length);
type Entry = z.infer<typeof inventory>[number];
const journal = "inventory.json";
const active = "naming-in-progress";
const backup = "naming-backup";
const check = async (path: string, digest: string): Promise<void> => {
  if ((await fingerprint(path)) !== digest) {
    throw new Error("Migration content changed");
  }
};
const inspect = async (root: string): Promise<string[]> =>
  await Promise.all(
    changes.map(async ([from, to]) => {
      if (from !== to) {
        await check(join(root, to), "absent");
      }
      return await fingerprint(join(root, from));
    })
  );
const stage = async (
  root: string,
  work: string,
  convert: Converter
): Promise<Entry[]> => {
  const before = await inspect(root);
  await snapshot(
    { state: join(root, "state"), data: join(root, "data") },
    work,
    convert
  );
  await pointWorktrees(root, join(work, "source"), "check");
  const frozen = await inspect(root);
  const rows = await Promise.all(
    changes.map(async ([, to], index) => {
      if (frozen[index] !== before[index]) {
        throw new Error("Migration source changed");
      }
      return {
        before: before[index],
        after: await fingerprint(join(work, "stage", to)),
      };
    })
  );
  return inventory.parse(rows);
};
interface Paths {
  original: string;
  output: string;
  ready: string;
  saved: string;
}
const paths = (root: string, work: string, index: number): Paths => {
  const pair = changes[index];
  if (pair === undefined) {
    throw new Error("Invalid inventory");
  }
  const [from, to] = pair;
  return {
    original: join(root, from),
    saved: join(work, "original", from),
    output: join(root, to),
    ready: join(work, "stage", to),
  };
};
const move = async (
  from: string,
  to: string,
  digest: string
): Promise<void> => {
  await check(from, digest);
  await check(to, "absent");
  if (digest !== "absent") {
    await mkdir(dirname(to), { recursive: true });
    await rename(from, to);
  }
};
const sequential = async <T>(
  items: T[],
  run: (item: T, index: number) => Promise<void>
): Promise<void> => {
  const next = async (index: number): Promise<void> => {
    const item = items[index];
    if (item !== undefined) {
      await run(item, index);
      await next(index + 1);
    }
  };
  await next(0);
};
const recover = async (root: string, work: string): Promise<void> => {
  const file = join(work, journal);
  if (!(await readEntryStat(file))) {
    return;
  }
  const entries = inventory.parse(JSON.parse(await readFile(file, "utf8")));
  await pointWorktrees(root, join(work, "source"), "restore");
  await sequential(entries, async ({ before, after }, index): Promise<void> => {
    const { original, saved, output, ready } = paths(root, work, index);
    if (after !== "absent" && !(await readEntryStat(ready))) {
      await move(output, ready, after);
    }
    if (await readEntryStat(saved)) {
      await move(saved, original, before);
    }
    await check(original, before);
    if (original !== output) {
      await check(output, "absent");
    }
  });
};
const activate = async (
  root: string,
  work: string,
  entries: Entry[],
  checkpoint: Checkpoint
): Promise<void> => {
  writeJson(join(work, journal), entries);
  await sequential(entries, async ({ before, after }, index): Promise<void> => {
    const { original, saved, output, ready } = paths(root, work, index);
    await move(original, saved, before);
    checkpoint("saved");
    await move(ready, output, after);
    checkpoint("installed");
    await check(saved, before);
    await check(output, after);
  });
  await pointWorktrees(root, join(work, "source"), "install");
  checkpoint("registered");
  await rename(work, join(root, backup));
};
const owned = (work: string): void => {
  if (
    readJson<{ version?: number }>(join(work, "transaction.json"))?.version !==
    1
  ) {
    throw new Error("Unknown migration directory");
  }
};
const discard = async (root: string, work: string): Promise<void> => {
  owned(work);
  await recover(root, work);
  const retired = join(root, `naming-aborted-${crypto.randomUUID()}`);
  await rename(work, retired);
  await rm(retired, { recursive: true });
};
const switchFiles = async (
  root: string,
  work: string,
  convert: Converter,
  checkpoint: Checkpoint
): Promise<void> => {
  if (await readEntryStat(work)) {
    await discard(root, work);
    throw new Error("Recovered interrupted migration. Restart to continue.");
  }
  await mkdir(work, { mode: 0o700 });
  writeJson(join(work, "transaction.json"), { version: 1 });
  try {
    const entries = await stage(root, work, convert);
    await activate(root, work, entries, checkpoint);
  } catch (error) {
    await discard(root, work);
    throw error;
  }
};
const locksOf = (root: string): string[] => {
  const memory = memoryLockPath(join(root, "data"));
  return [
    join(root, "migration.lock"),
    join(root, "state", "settings.lock"),
    ...["desk", ...SERVICES.filter((name) => name !== "archive")].map((name) =>
      join(root, `${name}.lock`)
    ),
    `${memory}.night.lock`,
    memory,
  ];
};
const takeLocks = (root: string, held: Map<string, string>): void => {
  for (const path of locksOf(root)) {
    const token = takeOwned(path);
    if (token === null) {
      throw new Error("Migration writer active");
    }
    held.set(path, token);
  }
};
const locked = async (
  root: string,
  run: () => Promise<void>
): Promise<void> => {
  await validateParents(root);
  const held = new Map<string, string>();
  try {
    takeLocks(root, held);
    await run();
  } finally {
    for (const [path, token] of [...held].reverse()) {
      releasePath(path, token);
    }
  }
};
const finish = async (root: string): Promise<void> => {
  owned(join(root, backup));
  const data = join(root, "data");
  const files = changes.filter(([from]) => from.startsWith("data/"));
  const removed = files
    .find(([from, to]) => from !== to)?.[0]
    .slice("data/".length);
  if (await readEntryStat(join(data, ".git"))) {
    await commitMemory(
      files.map(([, to]) => to.slice("data/".length)),
      "Migrate request history and ledger",
      data,
      removed
    );
  }
  writeJson(join(root, backup, "complete.json"), { complete: true });
};
const resume = async (
  root: string,
  work: string,
  convert: Converter,
  checkpoint: Checkpoint
): Promise<void> => {
  if (!(await readEntryStat(join(root, backup)))) {
    await switchFiles(root, work, convert, checkpoint);
  }
  await finish(root);
};
export const installNaming = async (
  root: string,
  convert: Converter,
  checkpoint: Checkpoint = () => undefined
): Promise<void> => {
  const pending = await readEntryStat(join(root, active));
  const saved = await readEntryStat(join(root, backup));
  if (
    !pending &&
    saved?.isDirectory() &&
    (await readEntryStat(join(root, backup, "complete.json")))
  ) {
    return;
  }
  const hasOld =
    !pending &&
    (await hasPriorInputs(
      { state: join(root, "state"), data: join(root, "data") },
      convert
    ));
  if (!(pending || saved || hasOld)) {
    return;
  }
  if (
    (pending && !pending.isDirectory()) ||
    (saved && (!saved.isDirectory() || pending || hasOld))
  ) {
    throw new Error("Conflicting migration state");
  }
  await locked(
    root,
    async (): Promise<void> =>
      await resume(root, join(root, active), convert, checkpoint)
  );
};

export const upgradeInstallation = async (
  root: string,
  converter: Converter
): Promise<void> => {
  await installNaming(root, converter);
  await finishDismissals(root, locked);
};

export const upgradeApp = async (
  convertInstallation: Converter
): Promise<void> => {
  if (
    IS_COMPILED_HELPER &&
    !isAppState(LIFE_STATE_DIR) &&
    LIFE_STATE_DIR === APP_FOLDERS.state &&
    OWNER_DATA_DIR === APP_FOLDERS.data
  ) {
    await upgradeInstallation(APP_MACHINE_DIR, convertInstallation);
  }
};
