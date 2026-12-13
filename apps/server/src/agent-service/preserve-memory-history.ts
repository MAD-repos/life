import { readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readLinesReverse } from "../core/file-lines";
import type {
  MigrationReport,
  MigrationRoots,
} from "../core/final-migration-contract";
import { sha256Of } from "../core/hash";
import { isObject } from "../core/settings";
import {
  CORRECTIONS as correctionPath,
  READ_REPLIES,
} from "../memory/store/memory-paths";
import {
  isMatterCardRef,
  RETIRED_MATTER_CORRECTION_KINDS,
} from "../records/correction";
import { blockerOf, migrationReportOf } from "./naming-migration-roots";
import {
  inspectMigrationDirectory,
  inspectRegularFile,
  readLstat,
} from "./store/migration-directory";

const CORRECTIONS = basename(correctionPath);
const REPLIES = basename(READ_REPLIES);
const STEP = "B5-B6";

const correctionKind = (row: unknown): string => {
  if (!isObject(row) || typeof row.kind !== "string") {
    throw new Error("Invalid correction record");
  }
  if (row.kind === "deferred") {
    return Object.hasOwn(row, "matter") ||
      (typeof row.ref === "string" && isMatterCardRef(row.ref))
      ? "matterLater"
      : "otherLater";
  }
  if (RETIRED_MATTER_CORRECTION_KINDS.has(row.kind)) {
    return row.kind;
  }
  return ["move-ended", "matter-reopened", "deleted"].includes(row.kind)
    ? row.kind
    : "other";
};

const correctionCounts = (file: string): Record<string, number> => {
  const counts: Record<string, number> = {};
  const lines = readLinesReverse(file, undefined, { withTail: true });
  for (const line of lines) {
    const key =
      line.trim().length === 0
        ? undefined
        : `b5.${correctionKind(JSON.parse(line))}`;
    if (key !== undefined) {
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return counts;
};

const historyPaths = async (memory: string): Promise<string[]> => {
  const folder = join(memory, REPLIES);
  if ((await inspectMigrationDirectory(folder, STEP)).length > 0) {
    throw new Error("Unsafe reply folder");
  }
  const names =
    (await readLstat(folder)) === undefined
      ? []
      : (await readdir(folder)).filter((name: string): boolean =>
          name.endsWith(".jsonl")
        );
  return [
    CORRECTIONS,
    ...names.map((name: string): string => join(REPLIES, name)),
  ];
};
const preservedFiles = async (memory: string): Promise<Map<string, string>> => {
  const paths = await historyPaths(memory);
  const hashes = new Map<string, string>();
  for await (const name of paths) {
    const path = join(memory, name);
    const file = await inspectRegularFile(path, STEP, true);
    if (file.blockers.length > 0) {
      throw new Error("Unsafe historical input");
    }
    if (file.stat) {
      hashes.set(name, await sha256Of(path));
    }
  }
  return hashes;
};

// Neither file family can be rewritten by the vocabulary change. Count raw controls before schema parsing.
export const compareHistoricalMemory = async (
  source: MigrationRoots,
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const memory = join(source.ownerData, "memory");
  try {
    const original = await preservedFiles(memory);
    const staged = await preservedFiles(join(staging.ownerData, "memory"));
    if (!isDeepStrictEqual(original, staged)) {
      return migrationReportOf({}, blockerOf(STEP, "history_mismatch"));
    }
    return migrationReportOf({
      ...correctionCounts(join(memory, CORRECTIONS)),
      "b6.months": original.size - Number(original.has(CORRECTIONS)),
    });
  } catch {
    return migrationReportOf({}, blockerOf(STEP, "unreadable_history"));
  }
};
