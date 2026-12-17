// Pre-land refusing static gate for main PRs: runs fast static checks (naming, Biome on changed files + ceilings,
// and Swift AST + SwiftLint ceilings when Swift changes) against the proposed merged tree, marks each failure new or
// inherited against main's tip (caching main's results by tree SHA), and refuses (exit 2) only on new failures.

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { git, gitOut } from "@life/server/src/core/git";
import { releasePath } from "@life/server/src/core/lock";
import { readChangedPaths } from "../gates/check-scope";
import { parseScriptArgs } from "../shared/script-cli";
import type {
  CachedFindingResult,
  CachedNamingResult,
  DoorGateReport,
  GateCheckName,
  GateCheckOutcome,
  ParsedNamingEval,
  ParsedSwiftEval,
} from "./door-gate-diff";
import {
  evaluateNamingRunOf,
  evaluateSwiftRunOf,
  formatRefusalMessageOf,
  resolveNamingWithBase,
  resolveSwiftWithBase,
  selectDoorGateChecksOf,
} from "./door-gate-diff";
import type { BiomeShaEval } from "./door-measure-biome";
import {
  defaultBiomeOutcomeOf,
  evaluateBiomeAtSha,
  finalizeBiomeAtParent,
} from "./door-measure-biome";
import type { CheckMeasurement } from "./door-measure-checks";
import { clipLineOf, runCommandInWorktree } from "./door-measure-checks";
import type { BaseCacheEntry, DoorWorktreeContext } from "./door-worktree";
import {
  acquireBoundedLock,
  checkoutCommit,
  DEFAULT_FETCH_TIMEOUT_MS,
  ensureCommitPresent,
  ensureDoorDeps,
  ensureDoorWorktree,
  isDoorGateOff,
  LOCK_POLL_MS,
  NAMING_CMD,
  readBaseCache,
  writeBaseCache,
  ZERO_EXIT,
} from "./door-worktree";

interface GateTimeouts {
  biomeMs: number;
  installMs: number;
  namingMs: number;
  swiftAstMs: number;
  swiftLintMs: number;
}

interface DoorGateOptions {
  base: string;
  commonDir?: string;
  fetchTimeoutMs?: number;
  now?: () => number;
  platform?: NodeJS.Platform;
  pr?: string;
  queueTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  timeouts?: Partial<GateTimeouts>;
  tree: string;
}

interface CandidateEvals {
  biome: { error?: GateCheckOutcome; eval?: BiomeShaEval };
  naming: ParsedNamingEval;
  swiftAst?: ParsedSwiftEval;
  swiftLint?: ParsedSwiftEval;
}

interface BaseRecheckOutcome {
  baseNaming?: CachedNamingResult | ParsedNamingEval;
  baseSwiftAst?: CachedFindingResult | ParsedSwiftEval;
  baseSwiftLint?: CachedFindingResult | ParsedSwiftEval;
  biomeOutcome?: GateCheckOutcome;
  installMs: number;
  isBaseCacheHit: boolean;
}

interface RecheckPlan {
  isBaseCacheHit: boolean;
  shouldCheckAst: boolean;
  shouldCheckBiome: boolean;
  shouldCheckLint: boolean;
  shouldCheckNaming: boolean;
}

const DOOR_GATE_REFUSE_EXIT = 2;
const DEFAULT_GATE_QUEUE_TIMEOUT_MS = 30_000;
const SWIFT_AST_CMD = ["bun", "scripts/gates/swift-ast.ts"];
const SWIFT_LINT_CMD = ["bun", "scripts/gates/swift-lint.ts"];
const SWIFT_AST_BASELINE = "scripts/gates/swift-ast-baseline.json";
const SWIFT_LINT_BASELINE = "scripts/gates/swiftlint-baseline.json";
const DEFAULT_GATE_TIMEOUTS: GateTimeouts = {
  biomeMs: 45_000,
  installMs: 120_000,
  namingMs: 45_000,
  swiftAstMs: 30_000,
  swiftLintMs: 30_000,
};

const emptyChecksOf = (): Record<GateCheckName, GateCheckOutcome> => ({
  biome: { result: "skipped", wallMs: 0 },
  naming: { result: "skipped", wallMs: 0 },
  "swift-ast": { result: "skipped", wallMs: 0 },
  "swift-lint": { result: "skipped", wallMs: 0 },
});

const shortReportOf = (input: {
  base: string;
  baseTree?: string;
  candidateTree: string;
  error?: string;
  pr?: string;
  verdict: DoorGateReport["verdict"];
  wallMs: number;
}): DoorGateReport => ({
  base: input.base,
  baseTree: input.baseTree ?? "",
  candidateTree: input.candidateTree,
  checks: emptyChecksOf(),
  ...(input.error === undefined ? {} : { error: input.error }),
  installMs: 0,
  isBaseCacheHit: false,
  pr: input.pr,
  verdict: input.verdict,
  wallMs: input.wallMs,
});

const toGateBiomeOutcomeOf = (m: CheckMeasurement): GateCheckOutcome => ({
  firstFailureLine: m.firstFailureLine,
  origin: m.origin,
  result: m.result,
  wallMs: m.wallMs,
});

const safeEvaluateBiome = async (
  worktree: string,
  changed: readonly string[],
  now: () => number,
  timeoutMs: number
): Promise<{ error?: GateCheckOutcome; eval?: BiomeShaEval }> => {
  const started = now();
  try {
    return {
      eval: await evaluateBiomeAtSha(worktree, changed, now, timeoutMs),
    };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return {
      error: {
        firstFailureLine: clipLineOf(msg),
        result: "error",
        wallMs: Math.round(now() - started),
      },
    };
  }
};

const safeFinalizeBiome = async (
  worktree: string,
  changed: readonly string[],
  shaEval: BiomeShaEval,
  now: () => number
): Promise<GateCheckOutcome> => {
  const started = now();
  try {
    return toGateBiomeOutcomeOf(
      await finalizeBiomeAtParent(worktree, changed, shaEval, now)
    );
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    return {
      firstFailureLine: clipLineOf(msg),
      result: "error",
      wallMs: Math.round(shaEval.wallMs + (now() - started)),
    };
  }
};

const runCandidateEvals = async (
  ctx: DoorWorktreeContext,
  changed: readonly string[],
  platform: NodeJS.Platform,
  timeouts: GateTimeouts
): Promise<CandidateEvals> => {
  const selection = selectDoorGateChecksOf(changed, platform);
  const biome = await safeEvaluateBiome(
    ctx.worktree,
    changed,
    ctx.now,
    timeouts.biomeMs
  );
  const naming = evaluateNamingRunOf(
    runCommandInWorktree(ctx.worktree, NAMING_CMD, ctx.now, timeouts.namingMs)
  );
  const swiftAst = selection.hasSwiftAst
    ? evaluateSwiftRunOf(
        SWIFT_AST_BASELINE,
        runCommandInWorktree(
          ctx.worktree,
          SWIFT_AST_CMD,
          ctx.now,
          timeouts.swiftAstMs
        )
      )
    : undefined;
  const swiftLint = selection.hasSwiftLint
    ? evaluateSwiftRunOf(
        SWIFT_LINT_BASELINE,
        runCommandInWorktree(
          ctx.worktree,
          SWIFT_LINT_CMD,
          ctx.now,
          timeouts.swiftLintMs
        )
      )
    : undefined;
  return { biome, naming, swiftAst, swiftLint };
};

const isBiomeParentNeeded = (evalResult: BiomeShaEval | undefined): boolean =>
  evalResult !== undefined &&
  !evalResult.isTimedOut &&
  (evalResult.isGlobal
    ? evalResult.ceilingProblemsAtSha.length > 0
    : evalResult.findingsAtSha.length > 0);

const planBaseRechecksOf = (
  cand: CandidateEvals,
  cache: BaseCacheEntry | undefined
): RecheckPlan => ({
  isBaseCacheHit:
    (cand.naming.kind === "fail" && cache?.naming !== undefined) ||
    (cand.swiftAst?.kind === "fail" && cache?.swiftAst !== undefined) ||
    (cand.swiftLint?.kind === "fail" && cache?.swiftLint !== undefined),
  shouldCheckAst:
    cand.swiftAst?.kind === "fail" && cache?.swiftAst === undefined,
  shouldCheckBiome: isBiomeParentNeeded(cand.biome.eval),
  shouldCheckLint:
    cand.swiftLint?.kind === "fail" && cache?.swiftLint === undefined,
  shouldCheckNaming: cand.naming.kind === "fail" && cache?.naming === undefined,
});

const toCachedNamingOf = (
  evalResult: ParsedNamingEval
): CachedNamingResult | undefined => {
  if (evalResult.kind === "pass") {
    return { failures: {}, isPassed: true };
  }
  if (evalResult.kind === "fail") {
    return { failures: evalResult.failures, isPassed: false };
  }
  return undefined;
};

const toCachedFindingOf = (
  evalResult: ParsedSwiftEval
): CachedFindingResult | undefined => {
  if (evalResult.kind === "pass") {
    return {
      isPassed: true,
      parsed: { counts: {}, diagnostics: [], otherProblems: [] },
    };
  }
  if (evalResult.kind === "fail") {
    return { isPassed: false, parsed: evalResult.parsed };
  }
  return undefined;
};

const runUncachedBaseChecks = (
  ctx: DoorWorktreeContext,
  timeouts: GateTimeouts,
  plan: RecheckPlan
): {
  baseNaming?: ParsedNamingEval;
  baseSwiftAst?: ParsedSwiftEval;
  baseSwiftLint?: ParsedSwiftEval;
} => ({
  baseNaming: plan.shouldCheckNaming
    ? evaluateNamingRunOf(
        runCommandInWorktree(
          ctx.worktree,
          NAMING_CMD,
          ctx.now,
          timeouts.namingMs
        )
      )
    : undefined,
  baseSwiftAst: plan.shouldCheckAst
    ? evaluateSwiftRunOf(
        SWIFT_AST_BASELINE,
        runCommandInWorktree(
          ctx.worktree,
          SWIFT_AST_CMD,
          ctx.now,
          timeouts.swiftAstMs
        )
      )
    : undefined,
  baseSwiftLint: plan.shouldCheckLint
    ? evaluateSwiftRunOf(
        SWIFT_LINT_BASELINE,
        runCommandInWorktree(
          ctx.worktree,
          SWIFT_LINT_CMD,
          ctx.now,
          timeouts.swiftLintMs
        )
      )
    : undefined,
});

const mergeBaseCacheOf = (
  previous: BaseCacheEntry | undefined,
  fresh: {
    baseNaming?: ParsedNamingEval;
    baseSwiftAst?: ParsedSwiftEval;
    baseSwiftLint?: ParsedSwiftEval;
  }
): BaseCacheEntry | undefined => {
  const naming =
    fresh.baseNaming === undefined
      ? undefined
      : toCachedNamingOf(fresh.baseNaming);
  const swiftAst =
    fresh.baseSwiftAst === undefined
      ? undefined
      : toCachedFindingOf(fresh.baseSwiftAst);
  const swiftLint =
    fresh.baseSwiftLint === undefined
      ? undefined
      : toCachedFindingOf(fresh.baseSwiftLint);
  if (
    naming === undefined &&
    swiftAst === undefined &&
    swiftLint === undefined
  ) {
    return undefined;
  }
  return {
    ...(previous ?? { v: 1 }),
    ...(naming === undefined ? {} : { naming }),
    ...(swiftAst === undefined ? {} : { swiftAst }),
    ...(swiftLint === undefined ? {} : { swiftLint }),
  };
};

const runBaseRechecks = async (input: {
  baseSha: string;
  baseTree: string;
  cache: BaseCacheEntry | undefined;
  cacheDir: string;
  cand: CandidateEvals;
  candidateSha: string;
  changed: readonly string[];
  ctx: DoorWorktreeContext;
  timeouts: GateTimeouts;
}): Promise<BaseRecheckOutcome> => {
  const plan = planBaseRechecksOf(input.cand, input.cache);
  if (
    !(
      plan.shouldCheckNaming ||
      plan.shouldCheckAst ||
      plan.shouldCheckLint ||
      plan.shouldCheckBiome
    )
  ) {
    return {
      baseNaming: input.cache?.naming,
      baseSwiftAst: input.cache?.swiftAst,
      baseSwiftLint: input.cache?.swiftLint,
      installMs: 0,
      isBaseCacheHit: plan.isBaseCacheHit,
    };
  }
  checkoutCommit(input.ctx.worktree, input.baseSha);
  const installMs = await ensureDoorDeps(
    input.ctx.worktree,
    input.ctx.lockStampPath,
    input.ctx.now,
    input.timeouts.installMs
  );
  const fresh = runUncachedBaseChecks(input.ctx, input.timeouts, plan);
  const biomeOutcome =
    plan.shouldCheckBiome && input.cand.biome.eval !== undefined
      ? await safeFinalizeBiome(
          input.ctx.worktree,
          input.changed,
          input.cand.biome.eval,
          input.ctx.now
        )
      : undefined;
  const updatedCache = mergeBaseCacheOf(input.cache, fresh);
  if (updatedCache !== undefined) {
    await writeBaseCache(input.cacheDir, input.baseTree, updatedCache);
  }
  checkoutCommit(input.ctx.worktree, input.candidateSha);
  return {
    baseNaming: fresh.baseNaming ?? input.cache?.naming,
    baseSwiftAst: fresh.baseSwiftAst ?? input.cache?.swiftAst,
    baseSwiftLint: fresh.baseSwiftLint ?? input.cache?.swiftLint,
    biomeOutcome,
    installMs,
    isBaseCacheHit: plan.isBaseCacheHit,
  };
};

const createCandidateCommit = (
  commonDir: string,
  baseSha: string,
  candidateTree: string
): string => {
  const created = git(commonDir, [
    "commit-tree",
    candidateTree,
    "-p",
    baseSha,
    "-m",
    "Check proposed squash (door static gate)",
  ]);
  if (created.exitCode !== ZERO_EXIT) {
    throw new Error(
      `Failed to create candidate commit: ${created.stderr.toString().trim()}`
    );
  }
  return created.stdout.toString().trim().toLowerCase();
};

const assembleGateChecksOf = (
  cand: CandidateEvals,
  recheck: BaseRecheckOutcome
): Record<GateCheckName, GateCheckOutcome> => ({
  biome:
    recheck.biomeOutcome ??
    cand.biome.error ??
    (cand.biome.eval === undefined
      ? { result: "pass", wallMs: 0 }
      : toGateBiomeOutcomeOf(defaultBiomeOutcomeOf(cand.biome.eval, true))),
  naming: resolveNamingWithBase(cand.naming, recheck.baseNaming),
  "swift-ast": resolveSwiftWithBase(cand.swiftAst, recheck.baseSwiftAst),
  "swift-lint": resolveSwiftWithBase(cand.swiftLint, recheck.baseSwiftLint),
});

interface LockedGateInput {
  baseSha: string;
  baseTree: string;
  candidateTree: string;
  changed: readonly string[];
  commonDir: string;
  doorDir: string;
  fetchTimeoutMs: number;
  now: () => number;
  platform: NodeJS.Platform;
  pr?: string;
  started: number;
  timeouts: GateTimeouts;
}

const hasNewGateFailure = (
  checks: Record<GateCheckName, GateCheckOutcome>
): boolean =>
  Object.values(checks).some(
    (outcome: GateCheckOutcome): boolean =>
      outcome.result === "fail" && outcome.origin === "new"
  );

const runChecksInLockedWorktree = async (
  input: LockedGateInput
): Promise<DoorGateReport> => {
  const ctx: DoorWorktreeContext = {
    commonDir: input.commonDir,
    doorDir: input.doorDir,
    fetchTimeoutMs: input.fetchTimeoutMs,
    lockStampPath: join(input.doorDir, "gate-bun-lock.sha256"),
    now: input.now,
    worktree: join(input.doorDir, "gate-worktree"),
  };
  const candidateSha = createCandidateCommit(
    input.commonDir,
    input.baseSha,
    input.candidateTree
  );
  await ensureDoorWorktree(ctx, candidateSha);
  const initialInstallMs = await ensureDoorDeps(
    ctx.worktree,
    ctx.lockStampPath,
    input.now,
    input.timeouts.installMs
  );
  const cand = await runCandidateEvals(
    ctx,
    input.changed,
    input.platform,
    input.timeouts
  );
  const cacheDir = join(input.doorDir, "base-cache");
  const recheck = await runBaseRechecks({
    baseSha: input.baseSha,
    baseTree: input.baseTree,
    cache: await readBaseCache(cacheDir, input.baseTree),
    cacheDir,
    cand,
    candidateSha,
    changed: input.changed,
    ctx,
    timeouts: input.timeouts,
  });
  const checks = assembleGateChecksOf(cand, recheck);
  return {
    base: input.baseSha,
    baseTree: input.baseTree,
    candidateTree: input.candidateTree,
    checks,
    installMs: initialInstallMs + recheck.installMs,
    isBaseCacheHit: recheck.isBaseCacheHit,
    pr: input.pr,
    verdict: hasNewGateFailure(checks) ? "refuse" : "allow",
    wallMs: Math.round(input.now() - input.started),
  };
};

const executeLockedGate = async (
  input: LockedGateInput
): Promise<DoorGateReport> => {
  if (await isDoorGateOff(input.commonDir)) {
    return shortReportOf({
      base: input.baseSha,
      baseTree: input.baseTree,
      candidateTree: input.candidateTree,
      verdict: "skipped",
      pr: input.pr,
      wallMs: Math.round(input.now() - input.started),
    });
  }
  return await runChecksInLockedWorktree(input);
};

const resolveGateRefs = (
  commonDir: string,
  base: string,
  tree: string,
  now: () => number,
  fetchTimeoutMs: number
): { baseSha: string; baseTree: string; candidateTree: string } => {
  ensureCommitPresent(commonDir, base, now, fetchTimeoutMs);
  const baseSha = gitOut(commonDir, [
    "rev-parse",
    "--verify",
    `${base}^{commit}`,
  ]).toLowerCase();
  const baseTree = gitOut(commonDir, [
    "rev-parse",
    "--verify",
    `${baseSha}^{tree}`,
  ]).toLowerCase();
  const candidateTree = gitOut(commonDir, [
    "rev-parse",
    "--verify",
    `${tree}^{tree}`,
  ]).toLowerCase();
  return { baseSha, baseTree, candidateTree };
};

const acquireAndExecuteGate = async (
  input: Omit<LockedGateInput, "doorDir">,
  opts: DoorGateOptions
): Promise<DoorGateReport> => {
  const doorDir = join(input.commonDir, "life-door");
  await mkdir(doorDir, { recursive: true });
  const lockPath = join(doorDir, "gate.lock");
  const queueTimeoutMs = opts.queueTimeoutMs ?? DEFAULT_GATE_QUEUE_TIMEOUT_MS;
  const sleep =
    opts.sleep ?? (async (ms: number): Promise<void> => Bun.sleep(ms));
  const owner = await acquireBoundedLock({
    deadline: input.now() + queueTimeoutMs,
    every: LOCK_POLL_MS,
    lockPath,
    now: input.now,
    sleep,
  });
  if (owner === undefined) {
    return shortReportOf({
      base: input.baseSha,
      baseTree: input.baseTree,
      candidateTree: input.candidateTree,
      verdict: "infra-error",
      error: `gate lock timed out after ${queueTimeoutMs}ms`,
      pr: input.pr,
      wallMs: Math.round(input.now() - input.started),
    });
  }
  try {
    return await executeLockedGate({ ...input, doorDir });
  } finally {
    releasePath(lockPath, owner);
  }
};

const runDoorGateInner = async (
  opts: DoorGateOptions,
  now: () => number,
  started: number
): Promise<DoorGateReport> => {
  const timeouts: GateTimeouts = { ...DEFAULT_GATE_TIMEOUTS, ...opts.timeouts };
  const fetchTimeoutMs = opts.fetchTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const commonDir =
    opts.commonDir ??
    gitOut(".", ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (await isDoorGateOff(commonDir)) {
    return shortReportOf({
      base: opts.base,
      candidateTree: opts.tree,
      verdict: "skipped",
      pr: opts.pr,
      wallMs: Math.round(now() - started),
    });
  }
  const { baseSha, baseTree, candidateTree } = resolveGateRefs(
    commonDir,
    opts.base,
    opts.tree,
    now,
    fetchTimeoutMs
  );
  const changed = readChangedPaths(commonDir, baseTree, candidateTree);
  if (changed.length === 0) {
    return shortReportOf({
      base: baseSha,
      baseTree,
      candidateTree,
      verdict: "allow",
      pr: opts.pr,
      wallMs: Math.round(now() - started),
    });
  }
  return await acquireAndExecuteGate(
    {
      baseSha,
      baseTree,
      candidateTree,
      changed,
      commonDir,
      fetchTimeoutMs,
      now,
      platform: opts.platform ?? process.platform,
      pr: opts.pr,
      started,
      timeouts,
    },
    opts
  );
};

/** Runs the pre-land static gate for a proposed merged tree against `base`. Never throws on infra errors. */
const runDoorGate = async (opts: DoorGateOptions): Promise<DoorGateReport> => {
  const now = opts.now ?? ((): number => performance.now());
  const started = now();
  try {
    return await runDoorGateInner(opts, now, started);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return shortReportOf({
      base: opts.base,
      candidateTree: opts.tree,
      verdict: "infra-error",
      error: clipLineOf(message),
      pr: opts.pr,
      wallMs: Math.round(now() - started),
    });
  }
};

const logNonBlockingNotes = (report: DoorGateReport): void => {
  if (report.verdict === "infra-error") {
    process.stderr.write(
      `Pre-land static gate infrastructure error (not blocking): ${report.error ?? "unknown"}\n`
    );
    return;
  }
  if (report.verdict === "skipped") {
    process.stderr.write("Pre-land static gate skipped by override.\n");
    return;
  }
  for (const [name, outcome] of Object.entries(report.checks)) {
    if (outcome.result === "timeout" || outcome.result === "error") {
      process.stderr.write(
        `Pre-land static gate: ${name} ${outcome.result} (not blocking): ${outcome.firstFailureLine ?? "no diagnostic"}\n`
      );
    } else if (outcome.result === "fail" && outcome.origin === "inherited") {
      process.stderr.write(
        `Pre-land static gate: ${name} inherited failure on main (not blocking): ${outcome.firstFailureLine ?? "no diagnostic"}\n`
      );
    }
  }
};

const runCli = async (): Promise<void> => {
  const { values } = parseScriptArgs({
    options: {
      base: { type: "string" },
      "common-dir": { type: "string" },
      json: { type: "boolean" },
      pr: { type: "string" },
      tree: { type: "string" },
    },
    usage:
      "Usage: bun scripts/doors/door-gate.ts --base <sha> --tree <tree-ish> [--pr <number>] [--common-dir <path>] [--json]",
  });
  const base = values.base?.trim() ?? "";
  const tree = values.tree?.trim() ?? "";
  if (!(base && tree)) {
    throw new Error("Both --base and --tree are required");
  }
  const report = await runDoorGate({
    base,
    commonDir: values["common-dir"]?.trim() || undefined,
    pr: values.pr?.trim() || undefined,
    tree,
  });
  if (values.json === true) {
    process.stdout.write(`${JSON.stringify(report)}\n`);
  }
  logNonBlockingNotes(report);
  if (report.verdict === "refuse") {
    process.stderr.write(`${formatRefusalMessageOf(report)}\n`);
    process.exitCode = DOOR_GATE_REFUSE_EXIT;
  }
};

if (import.meta.main) {
  await runCli();
}

export type { DoorGateOptions, GateTimeouts };
export { DEFAULT_GATE_TIMEOUTS, DOOR_GATE_REFUSE_EXIT, runDoorGate };
