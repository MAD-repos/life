import { join } from "node:path";
import { DAY } from "../../core/clock";
import { readJson } from "../../core/files";
import { readAppended } from "../../core/jsonl";
import { Correction } from "../../records/correction";
import { CORRECTIONS, OUT } from "../store/memory-paths";

// His Later "when I'm home" (v4.1, bundle H): a `later` instruction naming home holds a check 24 hours (`laterOf`), and
// his next arrival home ends it sooner, worked out when read (`laterUntilOf`, and in `readGateMatters` for the matter
// snooze that Later set) from the last arrival home the agent service saw (`agent-service/owner-requests/later-home.ts`).

/** A `later` instruction that waits for home, as written ("when I'm home", "once I get back home", "at home"), never a negated one. */
const HOME =
  /(?<!\bnot\s)\b(?:(?:when|once|until|till)\s+I(?:'m|\s+am|\s+get|\s+got|\s+arrive)(?:\s+back)?\s+home|at\s+home)\b/i;
/** Whether a `later` instruction's words ask to wait until he is home. Pure. */
export const isHomeLaterOf = (text: string) => HOME.test(text);

/** How long a Later that waits for home holds at most. */
export const HOME_LATER_FOR = DAY;

/** His last arrival home the agent service saw, while a Later waited for it (`recordArrivalHome`): Life's state, never his data. */
export const HOME_ARRIVAL = join(OUT, "home-arrival.json");

/** When he last arrived home, as the agent service saw it; none before. */
export const readHomeArrival = () =>
  readJson<{ at?: string }>(HOME_ARRIVAL)?.at;

const MOVE_PREFIX = "move:";
const MOVE_STEP_SUFFIX = /\/.*$/;

interface MatterLaterRecord {
  at: string;
  home: boolean;
  until: string;
}

const matterIdOfLaterCorrection = (
  c: Extract<Correction, { kind: "deferred" }>
): string | undefined => {
  if (c.matter !== undefined && c.matter !== "") {
    return c.matter;
  }
  const key = c.ref.replace(MOVE_STEP_SUFFIX, "");
  if (key.startsWith(MOVE_PREFIX)) {
    return key.slice(MOVE_PREFIX.length);
  }
  return key.startsWith("matter_") ? key : undefined;
};

/** Latest `deferred` correction per matter id (cached by `readAppended`). */
const readLatestMatterLaters = (): Map<string, MatterLaterRecord> =>
  readAppended<Correction, Map<string, MatterLaterRecord>>(
    CORRECTIONS,
    Correction,
    () => new Map(),
    (fold, c) => {
      if (c.kind !== "deferred") {
        return;
      }
      const matterId = matterIdOfLaterCorrection(c);
      if (matterId !== undefined) {
        fold.set(matterId, {
          at: c.at,
          home: c.home === true,
          until: c.until,
        });
      }
    }
  );

/**
 * For each matter whose latest `deferred` correction was a "when I'm home" Later (`home: true`) and whose owner has
 * since arrived home (`Date.parse(arrived) > Date.parse(at)`), returns the exact `until` that Later wrote.
 * Callers lift `m.snoozedUntil` ONLY when `m.snoozedUntil === until`, so any independent snooze stays intact.
 */
export function readLiftedHomeSnoozes(
  matterNow: (id: string) => string = (id) => id
): Map<string, string> {
  const arrived = readHomeArrival();
  if (arrived === undefined || arrived === "") {
    return new Map();
  }
  const arrivedMs = Date.parse(arrived);
  if (!Number.isFinite(arrivedMs)) {
    return new Map();
  }
  const latestByTarget = new Map<string, MatterLaterRecord>();
  for (const [rawId, rec] of readLatestMatterLaters()) {
    const id = matterNow(rawId);
    const prev = latestByTarget.get(id);
    if (prev === undefined || Date.parse(rec.at) >= Date.parse(prev.at)) {
      latestByTarget.set(id, rec);
    }
  }
  const lifted = new Map<string, string>();
  for (const [id, rec] of latestByTarget) {
    if (rec.home && arrivedMs > Date.parse(rec.at)) {
      lifted.set(id, rec.until);
    }
  }
  return lifted;
}
