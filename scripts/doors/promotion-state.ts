// The promoter's persisted state: one JSON file in the Git common directory, replaced atomically. Shared by the
// promoter's steps and the repair coordinator's claim and report commands.
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Io } from "./promotion-io";

const SHORT_SHA = 12;
const JSON_INDENT = 2;

type Phase =
  | "idle"
  | "approval"
  | "hosted"
  | "local"
  | "publishing"
  | "repairing"
  | "escalated";

/** One root cause a repair coordinator named, and the attempts spent on it. */
interface RepairCause {
  attempts: number;
  id: string;
  /** The main commits (reviewed landings) that addressed it. */
  landed?: string[];
  status: "fixed" | "unfixed";
}

/** The repair of one failed batch: persisted, so restarts and main's movement never duplicate or reset it. */
interface Repair {
  /** Unsuccessful attempts: a recheck that still failed, or a coordinator that reported it could not repair. */
  attempts: number;
  /** The failed candidate this repair answers; rechecks keep it until production moves. */
  batch: string;
  causes: RepairCause[];
  /** The coordinator's thread, recorded by its own claim; a second claim for the same attempt is refused. */
  claimedBy?: string;
  /** Local, private evidence for the coordinator: failure summary, logs, changed files, autofix patch. */
  evidence: string;
  launchedAt: number;
  /** Launches of the current attempt's coordinator (lost or failed launches retry, bounded). */
  launches: number;
  /** Set when the coordinator reports; the next step pins main for one combined recheck. */
  reported?: "repaired" | "unrepaired";
}

interface PromotionState {
  base?: string;
  branch?: string;
  candidate?: string;
  /** The promoter's evidence file for the candidate, once its hosted run and local checks passed. */
  evidence?: string;
  /** Infrastructure failures of the current candidate (never a repair attempt, never a model call). */
  infra?: number;
  lastGreen?: string;
  lastPromoted?: { at: string; base: string; head: string; run: number };
  lastStart?: number;
  note?: string;
  phase: Phase;
  /** Failed promotion pushes while production stayed at the base (infrastructure, bounded). */
  publishRetries?: number;
  repair?: Repair;
  rerun?: boolean;
  run?: number;
  updatedAt?: string;
}

const shortOf = (sha: string | undefined): string | undefined =>
  sha?.slice(0, SHORT_SHA);
const statePathOf = (common: string): string =>
  join(common, "life-promotion.json");
const evidenceDirOf = (common: string): string =>
  join(common, "life-promotion");

const readState = async (common: string): Promise<PromotionState> => {
  const file = Bun.file(statePathOf(common));
  if (!(await file.exists())) {
    return { phase: "idle" };
  }
  const state: PromotionState = JSON.parse(await file.text());
  return state;
};

const writeState = async (
  common: string,
  state: PromotionState,
  now: number
): Promise<PromotionState> => {
  const next = { ...state, updatedAt: new Date(now).toISOString() };
  const path = statePathOf(common);
  await writeFile(
    `${path}.tmp`,
    `${JSON.stringify(next, undefined, JSON_INDENT)}\n`
  );
  // Rename is atomic: a crash leaves the old or the new state, never half of one.
  await rename(`${path}.tmp`, path);
  return next;
};

const save = (io: Io, state: PromotionState): Promise<PromotionState> =>
  writeState(io.common, state, io.now());

export type { Phase, PromotionState, Repair, RepairCause };
export {
  evidenceDirOf,
  readState,
  SHORT_SHA,
  save,
  shortOf,
  statePathOf,
  writeState,
};
