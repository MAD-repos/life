import type { Stats } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import type { MigrationBlocker } from "../../core/final-migration-contract";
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

export const inspectMigrationDirectory = async (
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

export const readLstat = async (
  targetPath: string
): Promise<Stats | undefined> => {
  try {
    return await lstat(targetPath);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
};
