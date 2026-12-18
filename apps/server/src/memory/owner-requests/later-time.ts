import { clock, daysBefore } from "../../core/clock";
import type { StoredDraft } from "../asks/draft";
import { HOME_LATER_FOR, isHomeLaterOf } from "../intake/arrival-home";
import { decidingOf } from "../ledger/instructions";
import { dayStart, wall, zoneNow } from "../time/zone-store";
import { requestInstructionsOf } from "./owner-request-problems";
import type { RequestForOwner } from "./requests-for-owner";
import { readSubmittedRequestById } from "./submitted-requests";

// When his Later on a check ends (`laterOf`): the time his `later` instruction names, read on the same instructions the
// gate reads (`requestInstructionsOf`), else Life's own time.

/** The times of day a `later` instruction may name in words, as HH:MM. */
const TIMES_OF_DAY: readonly [RegExp, string][] = [
  [/\bmorning\b/i, "09:00"],
  [/\b(?:noon|lunch)\b/i, "12:00"],
  [/\bafternoon\b/i, "14:00"],
  [/\bevening\b/i, "18:00"],
  [/\b(?:tonight|night)\b/i, "20:00"],
];
const CLOCK_TIME = /\b(\d{1,2})(?::(\d\d))?\s*(am|pm)\b|\b(\d{1,2}):(\d\d)\b/i;

/** The time of day a `later` instruction's words name ("this evening", "at 7pm", "19:30"), as HH:MM; none when they name none. Pure. */
export function laterTimeOf(text: string) {
  const m = CLOCK_TIME.exec(text);
  if (m) {
    const h = Number(m[1] ?? m[4]) % 12;
    const hour = m[3]
      ? h + (m[3].toLowerCase() === "pm" ? 12 : 0)
      : Number(m[4]);
    const minute = m[2] ?? m[5] ?? "00";
    return hour < 24 ? `${String(hour).padStart(2, "0")}:${minute}` : undefined;
  }
  return TIMES_OF_DAY.find(([re]) => re.test(text))?.[1];
}

/** What his Later's timing reads of a check: its persisted return time, deadline, matter, draft and asking agent's project. */
export type LaterOn = Pick<RequestForOwner, "deadline"> & {
  askAgainAt?: string | null;
  draft?: StoredDraft | null;
  matter: { id: string } | null;
  project?: string | null;
};

/** Check `c` as his Later reads it: its persisted return time, matter (a new matter's is its ref), its draft, its request's agent's project. */
export const laterOnOf = (c: RequestForOwner): LaterOn => ({
  askAgainAt: c.askAgainAt,
  deadline: c.deadline,
  draft: c.draft,
  matter: c.matter ?? (c.group === "new matter" ? { id: c.ref } : null),
  project:
    c.kind === "agent question"
      ? readSubmittedRequestById(c.ref)?.project
      : undefined,
});

/** Local day pattern (`YYYY-MM-DD`). */
const LOCAL_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Deadline instant in ms for either an ISO datetime or a local day (`YYYY-MM-DD`, end of that local day). Pure. */
export function deadlineInstantMsOf(
  raw: string | null | undefined
): number | undefined {
  if (raw === null || raw === undefined || raw === "") {
    return undefined;
  }
  if (LOCAL_DAY.test(raw)) {
    const ms = dayStart(daysBefore(raw, -1), zoneNow()).getTime() - 1;
    return Number.isFinite(ms) ? ms : undefined;
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : undefined;
}

/** Earliest future deadline instant (strictly after `nowMs`) among `deadlines`, or undefined when none is in the future. Pure. */
export function earliestFutureDeadlineMsOf(
  deadlines: readonly (string | null | undefined)[],
  nowMs: number
): number | undefined {
  let earliest: number | undefined;
  for (const raw of deadlines) {
    const ms = deadlineInstantMsOf(raw);
    if (
      ms !== undefined &&
      ms > nowMs &&
      (earliest === undefined || ms < earliest)
    ) {
      earliest = ms;
    }
  }
  return earliest;
}

/**
 * A card's persisted return time (`askAgainAt`) as shown on the wire and bound into `cardVersion`:
 * returns the exact ISO instant when it is strictly in the future and strictly before any known future `deadline`;
 * returns `null` when absent, already passed, or at/after a known future deadline. Pure.
 */
export function effectiveAskAgainAtOf(
  askAgainAt: string | null | undefined,
  deadline: string | null | undefined,
  now = clock()
): string | null {
  if (askAgainAt === null || askAgainAt === undefined || askAgainAt === "") {
    return null;
  }
  const atMs = Date.parse(askAgainAt);
  const nowMs = now.getTime();
  if (!Number.isFinite(atMs) || atMs <= nowMs) {
    return null;
  }
  const deadlineMs = deadlineInstantMsOf(deadline);
  if (deadlineMs !== undefined && deadlineMs > nowMs && atMs >= deadlineMs) {
    return null;
  }
  return askAgainAt;
}

/**
 * His `later` instruction in force on check `c` (`decidingOf`), its words, read as the gate reads his instructions
 * (`requestInstructionsOf`: its matter's people and projects, its draft's chat and person, its agent's project): the
 * narrower one when both it and an older or newer one on everything stand.
 */
export function laterInstructionOf(c: LaterOn, now = clock()) {
  const lines = decidingOf(
    requestInstructionsOf(
      { draft: c.draft, matter: c.matter?.id, project: c.project },
      now
    ),
    ["later"]
  );
  return (lines.findLast((i) => i.effect.about !== "all") ?? lines.at(-1))
    ?.text;
}

/** Life's time for his Later before a deadline: 3 hours before it, never sooner than 30 minutes from now, and strictly before any known future deadline. */
export const BEFORE_DEADLINE_MS = 3 * 3_600_000;
const SOONEST_MS = 30 * 60_000;

/**
 * Caps a stored hold `until` at read time against the card/step's current future `deadlineMs`: returns `undefined` once
 * expired or once `nowMs` has reached the pre-deadline window (`deadlineMs - BEFORE_DEADLINE_MS`) of a deadline the hold
 * would otherwise outlast. Keeps `until` unchanged when it is already strictly before `deadlineMs`. Pure.
 */
export function capHoldByDeadline(
  until: string | undefined,
  deadlineMs: number | undefined,
  nowMs: number
): string | undefined {
  if (until === undefined || until === "") {
    return undefined;
  }
  const untilMs = Date.parse(until);
  if (!Number.isFinite(untilMs) || untilMs <= nowMs) {
    return undefined;
  }
  if (deadlineMs === undefined || deadlineMs <= nowMs || untilMs < deadlineMs) {
    return until;
  }
  const capMs = deadlineMs - BEFORE_DEADLINE_MS;
  return capMs > nowMs ? new Date(capMs).toISOString() : undefined;
}

/** Strict upper bound before a known future `deadline`, or `+Infinity` when there is none or it is already overdue. Pure. */
const deadlineCapOf = (deadline: string | null | undefined, nowMs: number) => {
  const deadlineMs = deadlineInstantMsOf(deadline);
  if (deadlineMs === undefined || deadlineMs <= nowMs) {
    return Number.POSITIVE_INFINITY;
  }
  const preferred = Math.max(
    deadlineMs - BEFORE_DEADLINE_MS,
    nowMs + SOONEST_MS
  );
  if (preferred < deadlineMs) {
    return preferred;
  }
  const half = nowMs + Math.floor((deadlineMs - nowMs) / 2);
  return Math.min(Math.max(half, nowMs + 1), deadlineMs - 1);
};

/**
 * Until when his Later holds check `c` from `now`: its persisted `askAgainAt` when valid and before any future deadline;
 * else 24 hours when his newest `later` instruction on it names home (`isHomeLaterOf`: his arrival home ends it sooner),
 * else the next time of day it names (`laterTimeOf`), else tomorrow 9:00 where he is; strictly before any known future deadline.
 */
export function laterOf(
  c: LaterOn,
  now = clock(),
  instruction = laterInstructionOf(c, now)
) {
  const persisted = effectiveAskAgainAtOf(c.askAgainAt, c.deadline, now);
  if (persisted !== null && (instruction === undefined || instruction === "")) {
    return persisted;
  }
  const nowMs = now.getTime();
  const zone = zoneNow();
  const today = wall(now.toISOString(), zone).day;
  const time = instruction && laterTimeOf(instruction);
  const at = (day: string, hm: string) => dayStart(day, zone, hm).getTime();
  const nextAt = time
    ? [at(today, time), at(daysBefore(today, -1), time)].find((t) => t > nowMs)
    : at(daysBefore(today, -1), "09:00");
  const next =
    instruction && isHomeLaterOf(instruction) ? nowMs + HOME_LATER_FOR : nextAt;
  const cap = deadlineCapOf(c.deadline, nowMs);
  return new Date(Math.min(next ?? nowMs + SOONEST_MS, cap)).toISOString();
}
