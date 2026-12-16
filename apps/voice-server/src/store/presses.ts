// Button presses (docs/voice/research/hey-life.md): persisted per source, accelerated through
// block closure and settled once Mac ordered proof and any overlapping jobs cover `pressedAt`.

import { clock } from "@life/server/src/core/clock";
import type { Db } from "@voice/db";
import {
  buttonPresses,
  sources,
  speechFragments,
  transcriptionJobs,
  unfinishedJobStates,
} from "@voice/db/schema";
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  sql,
} from "drizzle-orm";
import { logChange } from "./change-log";

export type ButtonPressRow = typeof buttonPresses.$inferSelect;

/** How far back before a press an overlapping unfinished job can still hold words for it. */
const PRESS_OVERLAP_LOOKBACK_MS = 120_000;
/** Ancient pending presses that never received audio coverage expire rather than holding forever. */
const PRESS_EXPIRE_MS = 3_600_000;

/**
 * Records a live short press idempotently. A repeat with the same `id` returns the stored row.
 */
export function recordPress(
  db: Db,
  press: { id: string; pressedAt: Date; sourceId: string }
): ButtonPressRow {
  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(buttonPresses)
      .where(eq(buttonPresses.id, press.id))
      .get();
    if (existing) {
      return existing;
    }
    const row = tx
      .insert(buttonPresses)
      .values({
        id: press.id,
        pressedAt: press.pressedAt,
        receivedAt: clock(),
        sourceId: press.sourceId,
      })
      .returning()
      .get();
    if (!row) {
      throw new Error("button press write lost");
    }
    return row;
  });
}

/** Pending (unsettled) press capture instants for one source, oldest first. */
export function pendingPressesForSource(db: Db, sourceId: string): number[] {
  return db
    .select({ pressedAt: buttonPresses.pressedAt })
    .from(buttonPresses)
    .where(
      and(eq(buttonPresses.sourceId, sourceId), isNull(buttonPresses.readyAt))
    )
    .orderBy(asc(buttonPresses.pressedAt))
    .all()
    .map((row) => row.pressedAt.getTime());
}

/** Current rows for feed press refs. */
export function pressesByIds(db: Db, ids: string[]): ButtonPressRow[] {
  if (ids.length === 0) {
    return [];
  }
  return db
    .select()
    .from(buttonPresses)
    .where(inArray(buttonPresses.id, ids))
    .orderBy(asc(buttonPresses.pressedAt), asc(buttonPresses.id))
    .all();
}

/**
 * Marks pending presses ready once:
 * 1. Mac ordered proof covers `pressedAt` (`vouchedAt >= pressedAt`),
 * 2. Phone audio covers `pressedAt` (`sentThrough >= pressedAt` and `heardThrough >= pressedAt`,
 *    or an admitted/covered fragment or job for this source reaches `captureEnd >= pressedAt`),
 * 3. No open fragment for this source starts at or before `pressedAt`,
 * 4. No unfinished (`queued`/`submitted`) job for this source overlaps `(pressedAt - 120s, pressedAt]`.
 *
 * Logs each newly ready press to `change_log` in the same transaction so `GET /changes` wakes Life.
 */
export function settlePendingPresses(
  db: Db,
  vouchedAt: Date,
  now = clock()
): ButtonPressRow[] {
  const pending = db
    .select()
    .from(buttonPresses)
    .where(isNull(buttonPresses.readyAt))
    .orderBy(asc(buttonPresses.pressedAt), asc(buttonPresses.id))
    .all();
  if (pending.length === 0) {
    return [];
  }
  const vouchedMs = vouchedAt.getTime();
  const nowMs = now.getTime();
  const settled: ButtonPressRow[] = [];

  db.transaction((tx) => {
    for (const press of pending) {
      const pressedMs = press.pressedAt.getTime();
      if (vouchedMs < pressedMs) {
        continue;
      }
      const expired = nowMs - press.receivedAt.getTime() >= PRESS_EXPIRE_MS;
      if (
        !(expired || isPressCoveredAndComplete(tx, press.sourceId, pressedMs))
      ) {
        continue;
      }
      const updated = tx
        .update(buttonPresses)
        .set({ readyAt: now })
        .where(
          and(eq(buttonPresses.id, press.id), isNull(buttonPresses.readyAt))
        )
        .returning()
        .get();
      if (updated) {
        settled.push(updated);
      }
    }
    if (settled.length > 0) {
      logChange(
        tx,
        "press",
        settled.map((row) => row.id)
      );
    }
  });

  return settled;
}

function isPressCoveredAndComplete(
  tx: Db,
  sourceId: string,
  pressedMs: number
): boolean {
  const pressedDate = new Date(pressedMs);
  // Any open fragment starting at or before the press still needs cutting before settlement.
  const openBefore = tx
    .select({ id: speechFragments.id })
    .from(speechFragments)
    .where(
      and(
        eq(speechFragments.sourceId, sourceId),
        isNotNull(speechFragments.objectKey),
        lte(speechFragments.captureStart, pressedDate)
      )
    )
    .limit(1)
    .get();
  if (openBefore) {
    return false;
  }

  // Any queued/submitted job overlapping the lookback window through `pressedAt` is still transcribing.
  const lookbackDate = new Date(pressedMs - PRESS_OVERLAP_LOOKBACK_MS);
  const unfinished = tx
    .select({ id: transcriptionJobs.id })
    .from(transcriptionJobs)
    .where(
      and(
        eq(transcriptionJobs.sourceId, sourceId),
        inArray(transcriptionJobs.state, [...unfinishedJobStates]),
        sql`(${transcriptionJobs.captureStart} is null or ${transcriptionJobs.captureStart} <= ${pressedMs})`,
        sql`(${transcriptionJobs.captureEnd} is null or ${transcriptionJobs.captureEnd} >= ${lookbackDate.getTime()})`
      )
    )
    .limit(1)
    .get();
  if (unfinished) {
    return false;
  }

  // Check whether phone audio coverage has reached `pressedAt`.
  const source = tx
    .select({
      heardThrough: sources.heardThrough,
      sentThrough: sources.sentThrough,
    })
    .from(sources)
    .where(eq(sources.id, sourceId))
    .get();
  if (
    source?.sentThrough &&
    source.heardThrough &&
    source.sentThrough.getTime() >= pressedMs &&
    source.heardThrough.getTime() >= pressedMs
  ) {
    return true;
  }

  // Otherwise, a non-open (admitted/covered) fragment or completed/failed job reaching `pressedAt`
  // proves the page covering the press was already received and settled.
  const coveredFragment = tx
    .select({ id: speechFragments.id })
    .from(speechFragments)
    .where(
      and(
        eq(speechFragments.sourceId, sourceId),
        isNull(speechFragments.objectKey),
        gte(speechFragments.captureEnd, pressedDate)
      )
    )
    .limit(1)
    .get();
  if (coveredFragment) {
    return true;
  }

  const settledJob = tx
    .select({ id: transcriptionJobs.id })
    .from(transcriptionJobs)
    .where(
      and(
        eq(transcriptionJobs.sourceId, sourceId),
        gte(transcriptionJobs.captureEnd, pressedDate)
      )
    )
    .limit(1)
    .get();
  return Boolean(settledJob);
}
