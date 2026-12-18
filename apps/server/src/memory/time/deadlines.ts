import { daysBefore } from "../../core/clock";
import { dayStart, readZones, zoneAt, zoneNow } from "./zone-store";

/** Local day pattern (`YYYY-MM-DD`). */
const LOCAL_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Deadline instant in ms for either an ISO datetime or a local day (`YYYY-MM-DD`, end of that local day).
 * Uses `zone` when given, else the owner's zone at `at` (`zoneAt`) when zone history exists, else `zoneNow()`. Pure.
 */
export function deadlineInstantMsOf(
  raw: string | null | undefined,
  opts?: { at?: string; zone?: string }
): number | undefined {
  if (raw === null || raw === undefined || raw === "") {
    return undefined;
  }
  if (LOCAL_DAY.test(raw)) {
    const tz =
      opts?.zone ??
      (opts?.at !== undefined && readZones().length > 0
        ? zoneAt(opts.at)
        : zoneNow());
    const ms = dayStart(daysBefore(raw, -1), tz).getTime() - 1;
    return Number.isFinite(ms) ? ms : undefined;
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : undefined;
}

/** Earliest future deadline instant (strictly after `nowMs`) among `deadlines`, or undefined when none is in the future. Pure. */
export function earliestFutureDeadlineMsOf(
  deadlines: readonly (string | null | undefined)[],
  nowMs: number,
  opts?: { at?: string; zone?: string }
): number | undefined {
  let earliest: number | undefined;
  for (const raw of deadlines) {
    const ms = deadlineInstantMsOf(raw, opts);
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
