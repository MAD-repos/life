// Post-land static measurement for main landings: runs detached outside the publication lock in one persistent
// worktree under `<git common dir>/life-door/`, under its own bounded lock, and appends one JSON line to `measure.jsonl`.

import { appendFile, mkdir } from "node:fs/promises";
import { loadavg } from "node:os";
import { dirname, join } from "node:path";
import { clock } from "@life/server/src/core/clock";
import { git, gitOut } from "@life/server/src/core/git";
import { releasePath } from "@life/server/src/core/lock";
import { parseScriptArgs } from "../shared/script-cli";
import type { BiomeShaEval } from "./door-measure-biome";
import {
  defaultBiomeOutcomeOf,
  evaluateBiomeAtSha,
  finalizeBiomeAtParent,
} from "./door-measure-biome";
import type {
  CheckMeasurement,
  CheckName,
  CommandRun,
  GateTestsRun,
  MeasureTimeouts,
} from "./door-measure-checks";
import {
  classifyCheckOutcomeOf,
  clipLineOf,
  DEFAULT_TIMEOUTS,
  firstFailureLineOf,
  recheckGateTestsAtParent,
  runCommandInWorktree,
  runGateTestsAt,
  selectGateTestPathsOf,
} from "./door-measure-checks";
import type { DoorWorktreeContext } from "./door-worktree";
import {
  acquireBoundedLock,
  checkoutCommit,
  DEFAULT_FETCH_TIMEOUT_MS,
  ensureCommitPresent,
  ensureDoorDeps,
  ensureDoorWorktree,
  isDoorMeasureOff,
  LOCK_POLL_MS,
  NAMING_CMD,
  readCommitChangedPaths,
  ZERO_EXIT,
} from "./door-worktree";

interface DoorMeasurement {
  at: string;
  checks: Record<CheckName, CheckMeasurement>;
  installMs: number;
  loadAvg: [number, number, number];
  pr: "direct" | number;
  sha: string;
}

interface DoorMeasurementError {
  at: string;
  error: string;
  loadAvg: [number, number, number];
  pr: "direct" | number;
  sha: string;
}

type DoorMeasurementRecord = DoorMeasurement | DoorMeasurementError;

interface ParentRecheckResult {
  biomeCheck: CheckMeasurement;
  gateTestsCheck: CheckMeasurement;
  installMs: number;
  isDupesParentPassed?: boolean;
  isDupesParentTimedOut?: boolean;
  isNamingParentPassed?: boolean;
  isNamingParentTimedOut?: boolean;
}

const FULL_SHA = /^[0-9a-f]{40}$/iu;
const DECIMAL = /^\d+$/u;
const LOAD_DECIMALS = 100;
// 10 min accommodates ~15 burst landings (typical 15-40 s each) or 2 worst-case timed-out runs without polling forever.
const DEFAULT_QUEUE_TIMEOUT_MS = 600_000;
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

const appendMeasurementLine = async (
  logPath: string,
  record: DoorMeasurementRecord
): Promise<void> => {
  await mkdir(dirname(logPath), { recursive: true });
  await appendFile(logPath, `${JSON.stringify(record)}\n`, "utf8");
};

const buildErrorRecordOf = (
  pr: "direct" | number,
  sha: string,
  message: string
): DoorMeasurementError => ({
  at: clock().toISOString(),
  error: clipLineOf(message),
  loadAvg: roundedLoadOf(loadavg()),
  pr,
  sha,
});

interface MeasureContext extends DoorWorktreeContext {
  timeouts: MeasureTimeouts;
}

const readParentSha = (worktree: string, sha: string): string | undefined => {
  const res = git(worktree, ["rev-parse", "--verify", "--quiet", `${sha}^`]);
  if (res.exitCode !== ZERO_EXIT) {
    return undefined;
  }
  const parent = res.stdout.toString().trim().toLowerCase();
  return FULL_SHA.test(parent) ? parent : undefined;
};

const resolveComparisonSha = (
  ctx: MeasureContext,
  resolvedSha: string,
  base: string | undefined
): string | undefined => {
  if (base === undefined) {
    return readParentSha(ctx.worktree, resolvedSha);
  }
  ensureCommitPresent(ctx.commonDir, base, ctx.now, ctx.fetchTimeoutMs);
  return gitOut(ctx.commonDir, [
    "rev-parse",
    "--verify",
    `${base}^{commit}`,
  ]).toLowerCase();
};

interface ShaChecksResult {
  biomeAtSha: BiomeShaEval;
  changed: string[];
  dupesAtSha: CommandRun;
  gateTestsAtSha: GateTestsRun;
  namingAtSha: CommandRun;
  selectedGateTests: string[];
}

const runChecksAtSha = async (
  ctx: MeasureContext,
  resolvedSha: string,
  parentSha: string | undefined
): Promise<ShaChecksResult> => {
  const { doorDir, now, timeouts, worktree } = ctx;
  const changed = readCommitChangedPaths(worktree, resolvedSha, parentSha);
  const namingAtSha = runCommandInWorktree(
    worktree,
    NAMING_CMD,
    now,
    timeouts.namingMs
  );
  const dupesAtSha = runCommandInWorktree(
    worktree,
    DUPES_CMD,
    now,
    timeouts.dupesMs
  );
  const biomeAtSha = await evaluateBiomeAtSha(
    worktree,
    changed,
    now,
    timeouts.biomeMs
  );
  const selectedGateTests = selectGateTestPathsOf(changed);
  const gateTestsAtSha = await runGateTestsAt(
    worktree,
    doorDir,
    selectedGateTests,
    now,
    timeouts.gateTestsMs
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

const recheckGateTestsOutcome = async (
  ctx: MeasureContext,
  shaChecks: ShaChecksResult
): Promise<CheckMeasurement> => {
  if (shaChecks.gateTestsAtSha.isTimedOut) {
    return classifyCheckOutcomeOf({
      firstFailureLine: `timed out after ${shaChecks.gateTestsAtSha.timeoutMs}ms`,
      hasParent: true,
      isFailedAtSha: true,
      isTimedOut: true,
      wallMs: shaChecks.gateTestsAtSha.wallMs,
    });
  }
  if (shaChecks.gateTestsAtSha.code === ZERO_EXIT) {
    return {
      result: "pass",
      wallMs: Math.round(shaChecks.gateTestsAtSha.wallMs),
    };
  }
  return await recheckGateTestsAtParent(
    ctx.worktree,
    ctx.doorDir,
    shaChecks.selectedGateTests,
    shaChecks.gateTestsAtSha,
    ctx.now
  );
};

const recheckCommandAtParent = (
  ctx: MeasureContext,
  run: CommandRun,
  cmd: string[],
  timeoutMs: number
): CommandRun | undefined =>
  run.isTimedOut || run.result.code === ZERO_EXIT
    ? undefined
    : runCommandInWorktree(ctx.worktree, cmd, ctx.now, timeoutMs);

const recheckFailuresAtParent = async (
  ctx: MeasureContext,
  opts: {
    hasBiomeParent: boolean;
    parentSha: string;
    resolvedSha: string;
    shaChecks: ShaChecksResult;
  }
): Promise<ParentRecheckResult> => {
  const { hasBiomeParent, parentSha, resolvedSha, shaChecks } = opts;
  checkoutCommit(ctx.worktree, parentSha);
  const installMs = await ensureDoorDeps(
    ctx.worktree,
    ctx.lockStampPath,
    ctx.now,
    ctx.timeouts.installMs
  );
  const namingParent = recheckCommandAtParent(
    ctx,
    shaChecks.namingAtSha,
    NAMING_CMD,
    ctx.timeouts.namingMs
  );
  const dupesParent = recheckCommandAtParent(
    ctx,
    shaChecks.dupesAtSha,
    DUPES_CMD,
    ctx.timeouts.dupesMs
  );
  const biomeCheck = hasBiomeParent
    ? await finalizeBiomeAtParent(
        ctx.worktree,
        shaChecks.changed,
        shaChecks.biomeAtSha,
        ctx.now
      )
    : defaultBiomeOutcomeOf(shaChecks.biomeAtSha, true);
  const gateTestsCheck = await recheckGateTestsOutcome(ctx, shaChecks);
  checkoutCommit(ctx.worktree, resolvedSha);
  return {
    biomeCheck,
    gateTestsCheck,
    installMs,
    isDupesParentPassed:
      dupesParent === undefined
        ? undefined
        : dupesParent.result.code === ZERO_EXIT && !dupesParent.isTimedOut,
    isDupesParentTimedOut: dupesParent?.isTimedOut,
    isNamingParentPassed:
      namingParent === undefined
        ? undefined
        : namingParent.result.code === ZERO_EXIT && !namingParent.isTimedOut,
    isNamingParentTimedOut: namingParent?.isTimedOut,
  };
};

const outcomeForCommandOf = (
  run: CommandRun,
  hasParent: boolean,
  isParentPassed: boolean | undefined,
  isParentTimedOut: boolean | undefined
): CheckMeasurement => {
  const isTimedOut = run.isTimedOut || isParentTimedOut === true;
  return classifyCheckOutcomeOf({
    firstFailureLine: isTimedOut
      ? `timed out after ${run.timeoutMs}ms`
      : firstFailureLineOf(run.result.stdout, run.result.stderr),
    hasParent,
    isFailedAtSha: run.result.code !== ZERO_EXIT,
    isParentPassed,
    isTimedOut,
    wallMs: run.wallMs,
  });
};

const buildMeasurementOf = (input: {
  hasParent: boolean;
  installMs: number;
  parentResult?: ParentRecheckResult;
  pr: "direct" | number;
  resolvedSha: string;
  shaChecks: ShaChecksResult;
}): DoorMeasurement => {
  const { hasParent, installMs, parentResult, pr, resolvedSha, shaChecks } =
    input;
  const defaultGateTests = classifyCheckOutcomeOf({
    firstFailureLine: shaChecks.gateTestsAtSha.isTimedOut
      ? `timed out after ${shaChecks.gateTestsAtSha.timeoutMs}ms`
      : (shaChecks.gateTestsAtSha.failures[0]?.line ??
        firstFailureLineOf(
          shaChecks.gateTestsAtSha.stdout,
          shaChecks.gateTestsAtSha.stderr
        )),
    hasParent,
    isFailedAtSha: shaChecks.gateTestsAtSha.code !== ZERO_EXIT,
    isTimedOut: shaChecks.gateTestsAtSha.isTimedOut,
    wallMs: shaChecks.gateTestsAtSha.wallMs,
  });
  return {
    at: clock().toISOString(),
    checks: {
      biome:
        parentResult?.biomeCheck ??
        defaultBiomeOutcomeOf(shaChecks.biomeAtSha, hasParent),
      dupes: outcomeForCommandOf(
        shaChecks.dupesAtSha,
        hasParent,
        parentResult?.isDupesParentPassed,
        parentResult?.isDupesParentTimedOut
      ),
      "gate-tests": parentResult?.gateTestsCheck ?? defaultGateTests,
      naming: outcomeForCommandOf(
        shaChecks.namingAtSha,
        hasParent,
        parentResult?.isNamingParentPassed,
        parentResult?.isNamingParentTimedOut
      ),
    },
    installMs,
    loadAvg: roundedLoadOf(loadavg()),
    pr,
    sha: resolvedSha,
  };
};

const parentRecheckFlagsOf = (
  shaChecks: ShaChecksResult,
  hasParent: boolean
): { hasBiomeParent: boolean; hasParentCheck: boolean } => {
  const hasBiomeParent =
    hasParent &&
    !shaChecks.biomeAtSha.isTimedOut &&
    (shaChecks.biomeAtSha.isGlobal
      ? shaChecks.biomeAtSha.ceilingProblemsAtSha.length > 0
      : shaChecks.biomeAtSha.findingsAtSha.length > 0);
  const hasParentCheck =
    hasParent &&
    ((shaChecks.namingAtSha.result.code !== ZERO_EXIT &&
      !shaChecks.namingAtSha.isTimedOut) ||
      (shaChecks.dupesAtSha.result.code !== ZERO_EXIT &&
        !shaChecks.dupesAtSha.isTimedOut) ||
      (shaChecks.gateTestsAtSha.code !== ZERO_EXIT &&
        !shaChecks.gateTestsAtSha.isTimedOut) ||
      hasBiomeParent);
  return { hasBiomeParent, hasParentCheck };
};

const measureCommitInWorktree = async (
  ctx: MeasureContext,
  pr: "direct" | number,
  resolvedSha: string,
  base?: string
): Promise<DoorMeasurement> => {
  const initialInstallMs = await ensureDoorDeps(
    ctx.worktree,
    ctx.lockStampPath,
    ctx.now,
    ctx.timeouts.installMs
  );
  const parentSha = resolveComparisonSha(ctx, resolvedSha, base);
  const shaChecks = await runChecksAtSha(ctx, resolvedSha, parentSha);
  const { hasBiomeParent, hasParentCheck } = parentRecheckFlagsOf(
    shaChecks,
    parentSha !== undefined
  );
  const parentResult =
    hasParentCheck && parentSha !== undefined
      ? await recheckFailuresAtParent(ctx, {
          hasBiomeParent,
          parentSha,
          resolvedSha,
          shaChecks,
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

const executeLockedMeasure = async (input: {
  base?: string;
  commonDir: string;
  doorDir: string;
  fetchTimeoutMs: number;
  logPath: string;
  now: () => number;
  pr: "direct" | number;
  sha: string;
  timeouts: MeasureTimeouts;
}): Promise<DoorMeasurementRecord | undefined> => {
  if (await isDoorMeasureOff(input.commonDir)) {
    return undefined;
  }
  const ctx: MeasureContext = {
    commonDir: input.commonDir,
    doorDir: input.doorDir,
    fetchTimeoutMs: input.fetchTimeoutMs,
    lockStampPath: join(input.doorDir, "bun-lock.sha256"),
    now: input.now,
    timeouts: input.timeouts,
    worktree: join(input.doorDir, "worktree"),
  };
  let recordedSha = input.sha;
  try {
    ensureCommitPresent(ctx.commonDir, input.sha, ctx.now, ctx.fetchTimeoutMs);
    const resolvedSha = gitOut(ctx.commonDir, [
      "rev-parse",
      "--verify",
      `${input.sha}^{commit}`,
    ]).toLowerCase();
    recordedSha = resolvedSha;
    await ensureDoorWorktree(ctx, resolvedSha);
    const measurement = await measureCommitInWorktree(
      ctx,
      input.pr,
      resolvedSha,
      input.base
    );
    await appendMeasurementLine(input.logPath, measurement);
    return measurement;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const errRecord = buildErrorRecordOf(input.pr, recordedSha, message);
    await appendMeasurementLine(input.logPath, errRecord);
    return errRecord;
  }
};

interface MeasureRunOptions {
  base?: string;
  commonDir?: string;
  fetchTimeoutMs?: number;
  logPath?: string;
  now?: () => number;
  pr: "direct" | number;
  queueTimeoutMs?: number;
  sha: string;
  sleep?: (ms: number) => Promise<void>;
  timeouts?: Partial<MeasureTimeouts>;
}

const runDoorMeasure = async (
  opts: MeasureRunOptions
): Promise<DoorMeasurementRecord | undefined> => {
  const now = opts.now ?? ((): number => performance.now());
  const sleep =
    opts.sleep ?? (async (ms: number): Promise<void> => Bun.sleep(ms));
  const timeouts: MeasureTimeouts = { ...DEFAULT_TIMEOUTS, ...opts.timeouts };
  const commonDir =
    opts.commonDir ??
    gitOut(".", ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const doorDir = join(commonDir, "life-door");
  const logPath = opts.logPath ?? join(doorDir, "measure.jsonl");
  if (await isDoorMeasureOff(commonDir)) {
    return undefined;
  }
  await mkdir(doorDir, { recursive: true });
  const lockPath = join(doorDir, "measure.lock");
  const queueTimeoutMs = opts.queueTimeoutMs ?? DEFAULT_QUEUE_TIMEOUT_MS;
  const owner = await acquireBoundedLock({
    deadline: now() + queueTimeoutMs,
    every: LOCK_POLL_MS,
    lockPath,
    now,
    sleep,
  });
  if (owner === undefined) {
    const queuedErr = buildErrorRecordOf(opts.pr, opts.sha, "queue timeout");
    await appendMeasurementLine(logPath, queuedErr);
    return queuedErr;
  }
  try {
    return await executeLockedMeasure({
      base: opts.base,
      commonDir,
      doorDir,
      fetchTimeoutMs: opts.fetchTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
      logPath,
      now,
      pr: opts.pr,
      sha: opts.sha,
      timeouts,
    });
  } finally {
    releasePath(lockPath, owner);
  }
};

const runCli = async (): Promise<void> => {
  const { values } = parseScriptArgs({
    options: {
      base: { type: "string" },
      "common-dir": { type: "string" },
      log: { type: "string" },
      print: { type: "boolean" },
      sha: { type: "string" },
      target: { type: "string" },
    },
    usage:
      "Usage: bun scripts/doors/door-measure.ts --target <pr|direct> --sha <sha> [--base <sha>] [--common-dir <path>] [--log <path>] [--print]",
  });
  const target = values.target?.trim() ?? "";
  const sha = values.sha?.trim() ?? "";
  if (!(target && sha)) {
    throw new Error("Both --target and --sha are required");
  }
  const record = await runDoorMeasure({
    base: values.base?.trim() || undefined,
    commonDir: values["common-dir"]?.trim() || undefined,
    logPath: values.log?.trim() || undefined,
    pr: parseTarget(target),
    sha,
  });
  if (values.print === true && record !== undefined) {
    process.stdout.write(`${JSON.stringify(record)}\n`);
  }
};

if (import.meta.main) {
  await runCli();
}

export type { DoorMeasurement, DoorMeasurementError, DoorMeasurementRecord };
export { parseTarget, runDoorMeasure };
