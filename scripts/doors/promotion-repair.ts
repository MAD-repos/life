// Batched repair of a failed promotion. A healthy batch never reaches this file. A failed batch keeps its pinned
// candidate: the promoter collects the evidence locally, prepares a formatter-only autofix patch without a model, and
// launches ONE coordinator for the batch (role "coordinate"; the private launcher picks its model, outside Life). The
// coordinator claims the batch (a duplicate is refused), groups the failures by root cause, lands focused fixes through
// main's review door and reports. The next step pins main once for a combined recheck. Main keeps admitting work the
// whole time and its movement never counts as a repair. Infrastructure failures retry the same candidate on their own
// budget, without a model. Two unsuccessful attempts escalate with the evidence and stop the loop.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { Io } from "./promotion-io";
import type { PromotionState, Repair, RepairCause } from "./promotion-state";
import {
  evidenceDirOf,
  readState,
  SHORT_SHA,
  save,
  shortOf,
  writeState,
} from "./promotion-state";

const MINUTE = 60_000;
const TITLE_SHA = 9;
/** Unsuccessful repair attempts (per batch and per cause) before the loop stops and mails. */
const MAX_REPAIR_ATTEMPTS = 2;
/** Infrastructure retries of one candidate before it mails instead. */
const MAX_INFRA_RETRIES = 2;
/** Coordinator launches per attempt: a launch that never claims within CLAIM_MINUTES is retried. */
const MAX_LAUNCHES = 3;
const CLAIM_MINUTES = 20;
const CLAIM_MS: number = CLAIM_MINUTES * MINUTE;
const MAX_WORKERS = 4;
const LOG_LIMIT = 200_000;

type FailureKind = "check" | "infra";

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

const escalate = async (
  io: Io,
  state: PromotionState,
  why: string
): Promise<PromotionState> => {
  await io.log(`ESCALATED ${shortOf(state.candidate)}: ${why}`);
  await io.mail(
    "Life promotion needs attention",
    [
      `Main snapshot ${state.candidate} could not be promoted to production (${state.base}).`,
      `Why: ${why}`,
      `Evidence (on the Mac): ${state.repair?.evidence ?? "none collected"}`,
      `Causes: ${JSON.stringify(state.repair?.causes ?? [])}`,
      "Automatic repair is stopped. Production and releases are unchanged and main keeps admitting work.",
      "An agent resumes it with tools/promote.sh resume promotion once main is fixed.",
    ].join("\n")
  );
  return save(io, { ...state, note: why, phase: "escalated" });
};

/** Writes the failure, the failed job logs, the changed files and an autofix patch under the evidence directory. */
const collectEvidence = async (
  io: Io,
  state: PromotionState,
  why: string,
  detail: string
): Promise<string> => {
  const candidate = state.candidate ?? "";
  const dir = join(evidenceDirOf(io.common), `${candidate}-repair`);
  await mkdir(dir, { recursive: true });
  const changed = io.git([
    "diff",
    "--name-only",
    "--no-renames",
    state.base ?? "",
    candidate,
  ]);
  const logs =
    state.run === undefined
      ? ""
      : io
          .gh(["run", "view", String(state.run), "--log-failed"])
          .stdout.slice(-LOG_LIMIT);
  const patch = await io.autofix(state.base ?? "", candidate);
  await Promise.all([
    writeFile(
      join(dir, "failure.md"),
      `# ${shortOf(candidate)} (production ${shortOf(state.base)})\n\nWhy: ${why}\nDetail: ${detail}\n`
    ),
    writeFile(join(dir, "changed-files.txt"), `${changed}\n`),
    writeFile(join(dir, "failed-jobs.log"), logs),
    ...(patch === "" ? [] : [writeFile(join(dir, "autofix.patch"), patch)]),
  ]);
  await io.log(
    `evidence for ${shortOf(candidate)} in ${dir}${patch === "" ? "" : " (autofix patch ready)"}`
  );
  return dir;
};

const coordinatorBriefOf = (state: PromotionState, repair: Repair): string =>
  [
    `Coordinate the repair of Life promotion batch ${repair.batch} (attempt ${repair.attempts + 1} of ${MAX_REPAIR_ATTEMPTS}).`,
    `Latest failed candidate: ${state.candidate} (production ${state.base}). Why: ${state.note ?? "see evidence"}.`,
    `Private evidence on this Mac (never publish it): ${repair.evidence}. failure.md, failed-jobs.log, changed-files.txt, and autofix.patch when a formatter could fix something.`,
    `Earlier causes: ${JSON.stringify(repair.causes)}.`,
    "",
    `1. First run: tools/promote.sh claim ${repair.batch} <your thread id>. If it refuses, another coordinator owns this batch: stop.`,
    "2. Apply autofix.patch first when present (no model needed for it). Group the remaining failures by root cause. One repair per cause.",
    `3. At most ${MAX_WORKERS} concurrent workers, only for independent changes, each in its own worktree; serialize changes to overlapping files.`,
    "   Route every worker through model-router at dispatch with live availability, quotas and preferences, never the project default:",
    "   mechanical lint, simple types and stale fixtures → Hydrogen; broken tests and integration regressions → Neon; Opus or Astra only for hard architectural failures. No paid fallback.",
    "4. Never weaken a test or gate, drop a regression case or change intended behavior to get green. A verifier or gate change needs its separate approval at promotion.",
    "5. Each fix: focused proof, a reviewed PR to main landed with tools/merge-pr.sh. Main keeps moving; do not wait for it to settle.",
    `6. Then report once: tools/promote.sh report ${repair.batch} repaired|unrepaired '[{"id":"<cause>","status":"fixed|unfixed","landed":["<main sha>"]}]'.`,
    "   The promoter then runs ONE combined recheck of main, including later work. Do not dispatch full CI yourself.",
  ].join("\n");

/** Launches the batch's coordinator once per call; the state is saved first, so a crash never launches twice unseen. */
const launchCoordinator = async (
  io: Io,
  state: PromotionState,
  repair: Repair
): Promise<PromotionState> => {
  const pending = await save(io, {
    ...state,
    phase: "repairing",
    repair: {
      ...repair,
      claimedBy: undefined,
      launchedAt: io.now(),
      launches: repair.launches + 1,
      reported: undefined,
    },
  });
  const ref = await io
    .agent(
      coordinatorBriefOf(pending, pending.repair ?? repair),
      `Repair Life promotion ${repair.batch.slice(0, TITLE_SHA)}`,
      "coordinate"
    )
    .catch((error: unknown): string => `failed: ${String(error)}`);
  await io.log(
    `repair coordinator for ${shortOf(repair.batch)} (launch ${repair.launches + 1}): ${ref}`
  );
  return pending;
};

/** The next attempt of a repair, or an escalation once the attempts are spent. */
const nextAttempt = (
  io: Io,
  state: PromotionState,
  repair: Repair,
  why: string
): Promise<PromotionState> => {
  const attempts = repair.attempts + 1;
  const spent = repair.causes.filter(
    (c: RepairCause): boolean =>
      c.status === "unfixed" && c.attempts >= MAX_REPAIR_ATTEMPTS
  );
  if (attempts >= MAX_REPAIR_ATTEMPTS || spent.length > 0) {
    return escalate(
      io,
      { ...state, repair: { ...repair, attempts } },
      [
        `${why}; ${attempts} unsuccessful repair attempts`,
        ...spent.map((c: RepairCause): string => `${c.id} unfixed twice`),
      ].join("; ")
    );
  }
  return launchCoordinator(io, state, { ...repair, attempts, launches: 0 });
};

/** A failed candidate: infrastructure retries the same snapshot; a check failure starts or continues its repair. */
const failCandidate = async (
  io: Io,
  state: PromotionState,
  why: string,
  detail: string,
  kind: FailureKind
): Promise<PromotionState> => {
  deleteBranch(io, state.branch);
  await io.log(`FAILED ${shortOf(state.candidate)} (${kind}): ${why}`);
  if (kind === "infra") {
    const infra = (state.infra ?? 0) + 1;
    if (infra > MAX_INFRA_RETRIES) {
      return escalate(
        io,
        { ...state, infra },
        `infrastructure failed ${infra} times: ${why} (${detail})`
      );
    }
    // Retry the same pinned snapshot from the approval step (a granted approval stays bound to it).
    return save(io, {
      ...state,
      infra,
      note: why,
      phase: "approval",
      rerun: false,
      run: undefined,
    });
  }
  const failed = { ...state, infra: 0, note: why };
  const evidence = await collectEvidence(io, failed, why, detail);
  if (state.repair === undefined) {
    return launchCoordinator(io, failed, {
      attempts: 0,
      batch: state.candidate ?? "",
      causes: [],
      evidence,
      launchedAt: 0,
      launches: 0,
    });
  }
  // A combined recheck after a reported repair failed: that attempt was unsuccessful.
  return nextAttempt(
    io,
    failed,
    { ...state.repair, evidence },
    `recheck of ${shortOf(state.candidate)} failed`
  );
};

/** One step while repairing. Main's movement is ignored here: only the coordinator's report ends an attempt. */
const stepRepair = (
  io: Io,
  state: PromotionState,
  mainTip: string
): Promise<PromotionState> => {
  const { repair } = state;
  if (repair === undefined) {
    return save(io, { ...state, phase: "idle" });
  }
  if (repair.reported === "unrepaired") {
    return nextAttempt(
      io,
      state,
      repair,
      "the coordinator could not repair it"
    );
  }
  if (repair.reported === "repaired") {
    if (mainTip === state.candidate) {
      return nextAttempt(
        io,
        state,
        repair,
        "reported repaired but nothing landed on main"
      );
    }
    // Pin main now for one combined recheck; the repair stays until production moves.
    return save(io, {
      ...state,
      lastStart: undefined,
      note: "combined recheck due",
      phase: "idle",
    });
  }
  if (
    repair.claimedBy === undefined &&
    io.now() - repair.launchedAt >= CLAIM_MS
  ) {
    return repair.launches >= MAX_LAUNCHES
      ? escalate(
          io,
          state,
          `no coordinator claimed batch ${shortOf(repair.batch)} after ${repair.launches} launches`
        )
      : launchCoordinator(io, state, repair);
  }
  return Promise.resolve(state);
};

const repairingStateOf = async (
  common: string,
  batch: string
): Promise<PromotionState & { repair: Repair }> => {
  const state = await readState(common);
  if (state.phase !== "repairing" || state.repair?.batch !== batch) {
    throw new Error(
      `No repair is open for batch ${batch.slice(0, SHORT_SHA)} (phase ${state.phase})`
    );
  }
  return { ...state, repair: state.repair };
};

/** A coordinator claims its batch; a second coordinator (a duplicate or lost launch) is refused and stops. */
const claimRepair = async (
  common: string,
  batch: string,
  claimant: string
): Promise<void> => {
  const state = await repairingStateOf(common, batch);
  if (claimant === "") {
    throw new Error("Usage: claim <batch sha> <thread id>");
  }
  if (
    state.repair.claimedBy !== undefined &&
    state.repair.claimedBy !== claimant
  ) {
    throw new Error(
      `Batch ${batch.slice(0, SHORT_SHA)} is already claimed by ${state.repair.claimedBy}: stop`
    );
  }
  await writeState(
    common,
    { ...state, repair: { ...state.repair, claimedBy: claimant } },
    Date.now()
  );
};

const REPORTED_CAUSES = z.array(
  z.object({
    id: z.string().min(1),
    landed: z.array(z.string()).optional(),
    status: z.enum(["fixed", "unfixed"]),
  })
);

/** The claimed coordinator reports its attempt; each named cause counts one more attempt. */
const reportRepair = async (
  common: string,
  batch: string,
  outcome: string,
  causesJson: string
): Promise<void> => {
  const state = await repairingStateOf(common, batch);
  if (state.repair.claimedBy === undefined) {
    throw new Error("Claim the batch before reporting it");
  }
  if (outcome !== "repaired" && outcome !== "unrepaired") {
    throw new Error(
      "Usage: report <batch sha> repaired|unrepaired '<causes json>'"
    );
  }
  const parsed = REPORTED_CAUSES.safeParse(JSON.parse(causesJson));
  if (!parsed.success) {
    throw new Error(
      'Causes must be [{"id","status":"fixed|unfixed","landed"?}]'
    );
  }
  const reported = parsed.data;
  const causes = [...state.repair.causes];
  for (const cause of reported) {
    const at = causes.findIndex((c: RepairCause): boolean => c.id === cause.id);
    const attempts = (at === -1 ? 0 : (causes[at]?.attempts ?? 0)) + 1;
    const next: RepairCause = { ...cause, attempts };
    if (at === -1) {
      causes.push(next);
    } else {
      causes[at] = next;
    }
  }
  await writeState(
    common,
    { ...state, repair: { ...state.repair, causes, reported: outcome } },
    Date.now()
  );
};

export type { FailureKind };
export {
  claimRepair,
  deleteBranch,
  escalate,
  failCandidate,
  MAX_REPAIR_ATTEMPTS,
  reportRepair,
  stepRepair,
};
