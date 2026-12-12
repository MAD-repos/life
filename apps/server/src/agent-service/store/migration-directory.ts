import type { Stats } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { MigrationBlocker } from "../../core/final-migration-contract";
import { pathInside } from "../../core/path-inside";
import { isMac, slashed } from "../../core/platform";

// Walk from the filesystem root so no child lookup traverses an untrusted link.
// macOS exposes its system temporary directories through these two fixed aliases.
const directoryProblem = async (path: string): Promise<string | undefined> => {
  const parent = dirname(path);
  if (parent !== path) {
    const problem = await directoryProblem(parent);
    if (problem !== undefined) {
      return problem;
    }
  }
  return await componentProblem(path);
};

const componentProblem = async (
  path: string
): Promise<"not_directory" | "symlink_not_allowed" | undefined> => {
  const info = await lstat(path);
  if (info.isDirectory()) {
    return undefined;
  }
  if (!info.isSymbolicLink()) {
    return "not_directory";
  }
  if (
    isMac &&
    (path === "/var" || path === "/tmp") &&
    (await realpath(path)) === `/private${path}`
  ) {
    return undefined;
  }
  return "symlink_not_allowed";
};

const inspectMigrationDirectory = async (
  path: string,
  step: string
): Promise<MigrationBlocker[]> => {
  if (
    !isAbsolute(path) ||
    path.includes("\0") ||
    slashed(path).split("/").includes("..")
  ) {
    return [{ step, code: "invalid_root_path" }];
  }
  try {
    const problem = await directoryProblem(resolve(path));
    return problem === undefined ? [] : [{ step, code: problem }];
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    return [{ step, code: "directory_unreadable" }];
  }
};

const readLstat = async (targetPath: string): Promise<Stats | undefined> => {
  try {
    return await lstat(targetPath);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
};

const LEADING_SLASHES = /^\/+/u;
const inspectRegularFile = async (
  targetPath: string,
  step: string,
  shouldCheckHardlinks: boolean
): Promise<{
  readonly blockers: MigrationBlocker[];
  readonly stat?: Stats;
}> => {
  const stat = await readLstat(targetPath);
  if (stat === undefined) {
    return { blockers: [] };
  }
  if (stat.isSymbolicLink()) {
    return { blockers: [{ step, code: "symlink_not_allowed" }] };
  }
  if (!stat.isFile()) {
    return { blockers: [{ step, code: "not_regular_file" }] };
  }
  if (shouldCheckHardlinks && stat.nlink > 1) {
    return { blockers: [{ step, code: "hardlink_not_allowed" }] };
  }
  return { blockers: [], stat };
};

const resolveCanonical = async (
  cursor: string,
  tail: readonly string[]
): Promise<string> => {
  if ((await readLstat(cursor)) !== undefined) {
    const base = await realpath(cursor);
    return tail.length === 0 ? base : join(base, ...tail.toReversed());
  }
  const parent = dirname(cursor);
  if (parent === cursor) {
    return cursor;
  }
  const part = cursor.slice(parent.length).replace(LEADING_SLASHES, "");
  return await resolveCanonical(parent, [...tail, part]);
};

const readCanonicalPath = async (targetPath: string): Promise<string> =>
  await resolveCanonical(resolve(targetPath), []);

const isInsideOrEqual = (child: string, ancestor: string): boolean =>
  pathInside(ancestor, child) !== null;

const isOverlappingPath = (left: string, right: string): boolean =>
  isInsideOrEqual(left, right) || isInsideOrEqual(right, left);

export {
  inspectMigrationDirectory,
  inspectRegularFile,
  isInsideOrEqual,
  isOverlappingPath,
  readCanonicalPath,
  readLstat,
};
