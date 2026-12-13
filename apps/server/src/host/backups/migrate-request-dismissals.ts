import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { cloneFileAtomically, writeJson } from "../../core/files";
import { commitMemory } from "../../memory/store/commit-memory";
import { CORRECTIONS } from "../../memory/store/memory-paths";
import { Correction } from "../../records/correction";
import { readEntryStat } from "./migration-snapshot";

const permissionRange = 0o1000;
const relative = join("memory", basename(CORRECTIONS));
const label = /(?<key>"kind"\s*:\s*)"decision-dismissed"/u;
const currentLine = (line: string): string => {
  if (!line.trim()) {
    return line;
  }
  const row: unknown = JSON.parse(line);
  assert(
    row !== null &&
      typeof row === "object" &&
      "kind" in row &&
      typeof row.kind === "string",
    "Invalid correction"
  );
  if (row.kind !== "decision-dismissed") {
    return line;
  }
  const converted = line.replace(label, '$<key>"owner-request-dismissed"');
  const next = Correction.parse(JSON.parse(converted));
  assert(
    next.kind === "owner-request-dismissed" &&
      isDeepStrictEqual({ ...next, kind: row.kind }, row),
    "Dismissal changed"
  );
  return converted;
};
const bytesOf = async (path: string): Promise<string> => {
  const stat = await readEntryStat(path);
  if (!stat?.isFile() || stat.nlink !== 1) {
    throw new Error("Invalid correction file");
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path));
};
const publish = async (
  path: string,
  previous: string,
  next: string
): Promise<void> => {
  const temp = `${path}.dismissals-${crypto.randomUUID()}`;
  try {
    const stat = await readEntryStat(path);
    assert(stat, "Missing correction file");
    await writeFile(temp, next, { flag: "wx", mode: 0o600 });
    await chmod(temp, Number(stat.mode) % permissionRange);
    if ((await bytesOf(temp)) !== next || (await bytesOf(path)) !== previous) {
      throw new Error("Correction file changed");
    }
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
};

const saveAndPublish = async (
  path: string,
  original: string,
  next: string,
  saveTo?: string
): Promise<void> => {
  if (saveTo !== undefined) {
    cloneFileAtomically(path, saveTo);
  }
  const saved = saveTo === undefined ? original : await bytesOf(saveTo);
  assert(saved === original, "Correction backup changed");
  if ((await bytesOf(path)) !== next) {
    await publish(path, original, next);
  }
  assert((await bytesOf(path)) === next, "Correction verification failed");
};
const hasConvertedFile = async (
  path: string,
  saved?: string
): Promise<boolean> => {
  const pending = saved !== undefined && (await readEntryStat(saved));
  if (!(pending || (await readEntryStat(path)))) {
    return false;
  }
  const original = await bytesOf(pending ? saved : path);
  const next = original.split("\n").map(currentLine).join("\n");
  if (original === next) {
    return false;
  }
  await saveAndPublish(path, original, next, pending ? undefined : saved);
  return true;
};

// Ordinary helpers may start while the gateway owns its lock. Only a historical
// record or an interrupted publication requires exclusive startup. Re-read under lock.
const hasDismissalInput = async (
  root: string,
  backup: string
): Promise<boolean> => {
  if (await readEntryStat(join(backup, basename(relative)))) {
    return true;
  }
  const path = join(root, "data", relative);
  if (!(await readEntryStat(path))) {
    return false;
  }
  return label.test(await bytesOf(path));
};

// Called under the application writer locks or on isolated upgrade and restore copies.
export const migrateRequestDismissals = async (
  data: string,
  backup?: string
): Promise<void> => {
  const path = join(data, relative);
  const changed = await hasConvertedFile(
    path,
    backup === undefined ? undefined : join(backup, basename(path))
  );
  if (
    changed &&
    backup !== undefined &&
    (await readEntryStat(join(data, ".git")))
  ) {
    await commitMemory([relative], "Migrate request dismissal labels", data);
  }
};

export const finishDismissals = async (
  root: string,
  lock: (root: string, run: () => Promise<void>) => Promise<void>
): Promise<void> => {
  const backup = join(root, "request-dismissals");
  const marker = join(backup, "complete.json");
  const info = await readEntryStat(backup);
  if (info && !info.isDirectory()) {
    throw new Error("Invalid dismissal backup");
  }
  if (
    (await readEntryStat(marker)) ||
    !(await hasDismissalInput(root, backup))
  ) {
    return;
  }
  await lock(root, async (): Promise<void> => {
    await mkdir(backup, { recursive: true, mode: 0o700 });
    await migrateRequestDismissals(join(root, "data"), backup);
    writeJson(marker, { complete: true });
  });
};
