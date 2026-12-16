// The promoter: moves production to an exact, verified main snapshot. Releases ship production. Run only from a clean
// checkout of production (tools/promote.sh keeps one), so verified code judges the candidate. One step advances one
// persisted step; a restart resumes from the record. Never restarts a running batch; later main arrivals wait.
//
// Steps: fold production's own commits (an emergency fix) into main; check that the range P..C holds only traced
// landings; require an independent approval bound to C when the range changes the verifier; run all four hosted groups
// on a temporary promote/* branch at C; run the remaining private checks locally on C; fast-forward production from P
// to C through scripts/doors/publication.py. A failure leaves production alone and hands one repair agent the evidence.
import { appendFile, mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import policy from "../../.work-on-code.json" with { type: "json" };
import { parseScriptArgs } from "../shared/script-cli";
import { untracedOf } from "./merge-trace";
import type { Io as PromotionIo } from "./promotion-io";
import { commandOf, realIo } from "./promotion-io";
import type { JobRecord, RunRecord } from "./promotion-run";
import {
  findRun,
  GROUPS,
  readJobs,
  readRun,
  verifyRunOf as verifyHostedRunOf,
} from "./promotion-run";

/** The promoter's IO and hosted-run check, named here for callers of the promoter. */
type Io = PromotionIo;
const verifyRunOf: typeof verifyHostedRunOf = verifyHostedRunOf;

const MINUTE = 60_000;
const DEFAULT_INTERVAL_MINUTES = 30;
const INTERVAL_MS: number =
  Number(Bun.env.LIFE_PROMOTION_INTERVAL_MIN ?? DEFAULT_INTERVAL_MINUTES) *
  MINUTE;
const RUN_LOOKUP_MINUTES = 10;
const RUN_LOOKUP_MS: number = RUN_LOOKUP_MINUTES * MINUTE;
const MAX_FAILURES_BEFORE_ESCALATION = 2;
const SHORT_SHA = 12;
const TITLE_SHA = 9;
const JSON_INDENT = 2;
const SHA = /^[0-9a-f]{40}$/u;
const AWAITING_APPROVAL = "awaiting approval";

// The verifier's own code: workflows, gates, proof selectors, hooks, publishers, packaging, signing and release.
// A range touching any of these needs an approval bound to the candidate before it runs with privileges.
const TRUST_BOUNDARY: Bun.Glob[] = [
  ".github/**",
  ".githooks/**",
  "scripts/gates/**",
  "scripts/doors/**",
  "scripts/release/**",
  "scripts/packaging/**",
  "tools/**",
  "package.json",
  "bunfig.toml",
  ".work-on-code.json",
  ...policy.strict.filter(
    (glob: string): boolean =>
      !(
        glob.startsWith("!") ||
        glob.startsWith("apps/") ||
        glob === "prompts/**"
      )
  ),
].map((glob: string): Bun.Glob => new Bun.Glob(glob));

type Phase =
  | "idle"
  | "approval"
  | "hosted"
  | "local"
  | "publishing"
  | "failed"
  | "escalated";

interface PromotionState {
  base?: string;
  branch?: string;
  candidate?: string;
  /** Consecutive failed candidates since the last promotion. */
  failures: number;
  lastGreen?: string;
  lastPromoted?: { at: string; base: string; head: string; run: number };
  lastStart?: number;
  note?: string;
  phase: Phase;
  repair?: { at: string; candidate: string; ref: string };
  rerun?: boolean;
  run?: number;
  updatedAt?: string;
}

interface Tips {
  main: string;
  production: string;
}

const isTrustPath = (file: string): boolean =>
  TRUST_BOUNDARY.some((glob: Bun.Glob): boolean => glob.match(file));

/** The verifier files a range changes. Pure over the file list. */
const trustChangesOf = (files: string[]): string[] => files.filter(isTrustPath);

const shortOf = (sha: string | undefined): string | undefined =>
  sha?.slice(0, SHORT_SHA);
const statePath = (io: Io): string => join(io.common, "life-promotion.json");
const approvalsPath = (common: string): string =>
  join(common, "life-promotion-approvals.jsonl");
const evidenceDir = (io: Io): string => join(io.common, "life-promotion");
const pausedPath = (common: string): string =>
  join(common, "life-promotion-paused");

const readState = async (common: string): Promise<PromotionState> => {
  const file = Bun.file(join(common, "life-promotion.json"));
  if (!(await file.exists())) {
    return { failures: 0, phase: "idle" };
  }
  const state: PromotionState = JSON.parse(await file.text());
  return state;
};

const save = async (io: Io, state: PromotionState): Promise<PromotionState> => {
  const next = { ...state, updatedAt: new Date(io.now()).toISOString() };
  await writeFile(
    `${statePath(io)}.tmp`,
    `${JSON.stringify(next, undefined, JSON_INDENT)}\n`
  );
  // Rename is atomic: a crash leaves the old or the new state, never half of one.
  await rename(`${statePath(io)}.tmp`, statePath(io));
  return next;
};

const isApproved = async (io: Io, candidate: string): Promise<boolean> => {
  const file = Bun.file(approvalsPath(io.common));
  if (!(await file.exists())) {
    return false;
  }
  return (await file.text())
    .split("\n")
    .filter(Boolean)
    .some((line: string): boolean => {
      const entry: { candidate?: string; reviewer?: string } = JSON.parse(line);
      return entry.candidate === candidate && Boolean(entry.reviewer);
    });
};

/** Records an independent reviewer's approval of the verifier changes in M..C, bound to C. */
const approve = async (
  common: string,
  candidate: string,
  reviewer: string,
  note: string
): Promise<void> => {
  if (!(SHA.test(candidate) && reviewer !== "")) {
    throw new Error("Usage: approve <full candidate sha> <reviewer> [note]");
  }
  await appendFile(
    approvalsPath(common),
    `${JSON.stringify({ at: new Date().toISOString(), candidate, note, reviewer })}\n`
  );
};

const fetchBoth = (io: Io): Tips => {
  io.git([
    "fetch",
    "--quiet",
    "origin",
    "+refs/heads/main:refs/remotes/origin/main",
    "+refs/heads/production:refs/remotes/origin/production",
  ]);
  return {
    main: io.git(["rev-parse", "refs/remotes/origin/main"]),
    production: io.git(["rev-parse", "refs/remotes/origin/production"]),
  };
};

const rangeCommits = (
  io: Io,
  base: string,
  head: string
): { body: string; parents: number; sha: string; subject: string }[] =>
  io
    .git(["log", "--format=%H%x1f%P%x1f%s%x1f%b%x1e", `${base}..${head}`])
    .split("\x1e")
    .map((r: string): string => r.trim())
    .filter(Boolean)
    .map((r: string) => {
      const [sha = "", parents = "", subject = "", body = ""] = r.split("\x1f");
      return {
        body,
        parents: parents.split(" ").filter(Boolean).length,
        sha,
        subject,
      };
    });

const deleteBranch = (io: Io, branch?: string): void => {
  if (branch?.startsWith("promote/") === true) {
    io.gh([
      "api",
      "-X",
      "DELETE",
      `repos/${io.repository}/git/refs/heads/${branch}`,
    ]);
  }
};

const repairBriefOf = (
  state: PromotionState,
  why: string,
  evidence: string
): string =>
  [
    `Life promotion failed for main snapshot ${state.candidate} (production ${state.base}).`,
    `Why: ${why}`,
    `Evidence: ${evidence}`,
    "Reproduce on that commit, find the offending change and fix it or revert it safely through a reviewed PR to main",
    "(tools/merge-pr.sh). Never silence a check, drop a regression case or touch production. The next batch verifies the fix.",
  ].join("\n");

const fail = async (
  io: Io,
  state: PromotionState,
  why: string,
  evidence: string
): Promise<PromotionState> => {
  deleteBranch(io, state.branch);
  const failures = state.failures + 1;
  await io.log(`FAILED ${shortOf(state.candidate)}: ${why}`);
  const brief = repairBriefOf(state, why, evidence);
  if (failures >= MAX_FAILURES_BEFORE_ESCALATION && state.repair) {
    await io.mail(
      "Life promotion needs attention",
      `${brief}\n\nThis is failure ${failures} in a row after one repair attempt, so automated repair is paused. Production and releases are unchanged. An agent resumes it with tools/promote.sh resume once main is fixed.`
    );
    return save(io, { ...state, failures, note: why, phase: "escalated" });
  }
  const repair = state.repair ?? {
    at: new Date(io.now()).toISOString(),
    candidate: state.candidate ?? "",
    ref: await io.agent(
      brief,
      `Repair Life main ${state.candidate?.slice(0, TITLE_SHA)}`
    ),
  };
  return save(io, { ...state, failures, note: why, phase: "failed", repair });
};

/** Reconciles an interrupted promotion or sync write once against the remote. */
const reconcileWrites = (io: Io): string | undefined => {
  for (const target of ["production", "main"]) {
    const res = io.publication(["reconcile", target]);
    if (res.code !== 0) {
      return `${target}: ${res.out.trim()}`;
    }
  }
  return undefined;
};

const finishPromotion = async (
  io: Io,
  state: PromotionState
): Promise<PromotionState> => {
  const base = state.base ?? "";
  const head = state.candidate ?? "";
  await io.log(
    `promoted ${shortOf(base)}..${shortOf(head)} (run ${state.run})`
  );
  return save(io, {
    failures: 0,
    lastGreen: head,
    lastPromoted: {
      at: new Date(io.now()).toISOString(),
      base,
      head,
      run: state.run ?? 0,
    },
    lastStart: state.lastStart,
    phase: "idle",
  });
};

/** Runs the private checks on the candidate locally, then fast-forwards production through the publisher. */
const runLocal = async (
  io: Io,
  current: PromotionState
): Promise<PromotionState> => {
  const candidate = current.candidate ?? "";
  const local = await io.localCheck(candidate, [...GROUPS]);
  const logPath = join(evidenceDir(io), `${candidate}-local.log`);
  await mkdir(evidenceDir(io), { recursive: true });
  await writeFile(logPath, local.log);
  if (!local.isPassed) {
    return fail(io, current, "local private checks failed", logPath);
  }
  const evidencePath = join(evidenceDir(io), `${candidate}.json`);
  await writeFile(
    evidencePath,
    JSON.stringify({
      at: new Date(io.now()).toISOString(),
      base: current.base,
      candidate,
      local: logPath,
      run: current.run,
      verdict: "green",
    })
  );
  const state = await save(io, {
    ...current,
    lastGreen: candidate,
    phase: "publishing",
  });
  const pushed = io.publication([
    "promote",
    state.base ?? "",
    candidate,
    evidencePath,
  ]);
  await io.log(
    `promote ${shortOf(state.base)}..${shortOf(candidate)}: ${pushed.out.trim()}`
  );
  if (pushed.code === 0) {
    return finishPromotion(io, state);
  }
  if (fetchBoth(io).production === state.base) {
    // Production moved or the publisher refused before writing: verify a fresh batch after folding.
    return save(io, { ...state, note: pushed.out.trim(), phase: "idle" });
  }
  return state;
};

/** A lost response: the publisher reconciled before this step. Production either moved to C or stayed at P. */
const resumePublishing = async (
  io: Io,
  state: PromotionState,
  tips: Tips
): Promise<PromotionState> =>
  tips.production === state.candidate
    ? finishPromotion(io, state)
    : runLocal(io, await save(io, { ...state, phase: "local" }));

const requestApproval = async (
  io: Io,
  state: PromotionState,
  trust: string[]
): Promise<PromotionState> => {
  const base = state.base ?? "";
  const candidate = state.candidate ?? "";
  if (state.note !== AWAITING_APPROVAL) {
    await io.agent(
      [
        `Independently review the verifier changes in Life ${base}..${candidate} (production..main): ${trust.join(", ")}.`,
        "Check that no change weakens its own acceptance (checks, proof selection, hooks, publishers, signing, release).",
        `If clear, record it: tools/promote.sh approve ${candidate} <your model and session> "<one line>". Otherwise fix it through a reviewed PR to main or report the finding. You did not write these changes.`,
      ].join("\n"),
      `Approve Life promotion ${candidate.slice(0, TITLE_SHA)}`
    );
    await io.log(
      `awaiting approval of ${trust.length} verifier files for ${shortOf(candidate)}`
    );
  }
  return save(io, { ...state, note: AWAITING_APPROVAL });
};

const dispatchHostedRun = async (
  io: Io,
  state: PromotionState
): Promise<PromotionState> => {
  const candidate = state.candidate ?? "";
  const made = io.gh([
    "api",
    "-X",
    "POST",
    `repos/${io.repository}/git/refs`,
    "-f",
    `ref=refs/heads/${state.branch}`,
    "-f",
    `sha=${candidate}`,
  ]);
  const isDispatched =
    made.code === 0 &&
    io.gh([
      "workflow",
      "run",
      "portable.yml",
      "--ref",
      state.branch ?? "",
      "-f",
      "group=all",
    ]).code === 0;
  if (!isDispatched) {
    return fail(
      io,
      state,
      "could not start the hosted run",
      made.stderr.trim()
    );
  }
  await io.log(`dispatched ${state.branch} for ${shortOf(candidate)}`);
  return save(io, {
    ...state,
    lastStart: io.now(),
    note: undefined,
    phase: "hosted",
  });
};

/** Holds a range that changes the verifier for an approval bound to the candidate, else dispatches the hosted run. */
const approveOrDispatch = async (
  io: Io,
  state: PromotionState
): Promise<PromotionState> => {
  const candidate = state.candidate ?? "";
  const trust = trustChangesOf(
    io
      .git(["diff", "--name-only", "--no-renames", state.base ?? "", candidate])
      .split("\n")
      .filter(Boolean)
  );
  if (trust.length > 0 && !(await isApproved(io, candidate))) {
    return requestApproval(io, state, trust);
  }
  return dispatchHostedRun(io, state);
};

const isBatchDue = (
  io: Io,
  state: PromotionState,
  tips: Tips,
  isNow: boolean
): boolean => {
  if (
    tips.main === state.lastGreen ||
    (state.phase === "failed" && tips.main === state.candidate)
  ) {
    return false;
  }
  return (
    isNow ||
    state.lastStart === undefined ||
    state.lastStart === 0 ||
    io.now() - state.lastStart >= INTERVAL_MS
  );
};

/** Pins main as the candidate, listing (never blocking on) commits no door traced. */
const pinCandidate = async (
  io: Io,
  state: PromotionState,
  tips: Tips
): Promise<PromotionState> => {
  const pushed = io.pushed();
  const untraced = untracedOf(
    rangeCommits(io, tips.production, tips.main),
    (sha: string): boolean => pushed.has(sha)
  );
  // Listed, never blocking (as merge-trace.ts): a GitHub merge-button merge can't be repaired, and the full
  // verification and the verifier approval below cover the whole range either way.
  if (untraced.length > 0) {
    await io.log(
      `untraced on main: ${untraced.map((c: { sha: string }): string => c.sha.slice(0, SHORT_SHA)).join(", ")}`
    );
  }
  return save(io, {
    ...state,
    base: tips.production,
    branch: `promote/${tips.main.slice(0, SHORT_SHA)}`,
    candidate: tips.main,
    lastStart: io.now(),
    phase: "approval",
    rerun: false,
    run: undefined,
  });
};

/** Starts a batch from idle or failed: fold production into main first, then pin main when a batch is due. */
const startBatch = async (
  io: Io,
  state: PromotionState,
  tips: Tips,
  isNow: boolean
): Promise<PromotionState> => {
  // Keep histories connected before pinning a candidate: production's own commits fold into main first.
  if (!io.gitOk(["merge-base", "--is-ancestor", tips.production, tips.main])) {
    const sync = io.publication(["sync", tips.production, tips.main]);
    await io.log(
      `fold production ${shortOf(tips.production)} into main: ${sync.out.trim()}`
    );
    return sync.code === 0
      ? state
      : save(io, {
          ...state,
          note: `fold needs a reviewed PR: ${sync.out.trim()}`,
        });
  }
  if (tips.main === tips.production) {
    return save(io, {
      ...state,
      failures: 0,
      note: "nothing to promote",
      phase: "idle",
    });
  }
  if (!isBatchDue(io, state, tips, isNow)) {
    return state;
  }
  return approveOrDispatch(io, await pinCandidate(io, state, tips));
};

const writeRunEvidence = async (
  io: Io,
  state: PromotionState,
  evidence: { jobs: JobRecord[]; run: RunRecord; verdict: unknown }
): Promise<void> => {
  await mkdir(evidenceDir(io), { recursive: true });
  await writeFile(
    join(evidenceDir(io), `${state.candidate}-run-${state.run}.json`),
    JSON.stringify(evidence, undefined, JSON_INDENT)
  );
};

/** Follows the hosted run: waits, retries a runner fault once, fails on any problem, else runs the local checks. */
const followHostedRun = async (
  io: Io,
  current: PromotionState
): Promise<PromotionState> => {
  const run = current.run ?? findRun(io, current);
  if (run === undefined || run === 0) {
    return io.now() - (current.lastStart ?? 0) > RUN_LOOKUP_MS
      ? fail(
          io,
          current,
          "the hosted run never appeared",
          `branch ${current.branch}`
        )
      : current;
  }
  const state = await save(io, { ...current, run });
  const runData = readRun(io, run);
  if (runData?.status !== "completed") {
    return state;
  }
  const jobs = readJobs(io, run);
  const verdict = verifyRunOf(runData, jobs, {
    branch: state.branch ?? "",
    candidate: state.candidate ?? "",
    repository: io.repository,
  });
  await writeRunEvidence(io, state, { jobs, run: runData, verdict });
  if (verdict.problems.length === 0) {
    deleteBranch(io, state.branch);
    return runLocal(io, await save(io, { ...state, phase: "local" }));
  }
  if (verdict.isRunnerFault && state.rerun !== true) {
    io.gh(["run", "rerun", String(run), "--failed"]);
    await io.log(`runner fault on run ${run}: retrying the missing jobs once`);
    return save(io, { ...state, rerun: true });
  }
  return fail(
    io,
    state,
    verdict.problems.join("; "),
    `https://github.com/${io.repository}/actions/runs/${run}`
  );
};

const stepOf = (
  io: Io,
  state: PromotionState,
  tips: Tips,
  isNow: boolean
): Promise<PromotionState> => {
  switch (state.phase) {
    case "publishing":
      return resumePublishing(io, state, tips);
    case "idle":
    case "failed":
      return startBatch(io, state, tips, isNow);
    case "approval":
      return approveOrDispatch(io, state);
    case "hosted":
      return followHostedRun(io, state);
    case "local":
      return runLocal(io, state);
    default:
      return Promise.resolve(state);
  }
};

/** One step of the promotion. Returns the new state. */
const stepPromotion = async (
  io: Io,
  options: { isNow?: boolean } = {}
): Promise<PromotionState> => {
  const state = await readState(io.common);
  if (await Bun.file(pausedPath(io.common)).exists()) {
    await io.log("paused");
    return state;
  }
  if (state.phase === "escalated") {
    return state;
  }
  const unreconciled = reconcileWrites(io);
  if (unreconciled !== undefined) {
    await io.log(`waiting on an uncertain write: ${unreconciled}`);
    return state;
  }
  return stepOf(io, state, fetchBoth(io), options.isNow === true);
};

const readCommon = (): string =>
  commandOf([
    "git",
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]).stdout.trim();

const printStatus = async (): Promise<void> => {
  const common = readCommon();
  const isPaused = await Bun.file(pausedPath(common)).exists();
  process.stdout.write(
    `${JSON.stringify({ paused: isPaused, ...(await readState(common)) }, undefined, JSON_INDENT)}\n`
  );
};

const tickFromCleanCheckout = (isNow: boolean): Promise<PromotionState> => {
  const status = commandOf([
    "git",
    "status",
    "--porcelain",
    "--untracked-files=normal",
  ]).stdout.trim();
  if (status !== "") {
    throw new Error("The promoter runs only from a clean production checkout");
  }
  return stepPromotion(realIo(), { isNow });
};

const main = async (): Promise<void> => {
  const { positionals, values } = parseScriptArgs({
    allowPositionals: true,
    options: { now: { type: "boolean" } },
    usage:
      "Usage: bun scripts/doors/promotion.ts step [--now] | status | approve <sha> <reviewer> [note]",
  });
  const [command = "step", ...rest] = positionals;
  if (command === "approve") {
    await approve(
      readCommon(),
      rest[0] ?? "",
      rest[1] ?? "",
      rest.slice(2).join(" ")
    );
  } else if (command === "status") {
    await printStatus();
  } else if (command === "step") {
    await tickFromCleanCheckout(values.now === true);
  } else {
    throw new Error(`Unknown command ${command}`);
  }
};

if (import.meta.main) {
  await main();
}

export type { Io, Phase, PromotionState };
export {
  approve,
  pausedPath,
  readState,
  stepPromotion,
  trustChangesOf,
  verifyRunOf,
};
