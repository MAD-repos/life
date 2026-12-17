// Shared door worktree, lock, dependency and off-switch helpers used by post-land measurement and pre-land static gates.

import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { git } from "@life/server/src/core/git";
import { sha256Hex } from "@life/server/src/core/hash";
import { takeOwned } from "@life/server/src/core/lock";
import { z } from "zod";
import { readChangedPaths } from "../gates/check-scope";
import { execSyncResult } from "../shared/script-cli";
import { mapPool } from "../shared/worker-pool";
import type { CachedFindingResult, CachedNamingResult } from "./door-gate-diff";
import {
  checkEnvOf,
  firstFailureLineOf,
  isPresent,
  isProcessTimedOutOf,
} from "./door-measure-checks";

interface BaseCacheEntry {
  naming?: CachedNamingResult;
  swiftAst?: CachedFindingResult;
  swiftLint?: CachedFindingResult;
  v: 1;
}

interface DoorWorktreeContext {
  commonDir: string;
  doorDir: string;
  fetchTimeoutMs: number;
  lockStampPath: string;
  now: () => number;
  worktree: string;
}

const ZERO_EXIT = 0;
const SINGLE_WORKER = 1;
const LOCK_POLL_MS = 100;
const DEFAULT_FETCH_TIMEOUT_MS = 60_000;
const MAX_BASE_CACHE_ENTRIES = 16;
const NAMING_CMD = ["python3", "tools/life-naming.py", "--check-all"];

const FindingCeilingSchema = z.object({
  ceiling: z.number(),
  count: z.number(),
  line: z.string(),
});
const ParsedFindingSchema = z.object({
  counts: z.record(z.string(), FindingCeilingSchema),
  diagnostics: z.array(z.string()),
  otherProblems: z.array(z.string()),
});
const BaseCacheSchema = z.object({
  naming: z
    .object({
      failures: z.record(z.string(), z.unknown()),
      isPassed: z.boolean(),
    })
    .optional(),
  swiftAst: z
    .object({ isPassed: z.boolean(), parsed: ParsedFindingSchema })
    .optional(),
  swiftLint: z
    .object({ isPassed: z.boolean(), parsed: ParsedFindingSchema })
    .optional(),
  v: z.literal(1),
});

const isDoorOffFilePresent = async (commonDir: string): Promise<boolean> =>
  await isPresent(join(commonDir, "life-door", "off"));

const isDoorMeasureOff = async (commonDir: string): Promise<boolean> =>
  Bun.env.LIFE_DOOR_MEASURE === "0" || (await isDoorOffFilePresent(commonDir));

const isDoorGateOff = async (commonDir: string): Promise<boolean> =>
  Bun.env.LIFE_DOOR_CHECK === "0" || (await isDoorOffFilePresent(commonDir));

const acquireBoundedLock = async (input: {
  deadline: number;
  every: number;
  lockPath: string;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}): Promise<string | undefined> => {
  const owner = takeOwned(input.lockPath);
  if (typeof owner === "string" && owner.length > 0) {
    return owner;
  }
  if (input.now() >= input.deadline) {
    return undefined;
  }
  await input.sleep(input.every);
  return await acquireBoundedLock(input);
};

/** Scoped prune: removes only the registration matching `worktree`, leaving all other worktrees untouched. */
const pruneStaleWorktreeRegistration = async (
  commonDir: string,
  worktree: string
): Promise<void> => {
  const worktreesDir = join(commonDir, "worktrees");
  if (!(await isPresent(worktreesDir))) {
    return;
  }
  const targetGitdir = resolve(join(worktree, ".git"));
  const entries = await readdir(worktreesDir);
  await mapPool(
    entries,
    SINGLE_WORKER,
    async (entry: string): Promise<void> => {
      const adminDir = join(worktreesDir, entry);
      const gitdirFile = join(adminDir, "gitdir");
      if (!(await isPresent(gitdirFile))) {
        return;
      }
      const recorded = resolve((await readFile(gitdirFile, "utf8")).trim());
      if (recorded === targetGitdir) {
        await rm(adminDir, { force: true, recursive: true });
      }
    }
  );
};

const isWorktreeHealthy = async (
  commonDir: string,
  worktree: string
): Promise<boolean> => {
  if (!(await isPresent(join(worktree, ".git")))) {
    return false;
  }
  const inside = git(worktree, ["rev-parse", "--is-inside-work-tree"]);
  const gitDir = git(worktree, [
    "rev-parse",
    "--path-format=absolute",
    "--git-dir",
  ]);
  if (inside.exitCode !== ZERO_EXIT || gitDir.exitCode !== ZERO_EXIT) {
    return false;
  }
  const expectedPrefix = `${resolve(join(commonDir, "worktrees"))}/`;
  return resolve(gitDir.stdout.toString().trim()).startsWith(expectedPrefix);
};

const ensureCommitPresent = (
  commonDir: string,
  sha: string,
  now: () => number,
  timeoutMs: number
): void => {
  if (
    git(commonDir, ["cat-file", "-e", `${sha}^{commit}`]).exitCode === ZERO_EXIT
  ) {
    return;
  }
  const started = now();
  const fetched = execSyncResult(
    ["git", "-C", commonDir, "fetch", "--quiet", "origin", sha],
    { timeout: timeoutMs }
  );
  const elapsed = Math.round(now() - started);
  const rawCode: unknown = fetched.code;
  if (isProcessTimedOutOf(rawCode, elapsed, timeoutMs)) {
    throw new Error(`git fetch origin ${sha} timed out after ${timeoutMs}ms`);
  }
  if (
    git(commonDir, ["cat-file", "-e", `${sha}^{commit}`]).exitCode !== ZERO_EXIT
  ) {
    throw new Error(`Commit ${sha} is not present in repository`);
  }
};

const checkoutCommit = (worktree: string, sha: string): void => {
  const checked = git(worktree, ["checkout", "--detach", "--force", sha]);
  if (checked.exitCode !== ZERO_EXIT) {
    throw new Error(
      `Failed to checkout ${sha} in door worktree: ${checked.stderr.toString().trim()}`
    );
  }
  git(worktree, ["clean", "-fd", "-e", "node_modules"]);
};

const ensureDoorWorktree = async (
  ctx: DoorWorktreeContext,
  sha: string
): Promise<void> => {
  const { commonDir, fetchTimeoutMs, lockStampPath, now, worktree } = ctx;
  ensureCommitPresent(commonDir, sha, now, fetchTimeoutMs);
  if (await isWorktreeHealthy(commonDir, worktree)) {
    checkoutCommit(worktree, sha);
    return;
  }
  if (await isPresent(worktree)) {
    git(commonDir, ["worktree", "remove", "--force", worktree]);
  }
  await pruneStaleWorktreeRegistration(commonDir, worktree);
  await rm(worktree, { force: true, recursive: true });
  await rm(lockStampPath, { force: true });
  await mkdir(ctx.doorDir, { recursive: true });
  const added = git(commonDir, [
    "worktree",
    "add",
    "--quiet",
    "--detach",
    worktree,
    sha,
  ]);
  if (added.exitCode !== ZERO_EXIT) {
    throw new Error(
      `Failed to create door worktree at ${worktree}: ${added.stderr.toString().trim()}`
    );
  }
};

const ensureDoorDeps = async (
  worktree: string,
  lockStampPath: string,
  now: () => number,
  timeoutMs: number
): Promise<number> => {
  const lockFile = join(worktree, "bun.lock");
  if (!(await isPresent(lockFile))) {
    return 0;
  }
  const desired = sha256Hex(await readFile(lockFile));
  const previous = (await isPresent(lockStampPath))
    ? (await readFile(lockStampPath, "utf8")).trim()
    : "";
  if (
    previous === desired &&
    (await isPresent(join(worktree, "node_modules")))
  ) {
    return 0;
  }
  const started = now();
  const installed = execSyncResult(["bun", "install", "--ignore-scripts"], {
    cwd: worktree,
    env: checkEnvOf(worktree),
    timeout: timeoutMs,
  });
  const elapsed = Math.round(now() - started);
  const rawCode: unknown = installed.code;
  if (isProcessTimedOutOf(rawCode, elapsed, timeoutMs)) {
    throw new Error(
      `bun install --ignore-scripts timed out after ${timeoutMs}ms`
    );
  }
  if (installed.code !== ZERO_EXIT) {
    throw new Error(
      `bun install --ignore-scripts failed (${installed.code}): ${firstFailureLineOf(installed.stdout, installed.stderr)}`
    );
  }
  const temp = `${lockStampPath}.tmp`;
  await writeFile(temp, `${desired}\n`, "utf8");
  await rename(temp, lockStampPath);
  return elapsed;
};

const readCommitChangedPaths = (
  worktree: string,
  sha: string,
  parent: string | undefined
): string[] => {
  if (parent !== undefined) {
    return readChangedPaths(worktree, parent, sha);
  }
  const root = git(worktree, [
    "diff-tree",
    "--no-commit-id",
    "--name-only",
    "-r",
    "-z",
    "--root",
    sha,
  ]);
  if (root.exitCode !== ZERO_EXIT) {
    throw new Error(
      `Cannot read root commit changed paths: ${root.stderr.toString().trim()}`
    );
  }
  return root.stdout.toString().split("\0").filter(Boolean);
};

const readBaseCache = async (
  cacheDir: string,
  baseTree: string
): Promise<BaseCacheEntry | undefined> => {
  const path = join(cacheDir, `${baseTree}.json`);
  if (!(await isPresent(path))) {
    return undefined;
  }
  try {
    return BaseCacheSchema.parse(JSON.parse(await readFile(path, "utf8")));
  } catch {
    return undefined;
  }
};

const pruneBaseCache = async (cacheDir: string): Promise<void> => {
  const names = (await readdir(cacheDir)).filter((name: string): boolean =>
    name.endsWith(".json")
  );
  if (names.length <= MAX_BASE_CACHE_ENTRIES) {
    return;
  }
  const dated = await mapPool(
    names,
    SINGLE_WORKER,
    async (name: string): Promise<{ mtimeMs: number; name: string }> => ({
      mtimeMs: (await stat(join(cacheDir, name))).mtimeMs,
      name,
    })
  );
  const stale = dated
    .toSorted((a, b): number => b.mtimeMs - a.mtimeMs)
    .slice(MAX_BASE_CACHE_ENTRIES);
  await mapPool(
    stale,
    SINGLE_WORKER,
    async (entry: { name: string }): Promise<void> => {
      await rm(join(cacheDir, entry.name), { force: true });
    }
  );
};

const writeBaseCache = async (
  cacheDir: string,
  baseTree: string,
  entry: BaseCacheEntry
): Promise<void> => {
  try {
    await mkdir(cacheDir, { recursive: true });
    const path = join(cacheDir, `${baseTree}.json`);
    const temp = `${path}.${crypto.randomUUID()}.tmp`;
    await writeFile(temp, `${JSON.stringify(entry)}\n`, "utf8");
    await rename(temp, path);
    await pruneBaseCache(cacheDir);
  } catch {
    // Cache writes are best-effort; never fail or refuse a landing on cache I/O.
  }
};

export type { BaseCacheEntry, DoorWorktreeContext };
export {
  acquireBoundedLock,
  checkoutCommit,
  DEFAULT_FETCH_TIMEOUT_MS,
  ensureCommitPresent,
  ensureDoorDeps,
  ensureDoorWorktree,
  isDoorGateOff,
  isDoorMeasureOff,
  isDoorOffFilePresent,
  LOCK_POLL_MS,
  NAMING_CMD,
  pruneStaleWorktreeRegistration,
  readBaseCache,
  readCommitChangedPaths,
  writeBaseCache,
  ZERO_EXIT,
};
