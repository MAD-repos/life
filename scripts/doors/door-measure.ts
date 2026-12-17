// Post-land static measurement for main landings: runs detached outside the publication lock in one persistent
// worktree under `<git common dir>/life-door/`, under its own lock, and appends one JSON line to `measure.jsonl`.

import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { loadavg } from "node:os";
import { join, resolve } from "node:path";
import { clock } from "@life/server/src/core/clock";
import { git, gitOut } from "@life/server/src/core/git";
import { sha256Hex } from "@life/server/src/core/hash";
import { oneAtATimeAcross } from "@life/server/src/core/lock";
import { readChangedPaths } from "../gates/check-scope";
import { execSyncResult, parseScriptArgs } from "../shared/script-cli";
import { mapPool } from "../shared/worker-pool";
import type {
  BiomeShaEval,
  CheckMeasurement,
  CheckName,
  CommandResult,
  GateTestsRun,
} from "./door-measure-checks";
import {
  checkEnvOf,
  classifyCheckOutcomeOf,
  defaultBiomeOutcomeOf,
  evaluateBiomeAtSha,
  finalizeBiomeAtParent,
  firstFailureLineOf,
  isPresent,
  recheckGateTestsAtParent,
  runCommandInWorktree,
  runGateTestsAt,
  selectGateTestPathsOf,
} from "./door-measure-checks";

interface DoorMeasurement {
  at: string;
  checks: Record<CheckName, CheckMeasurement>;
  installMs: number;
  loadAvg: [number, number, number];
  pr: "direct" | number;
  sha: string;
}

interface MeasureRunOptions {
  commonDir?: string;
  logPath?: string;
  now?: () => number;
  pr: "direct" | number;
  repoRoot?: string;
  sha: string;
}

interface ShaChecksResult {
  biomeAtSha: BiomeShaEval;
  changed: string[];
  dupesAtSha: { result: CommandResult; wallMs: number };
  gateTestsAtSha: GateTestsRun;
  namingAtSha: { result: CommandResult; wallMs: number };
  selectedGateTests: string[];
}

const FULL_SHA = /^[0-9a-f]{40}$/iu;
const DECIMAL = /^\d+$/u;
const ZERO_EXIT = 0;
const SINGLE_WORKER = 1;
const LOAD_DECIMALS = 100;
const NAMING_CMD = ["python3", "tools/life-naming.py", "--check-all"];
const DUPES_CMD = ["bun", "run", "check:dupes"];

/** Parses target (`<pr-number>` or `direct`). Pure. */
const parseTarget = (raw: string): "direct" | number => {
  const trimmed = raw.trim();
  if (trimmed === "direct") {
    return "direct";
  }
  if (DECIMAL.test(trimmed)) {
    return Number(trimmed);
  }
  throw new Error(`Invalid target "${raw}": expected PR number or "direct"`);
};

const roundedLoadOf = (raw: readonly number[]): [number, number, number] => [
  Math.round((raw[0] ?? 0) * LOAD_DECIMALS) / LOAD_DECIMALS,
  Math.round((raw[1] ?? 0) * LOAD_DECIMALS) / LOAD_DECIMALS,
  Math.round((raw[2] ?? 0) * LOAD_DECIMALS) / LOAD_DECIMALS,
];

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

const ensureCommitPresent = (repoRoot: string, sha: string): void => {
  if (
    git(repoRoot, ["cat-file", "-e", `${sha}^{commit}`]).exitCode === ZERO_EXIT
  ) {
    return;
  }
  git(repoRoot, ["fetch", "--quiet", "origin", sha]);
  if (
    git(repoRoot, ["cat-file", "-e", `${sha}^{commit}`]).exitCode !== ZERO_EXIT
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
  repoRoot: string,
  commonDir: string,
  worktree: string,
  lockStampPath: string,
  sha: string
): Promise<void> => {
  ensureCommitPresent(repoRoot, sha);
  if (await isWorktreeHealthy(commonDir, worktree)) {
    checkoutCommit(worktree, sha);
    return;
  }
  if (await isPresent(worktree)) {
    git(repoRoot, ["worktree", "remove", "--force", worktree]);
  }
  await pruneStaleWorktreeRegistration(commonDir, worktree);
  await rm(worktree, { force: true, recursive: true });
  await rm(lockStampPath, { force: true });
  await mkdir(join(commonDir, "life-door"), { recursive: true });
  const added = git(repoRoot, [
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
  now: () => number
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
  });
  const elapsed = Math.round(now() - started);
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

const readParentSha = (worktree: string, sha: string): string | undefined => {
  const res = git(worktree, ["rev-parse", "--verify", "--quiet", `${sha}^`]);
  if (res.exitCode !== ZERO_EXIT) {
    return undefined;
  }
  const parent = res.stdout.toString().trim().toLowerCase();
  return FULL_SHA.test(parent) ? parent : undefined;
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

const runChecksAtSha = async (input: {
  doorDir: string;
  now: () => number;
  parentSha: string | undefined;
  resolvedSha: string;
  worktree: string;
}): Promise<ShaChecksResult> => {
  const { doorDir, now, parentSha, resolvedSha, worktree } = input;
  const changed = readCommitChangedPaths(worktree, resolvedSha, parentSha);
  const namingAtSha = runCommandInWorktree(worktree, NAMING_CMD, now);
  const dupesAtSha = runCommandInWorktree(worktree, DUPES_CMD, now);
  const biomeAtSha = await evaluateBiomeAtSha(worktree, changed, now);
  const selectedGateTests = selectGateTestPathsOf(changed);
  const gateTestsAtSha = await runGateTestsAt(
    worktree,
    doorDir,
    selectedGateTests,
    now
  );
  return {
    biomeAtSha,
    changed,
    dupesAtSha,
    gateTestsAtSha,
    namingAtSha,
    selectedGateTests,
  };
};

const recheckFailuresAtParent = async (input: {
  doorDir: string;
  hasBiomeParent: boolean;
  lockStampPath: string;
  now: () => number;
  parentSha: string;
  resolvedSha: string;
  shaChecks: ShaChecksResult;
  worktree: string;
}): Promise<{
  biomeCheck: CheckMeasurement;
  gateTestsCheck: CheckMeasurement;
  installMs: number;
  isDupesParentPassed?: boolean;
  isNamingParentPassed?: boolean;
}> => {
  const {
    doorDir,
    hasBiomeParent,
    lockStampPath,
    now,
    parentSha,
    resolvedSha,
    shaChecks,
    worktree,
  } = input;
  checkoutCommit(worktree, parentSha);
  const installMs = await ensureDoorDeps(worktree, lockStampPath, now);
  const isNamingParentPassed =
    shaChecks.namingAtSha.result.code === ZERO_EXIT
      ? undefined
      : runCommandInWorktree(worktree, NAMING_CMD, now).result.code ===
        ZERO_EXIT;
  const isDupesParentPassed =
    shaChecks.dupesAtSha.result.code === ZERO_EXIT
      ? undefined
      : runCommandInWorktree(worktree, DUPES_CMD, now).result.code ===
        ZERO_EXIT;
  const biomeCheck = hasBiomeParent
    ? await finalizeBiomeAtParent(
        worktree,
        shaChecks.changed,
        shaChecks.biomeAtSha,
        now
      )
    : defaultBiomeOutcomeOf(shaChecks.biomeAtSha, true);
  const gateTestsCheck =
    shaChecks.gateTestsAtSha.code === ZERO_EXIT
      ? {
          result: "pass" as const,
          wallMs: Math.round(shaChecks.gateTestsAtSha.wallMs),
        }
      : await recheckGateTestsAtParent(
          worktree,
          doorDir,
          shaChecks.selectedGateTests,
          shaChecks.gateTestsAtSha,
          now
        );
  checkoutCommit(worktree, resolvedSha);
  return {
    biomeCheck,
    gateTestsCheck,
    installMs,
    isDupesParentPassed,
    isNamingParentPassed,
  };
};

const buildMeasurementOf = (input: {
  hasParent: boolean;
  installMs: number;
  parentResult?: {
    biomeCheck: CheckMeasurement;
    gateTestsCheck: CheckMeasurement;
    isDupesParentPassed?: boolean;
    isNamingParentPassed?: boolean;
  };
  pr: "direct" | number;
  resolvedSha: string;
  shaChecks: ShaChecksResult;
}): DoorMeasurement => {
  const { hasParent, installMs, parentResult, pr, resolvedSha, shaChecks } =
    input;
  return {
    at: clock().toISOString(),
    checks: {
      biome:
        parentResult?.biomeCheck ??
        defaultBiomeOutcomeOf(shaChecks.biomeAtSha, hasParent),
      dupes: classifyCheckOutcomeOf({
        firstFailureLine: firstFailureLineOf(
          shaChecks.dupesAtSha.result.stdout,
          shaChecks.dupesAtSha.result.stderr
        ),
        hasParent,
        isFailedAtSha: shaChecks.dupesAtSha.result.code !== ZERO_EXIT,
        isParentPassed: parentResult?.isDupesParentPassed,
        wallMs: shaChecks.dupesAtSha.wallMs,
      }),
      "gate-tests":
        parentResult?.gateTestsCheck ??
        classifyCheckOutcomeOf({
          firstFailureLine:
            shaChecks.gateTestsAtSha.failures[0]?.line ??
            firstFailureLineOf(
              shaChecks.gateTestsAtSha.stdout,
              shaChecks.gateTestsAtSha.stderr
            ),
          hasParent,
          isFailedAtSha: shaChecks.gateTestsAtSha.code !== ZERO_EXIT,
          wallMs: shaChecks.gateTestsAtSha.wallMs,
        }),
      naming: classifyCheckOutcomeOf({
        firstFailureLine: firstFailureLineOf(
          shaChecks.namingAtSha.result.stdout,
          shaChecks.namingAtSha.result.stderr
        ),
        hasParent,
        isFailedAtSha: shaChecks.namingAtSha.result.code !== ZERO_EXIT,
        isParentPassed: parentResult?.isNamingParentPassed,
        wallMs: shaChecks.namingAtSha.wallMs,
      }),
    },
    installMs,
    loadAvg: roundedLoadOf(loadavg()),
    pr,
    sha: resolvedSha,
  };
};

const measureCommitInWorktree = async (input: {
  doorDir: string;
  lockStampPath: string;
  now: () => number;
  pr: "direct" | number;
  resolvedSha: string;
  worktree: string;
}): Promise<DoorMeasurement> => {
  const { doorDir, lockStampPath, now, pr, resolvedSha, worktree } = input;
  const initialInstallMs = await ensureDoorDeps(worktree, lockStampPath, now);
  const parentSha = readParentSha(worktree, resolvedSha);
  const shaChecks = await runChecksAtSha({
    doorDir,
    now,
    parentSha,
    resolvedSha,
    worktree,
  });
  const hasBiomeParent =
    parentSha !== undefined &&
    (shaChecks.biomeAtSha.isGlobal
      ? shaChecks.biomeAtSha.ceilingProblemsAtSha.length > 0
      : shaChecks.biomeAtSha.findingsAtSha.length > 0);
  const hasParentCheck =
    parentSha !== undefined &&
    (shaChecks.namingAtSha.result.code !== ZERO_EXIT ||
      shaChecks.dupesAtSha.result.code !== ZERO_EXIT ||
      shaChecks.gateTestsAtSha.code !== ZERO_EXIT ||
      hasBiomeParent);
  const parentResult = hasParentCheck
    ? await recheckFailuresAtParent({
        doorDir,
        hasBiomeParent,
        lockStampPath,
        now,
        parentSha,
        resolvedSha,
        shaChecks,
        worktree,
      })
    : undefined;
  return buildMeasurementOf({
    hasParent: parentSha !== undefined,
    installMs: initialInstallMs + (parentResult?.installMs ?? 0),
    parentResult,
    pr,
    resolvedSha,
    shaChecks,
  });
};

const runDoorMeasure = async (
  opts: MeasureRunOptions
): Promise<DoorMeasurement> => {
  const now = opts.now ?? ((): number => performance.now());
  const repoRoot =
    opts.repoRoot ?? gitOut(".", ["rev-parse", "--show-toplevel"]);
  const commonDir =
    opts.commonDir ??
    gitOut(repoRoot, [
      "rev-parse",
      "--path-format=absolute",
      "--git-common-dir",
    ]);
  const doorDir = join(commonDir, "life-door");
  const worktree = join(doorDir, "worktree");
  const lockStampPath = join(doorDir, "bun-lock.sha256");
  const logPath = opts.logPath ?? join(doorDir, "measure.jsonl");
  await mkdir(doorDir, { recursive: true });
  const inDoorTurn = oneAtATimeAcross(join(doorDir, "measure.lock"));

  return await inDoorTurn(async (): Promise<DoorMeasurement> => {
    const resolvedSha = gitOut(repoRoot, [
      "rev-parse",
      "--verify",
      `${opts.sha}^{commit}`,
    ]).toLowerCase();
    await ensureDoorWorktree(
      repoRoot,
      commonDir,
      worktree,
      lockStampPath,
      resolvedSha
    );
    const measurement = await measureCommitInWorktree({
      doorDir,
      lockStampPath,
      now,
      pr: opts.pr,
      resolvedSha,
      worktree,
    });
    await appendFile(logPath, `${JSON.stringify(measurement)}\n`, "utf8");
    return measurement;
  });
};

const runCli = async (): Promise<void> => {
  const { values } = parseScriptArgs({
    options: {
      "common-dir": { type: "string" },
      log: { type: "string" },
      print: { type: "boolean" },
      sha: { type: "string" },
      target: { type: "string" },
    },
    usage:
      "Usage: bun scripts/doors/door-measure.ts --target <pr|direct> --sha <sha> [--common-dir <path>] [--log <path>] [--print]",
  });
  const target = values.target?.trim() ?? "";
  const sha = values.sha?.trim() ?? "";
  if (!(target && sha)) {
    throw new Error("Both --target and --sha are required");
  }
  const measurement = await runDoorMeasure({
    commonDir: values["common-dir"]?.trim() || undefined,
    logPath: values.log?.trim() || undefined,
    pr: parseTarget(target),
    sha,
  });
  if (values.print === true) {
    process.stdout.write(`${JSON.stringify(measurement)}\n`);
  }
};

if (import.meta.main) {
  await runCli();
}

export type { DoorMeasurement };
export { parseTarget, pruneStaleWorktreeRegistration, runDoorMeasure };
