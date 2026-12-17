// The promoter: moves production to an exact, verified main snapshot. Releases ship production. Run only from a clean
// checkout of production (tools/promote.sh keeps one), so verified code judges the candidate. One step advances one
// persisted step; a restart resumes from the record. Never restarts a running batch; later main arrivals wait.
//
// Steps: fold production's own commits (an emergency fix) into main; check that the range P..C holds only traced
// landings; require an independent approval bound to C when the range changes the verifier; run all four hosted groups
// on a temporary promote/* branch at C; run the remaining private checks locally on C; fast-forward production from P
// to C through scripts/doors/publication.py. A failure leaves production alone; promotion-repair.ts repairs the batch.
// A healthy batch makes no model call except a required independent approval.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import policy from "../../.work-on-code.json" with { type: "json" };
import { parseScriptArgs } from "../shared/script-cli";
import { untracedOf } from "./merge-trace";
import { approve, isApproved, tokenHashOf } from "./promotion-approval";
import type { Io } from "./promotion-io";
import { commandOf, realIo } from "./promotion-io";
import type { FailureKind } from "./promotion-repair";
import {
  claimRepair,
  deleteBranch,
  escalate,
  failCandidate,
  RUN_STILL_RUNNING,
  reportRepair,
  stepRepair,
} from "./promotion-repair";
import type { JobRecord, RunRecord } from "./promotion-run";
import {
  failedJobsOf,
  findRun,
  latestRunOf,
  PROMOTION_GROUPS,
  readJobs,
  readRun,
  startRunOn,
  verifyRunOf,
  writeRunEvidence,
} from "./promotion-run";
import type { PromotionState } from "./promotion-state";
import {
  evidenceDirOf,
  promoterCommandOf,
  readState,
  SHORT_SHA,
  save,
  shortOf,
} from "./promotion-state";
import {
  hasVersionTag,
  nextVersionOf,
  promotionTitleOf,
} from "./promotion-version";

const MINUTE = 60_000;
const DEFAULT_INTERVAL_MINUTES = 30;
const INTERVAL_MS: number =
  Number(Bun.env.LIFE_PROMOTION_INTERVAL_MIN ?? DEFAULT_INTERVAL_MINUTES) *
  MINUTE;
const RUN_LOOKUP_MINUTES = 10;
const RUN_LOOKUP_MS: number = RUN_LOOKUP_MINUTES * MINUTE;
const UNCERTAIN_WRITE_MINUTES = 30;
const UNCERTAIN_WRITE_MS: number = UNCERTAIN_WRITE_MINUTES * MINUTE;
const TITLE_SHA = 9;
const MAX_PUBLISH_RETRIES = 2;
const JSON_INDENT = 2;
const AWAITING_APPROVAL = "awaiting approval";
const APPROVAL_WAIT_HOURS = 4;
const APPROVAL_WAIT_MS: number = APPROVAL_WAIT_HOURS * 60 * MINUTE;
const MAX_APPROVAL_LAUNCHES = 2;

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

interface Tips {
  main: string;
  production: string;
}

const isTrustPath = (file: string): boolean =>
  TRUST_BOUNDARY.some((glob: Bun.Glob): boolean => glob.match(file));

/** The verifier files a range changes. Pure over the file list. */
const trustChangesOf = (files: string[]): string[] => files.filter(isTrustPath);

const evidenceDir = (io: Io): string => evidenceDirOf(io.common);
const pausedPath = (common: string): string =>
  join(common, "life-promotion-paused");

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

const fail = (
  io: Io,
  state: PromotionState,
  why: string,
  detail: string,
  kind: FailureKind = "check"
): Promise<PromotionState> => failCandidate(io, state, why, detail, kind);

/** Reconciles an interrupted promotion or sync write once against the remote. */
const PUBLICATION_RECORDS: Record<string, string> = {
  main: "life-publication.json",
  production: "life-publication-production.json",
};

/** The blocked write's identity: its branch and its record's attempt id, never the error text, which can vary. */
const writeKeyOf = async (io: Io, target: string): Promise<string> => {
  const file = Bun.file(join(io.common, PUBLICATION_RECORDS[target] ?? ""));
  const record: { attempt?: string; target?: string } = await file
    .json()
    .catch((): object => ({}));
  return `${target} ${record.attempt ?? record.target ?? "unreadable record"}`;
};

const reconcileWrites = async (
  io: Io,
  targets: string[] = ["production", "main"]
): Promise<{ key: string; what: string } | undefined> => {
  const [target, ...rest] = targets;
  if (target === undefined) {
    return undefined;
  }
  const res = await io.publication(["reconcile", target]);
  return res.code === 0
    ? reconcileWrites(io, rest)
    : {
        key: await writeKeyOf(io, target),
        what: `${target}: ${res.out.trim()}`,
      };
};

const finishPromotion = async (
  io: Io,
  state: PromotionState
): Promise<PromotionState> => {
  const base = state.base ?? "";
  const head = state.candidate ?? "";
  await io.log(
    `promoted ${shortOf(base)}..${shortOf(head)} as v${state.version} (run ${state.run})`
  );
  await hasVersionTag(io, head, state.version);
  return save(io, {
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

/** Pushes production P→C through the publisher with the promoter's evidence; every remote outcome is reconciled. */
const publish = async (
  io: Io,
  state: PromotionState
): Promise<PromotionState> => {
  const candidate = state.candidate ?? "";
  const pushed = await io.publication([
    "promote",
    state.base ?? "",
    candidate,
    state.evidence ?? "",
  ]);
  await io.log(
    `promote ${shortOf(state.base)}..${shortOf(candidate)}: ${pushed.out.trim()}`
  );
  if (pushed.code === 0) {
    return finishPromotion(io, state);
  }
  const tips = fetchBoth(io);
  if (tips.production === state.candidate) {
    // The push landed but its response was lost: the next step reconciles the publisher's record first.
    return state;
  }
  return reconcilePublishing(io, state, tips, pushed.out.trim());
};

/**
 * After a refused, failed or lost promotion push: production at C finishes it; production still at P retries the push
 * (bounded, infrastructure); production moved elsewhere (an emergency fix) drops the candidate so the next batch folds
 * and verifies afresh.
 */
const reconcilePublishing = async (
  io: Io,
  state: PromotionState,
  tips: Tips,
  why: string
): Promise<PromotionState> => {
  if (tips.production === state.candidate) {
    return finishPromotion(io, state);
  }
  if (tips.production !== state.base) {
    await io.log(
      `production moved to ${shortOf(tips.production)} while publishing: re-pinning after the fold`
    );
    return save(io, {
      ...state,
      lastStart: undefined,
      note: "production moved during publishing",
      phase: "idle",
    });
  }
  const retries = (state.publishRetries ?? 0) + 1;
  if (retries > MAX_PUBLISH_RETRIES) {
    return fail(io, state, "the promotion push kept failing", why, "infra");
  }
  return save(io, { ...state, note: why, publishRetries: retries });
};

/** Runs the private checks on the candidate locally, then fast-forwards production through the publisher. */
const runLocal = async (
  io: Io,
  current: PromotionState
): Promise<PromotionState> => {
  const candidate = current.candidate ?? "";
  const local = await io.localCheck(candidate, [...PROMOTION_GROUPS]);
  const logPath = join(evidenceDir(io), `${candidate}-local.log`);
  await mkdir(evidenceDir(io), { recursive: true });
  await writeFile(logPath, local.log);
  if (!local.isPassed) {
    return fail(
      io,
      current,
      local.isInfra === true
        ? "could not prepare the candidate checkout"
        : "local private checks failed",
      logPath,
      local.isInfra === true ? "infra" : "check"
    );
  }
  const evidencePath = join(evidenceDir(io), `${candidate}.json`);
  await writeFile(
    evidencePath,
    JSON.stringify({
      at: new Date(io.now()).toISOString(),
      base: current.base,
      branch: current.branch,
      candidate,
      local: logPath,
      run: current.run,
      verdict: "green",
    })
  );
  return publish(
    io,
    await save(io, {
      ...current,
      evidence: evidencePath,
      phase: "publishing",
      publishRetries: 0,
    })
  );
};

/** Resumes publishing after a restart or a lost response: the publisher reconciled its own write before this step. */
const resumePublishing = (
  io: Io,
  state: PromotionState,
  tips: Tips
): Promise<PromotionState> => {
  if (tips.production !== state.base || state.evidence === undefined) {
    return reconcilePublishing(io, state, tips, "resumed");
  }
  return publish(io, state);
};

/** Launches one independent approver for C with a fresh one-time token; one relaunch if it never answers. */
const requestApproval = async (
  io: Io,
  state: PromotionState,
  trust: string[]
): Promise<PromotionState> => {
  const base = state.base ?? "";
  const candidate = state.candidate ?? "";
  const current =
    state.approval?.candidate === candidate ? state.approval : undefined;
  // A launch that failed outright (no thread) retries on the next step; a live approver gets its wait.
  if (
    current !== undefined &&
    current.thread?.startsWith("failed") !== true &&
    io.now() - current.launchedAt < APPROVAL_WAIT_MS
  ) {
    return state;
  }
  const launches = (current?.launches ?? 0) + 1;
  if (launches > MAX_APPROVAL_LAUNCHES) {
    return escalate(
      io,
      state,
      `no independent approval of ${trust.length} verifier files for ${shortOf(candidate)}`
    );
  }
  const token = crypto.randomUUID();
  const pending = await save(io, {
    ...state,
    approval: {
      candidate,
      launchedAt: io.now(),
      launches,
      tokenHash: tokenHashOf(tokenHashOf(token)),
    },
    note: AWAITING_APPROVAL,
  });
  const thread = await io
    .agent(
      [
        `Independently review the verifier changes in Life ${base}..${candidate} (production..main): ${trust.join(", ")}.`,
        "Check that no change weakens its own acceptance (checks, proof selection, hooks, publishers, signing, release).",
        `If clear, record it: ${promoterCommandOf("approve")} ${candidate} <your model and thread> ${token} "<one line>". Otherwise fix it through a reviewed PR to main or report the finding. You did not write these changes. Never share the token.`,
      ].join("\n"),
      `Approve Life promotion ${candidate.slice(0, TITLE_SHA)}`,
      "approve"
    )
    .catch((error: unknown): string => `failed: ${String(error)}`);
  await io.log(
    `awaiting approval of ${trust.length} verifier files for ${shortOf(candidate)} (${thread})`
  );
  return save(io, {
    ...pending,
    approval: {
      ...(pending.approval ?? {
        candidate,
        launchedAt: io.now(),
        launches,
        tokenHash: "",
      }),
      thread,
    },
  });
};

const dispatchHostedRun = async (
  io: Io,
  state: PromotionState
): Promise<PromotionState> => {
  const candidate = state.candidate ?? "";
  const priorRun = latestRunOf(io, state);
  if (priorRun === undefined) {
    return fail(
      io,
      state,
      "could not read the branch's earlier runs",
      state.branch ?? "",
      "infra"
    );
  }
  const started = startRunOn(io, {
    branch: state.branch ?? "",
    candidate,
    title: state.title,
  });
  if (started !== "") {
    return fail(io, state, "could not start the hosted run", started, "infra");
  }
  await io.log(`dispatched ${state.branch} for ${shortOf(candidate)}`);
  return save(io, {
    ...state,
    lastStart: io.now(),
    note: undefined,
    phase: "hosted",
    priorRun,
    unreadableSince: undefined,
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
  if (
    trust.length > 0 &&
    !(await isApproved(io.common, state.candidate, state.approval))
  ) {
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
  if (tips.main === state.lastGreen) {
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
  const version = nextVersionOf(io);
  return save(io, {
    ...state,
    base: tips.production,
    branch: `promote/v${version}`,
    candidate: tips.main,
    title: promotionTitleOf(
      version,
      rangeCommits(io, tips.production, tips.main).length
    ),
    version,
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
    const sync = await io.publication(["sync", tips.production, tips.main]);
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
  // Only a verified promotion gets a version: a hotfix pushed past the promoter stays untagged.
  // The next batch waits for this tag, so it never takes the version the promoted commit should have.
  if (
    state.lastPromoted?.head === tips.production &&
    !(await hasVersionTag(io, tips.production))
  ) {
    return state;
  }
  if (tips.main === tips.production) {
    return save(io, {
      ...state,
      note: "nothing to promote",
      phase: "idle",
    });
  }
  if (!isBatchDue(io, state, tips, isNow)) {
    return state;
  }
  return approveOrDispatch(io, await pinCandidate(io, state, tips));
};

/** GitHub not answering for a dispatched run or its jobs: wait a bounded time, then count it as infrastructure. */
const waitOnUnreadable = async (
  io: Io,
  state: PromotionState,
  run: number
): Promise<PromotionState> => {
  const since = state.unreadableSince ?? io.now();
  if (io.now() - since > RUN_LOOKUP_MS) {
    return fail(
      io,
      state,
      `run ${run} stayed unreadable`,
      `run ${run}`,
      "infra"
    );
  }
  await io.log(`run ${run}: unreadable, waiting`);
  return state.unreadableSince === undefined
    ? save(io, { ...state, unreadableSince: since })
    : state;
};

/** A run still running: its first job failed for the code starts repair at once (the coordinator watches the rest). */
const failEarlyOrWait = async (
  io: Io,
  state: PromotionState,
  hosted: { jobs: JobRecord[]; run: RunRecord; runUrl: string }
): Promise<PromotionState> => {
  const failed = failedJobsOf(hosted.jobs)
    .map((j: JobRecord): string => `job "${j.name}" ${j.conclusion}`)
    .join("; ");
  if (failed !== "") {
    await writeRunEvidence(io.common, state, {
      jobs: hosted.jobs,
      run: hosted.run,
      verdict: { early: failed },
    });
    return fail(
      io,
      state,
      `${failed} (${RUN_STILL_RUNNING})`,
      hosted.runUrl,
      "check"
    );
  }
  return state.unreadableSince === undefined
    ? state
    : save(io, { ...state, unreadableSince: undefined });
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
          `branch ${current.branch}`,
          "infra"
        )
      : current;
  }
  const state = await save(io, { ...current, run });
  const runData = readRun(io, run);
  const jobs = runData === undefined ? undefined : readJobs(io, run);
  if (
    runData === undefined ||
    (runData.status === "completed" && jobs === undefined)
  ) {
    return waitOnUnreadable(io, state, run);
  }
  const runUrl = `https://github.com/${io.repository}/actions/runs/${run}`;
  if (runData.status !== "completed" || jobs === undefined) {
    return failEarlyOrWait(io, state, {
      jobs: jobs ?? [],
      run: runData,
      runUrl,
    });
  }
  const verdict = verifyRunOf(runData, jobs, {
    branch: state.branch ?? "",
    candidate: state.candidate ?? "",
    repository: io.repository,
  });
  await writeRunEvidence(io.common, state, { jobs, run: runData, verdict });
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
    runUrl,
    verdict.isRunnerFault ? "infra" : "check"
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
      return startBatch(io, state, tips, isNow);
    case "repairing":
      return stepRepair(io, state, tips.main);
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

/**
 * A publication write the promoter cannot settle (a landing in progress, or a failed one left for a person): wait,
 * and mail the owner once if it is still uncertain after UNCERTAIN_WRITE_MS. A person's reconcile resumes the loop.
 */
const waitOnUncertainWrite = async (
  io: Io,
  state: PromotionState,
  blocked: { key: string; what: string }
): Promise<PromotionState> => {
  const { key, what } = blocked;
  await io.log(`waiting on an uncertain write: ${what}`);
  // Each blocked write is its own (branch and attempt id, not the varying error): its own clock, its own mail.
  const uncertain =
    state.uncertain?.key === key
      ? state.uncertain
      : { isMailed: false, key, since: io.now() };
  if (uncertain.isMailed || io.now() - uncertain.since < UNCERTAIN_WRITE_MS) {
    return state.uncertain === uncertain
      ? state
      : save(io, { ...state, uncertain });
  }
  const isMailed = await io.mail(
    "Life publication needs attention",
    [
      `A publication write has stayed uncertain for ${UNCERTAIN_WRITE_MINUTES} minutes: ${what}.`,
      "Main admissions or promotion wait until an agent reconciles it by hand (docs/builders.md). Promotion resumes on its own after that.",
    ].join("\n")
  );
  // A failed mail is retried on the next step; only an accepted one marks the write as reported.
  return save(io, { ...state, uncertain: { ...uncertain, isMailed } });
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
    const unsent = state.unsentMail;
    return unsent !== undefined && (await io.mail(unsent.subject, unsent.text))
      ? save(io, { ...state, unsentMail: undefined })
      : state;
  }
  const unreconciled = await reconcileWrites(io);
  if (unreconciled !== undefined) {
    return waitOnUncertainWrite(io, state, unreconciled);
  }
  const settled =
    state.uncertain === undefined
      ? state
      : await save(io, { ...state, uncertain: undefined });
  return stepOf(io, settled, fetchBoth(io), options.isNow === true);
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
      "Usage: bun scripts/doors/promotion.ts step [--now] | status | approve <sha> <reviewer> <token> [note] | claim <batch> <thread> | report <batch> <thread> repaired|unrepaired <causes json>",
  });
  const [command = "step", ...rest] = positionals;
  if (command === "approve") {
    const [candidate = "", reviewer = "", token = "", ...note] = rest;
    await approve(readCommon(), {
      candidate,
      note: note.join(" "),
      reviewer,
      token,
    });
  } else if (command === "claim") {
    await claimRepair(readCommon(), rest[0] ?? "", rest[1] ?? "");
  } else if (command === "report") {
    await reportRepair(readCommon(), {
      batch: rest[0] ?? "",
      by: rest[1] ?? "",
      causes: rest[3] ?? "",
      outcome: rest[2] ?? "",
    });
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

export { pausedPath, stepPromotion, trustChangesOf };
