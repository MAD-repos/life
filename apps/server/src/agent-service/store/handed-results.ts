import type { Database } from "bun:sqlite";
import {
  agentOf,
  assignmentOf,
  readCursor,
} from "../../agent-service-reads/agent-service-read";
import type {
  HandedRecord,
  HandedRow,
} from "../../agent-service-reads/handed-work-reads";
import {
  awaitedResultsName,
  handedRecordName,
  owedWorkOf,
  readAwaitedResults,
  reportingWorkOf,
} from "../../agent-service-reads/handed-work-reads";
import { currentSubjectOf } from "../../agent-service-reads/requested-work";
import { clock } from "../../core/clock";
import { WORK_REPORTED } from "../../events/events";
import { queue, runWrite, saveCursor } from "./agent-service-writes";
import { oweThreadPush } from "./thread-push-queue";
import { insertLateReplyEntry } from "./thread-writes";

// The result owed on work handed on from his thread: delivered once, to the conversation it came from or to the one
// assignment responsible for the whole. Each write runs in its caller's transaction.

const saveRecord = (
  db: Database,
  entry: number,
  assignment: string,
  record: HandedRecord
): void =>
  void saveCursor(
    db,
    handedRecordName(entry, assignment),
    JSON.stringify(record)
  );

/** Whether assignment `id` can still take a result: open, its agent active. */
const isTaking = (db: Database, id: string): boolean => {
  const s = assignmentOf(db, id);
  return s?.closed_at === null && agentOf(db, s.agent_id)?.status === "active";
};

const owedNow = (db: Database, assignment: string): HandedRow[] =>
  owedWorkOf(db, assignment, currentSubjectOf(db, assignment)?.handed);

/** Where a result still owed by `assignment` already goes: a correction handed to it keeps that destination. */
export const reportsToNow = (
  db: Database,
  assignment: string
): string | undefined =>
  owedNow(db, assignment).find((r) => r.record.reportsTo !== undefined)?.record
    .reportsTo;

/** Opens the record of his ask `ask` of entry `entry` handed to `assignment`, once. */
export const openHandedRecord = (
  db: Database,
  entry: number,
  assignment: string,
  record: Pick<HandedRecord, "ask" | "reportsTo">
): void => {
  if (readCursor(db, handedRecordName(entry, assignment)) === null) {
    saveRecord(db, entry, assignment, record);
  }
};

export type DeliveredTo =
  | { assignment: string; entry: number }
  | { entry: number; reply: number };

/**
 * Delivers `result` for every handed ask `assignment` still owes, once: to the assignment it reports to while that one
 * can take it, else as one reply following the first of those asks, with a notification owed. `isCardStanding`, a card
 * of its own already tells him, so nothing is added to his thread. Undefined when nothing was owed or written.
 */
export function deliverHandedWork(
  db: Database,
  assignment: string,
  result: { isFailure: boolean; refs: readonly string[]; text: string },
  isCardStanding = false
): DeliveredTo | undefined {
  const owed = owedNow(db, assignment);
  const at = clock().toISOString();
  const reporting = owed.find(
    ({ record }) => record.reportsTo && isTaking(db, record.reportsTo)
  );
  const [first] = owed;
  if (!first) {
    return;
  }
  const close = (): void => {
    for (const { entry, record } of owed) {
      saveRecord(db, entry, assignment, {
        ...record,
        deliveredAt: at,
        ...(entry === reporting?.entry && {
          result: {
            at,
            isFailure: result.isFailure,
            readAt: null,
            text: result.text,
          },
        }),
      });
    }
  };
  if (reporting?.record.reportsTo) {
    const { entry } = reporting;
    const to = reporting.record.reportsTo;
    close();
    queue(db, WORK_REPORTED, [
      {
        assignment: to,
        eventId: `result:${entry}:${assignment}`,
        payload: { at, entry, from: assignment },
      },
    ]);
    return { assignment: to, entry };
  }
  if (isCardStanding) {
    return undefined;
  }
  const reply = insertLateReplyEntry(db, {
    answer: result.text,
    assignmentId: assignment,
    at,
    follows: first.entry,
    refs: result.refs,
  });
  if (reply === null) {
    return undefined;
  }
  close();
  oweThreadPush(
    db,
    result.isFailure ? "thread.failed" : "thread.answered",
    reply,
    clock()
  );
  return { entry: first.entry, reply };
}

/** The result of `from` as assignment `to` reads it, marked read; undefined when none came. */
export function takeHandedResult(
  db: Database,
  to: string,
  from: string
): { entry: number; isFailure: boolean; text: string } | undefined {
  const row = reportingWorkOf(db, from, to);
  const result = row?.record.result;
  if (!(row && result)) {
    return undefined;
  }
  if (result.readAt === null) {
    saveRecord(db, row.entry, from, {
      ...row.record,
      result: { ...result, readAt: clock().toISOString() },
    });
  }
  return {
    entry: row.entry,
    isFailure: result.isFailure,
    text: result.text,
  };
}

/** Replaces the results assignment `id` waits for with those of `from`, each already known to report to it; those of them that came and are unread. */
export function awaitResults(
  db: Database,
  id: string,
  from: readonly string[]
): string[] {
  const rows = from.flatMap((f) => {
    const row = reportingWorkOf(db, f, id);
    return row ? [{ ...row, from: f }] : [];
  });
  saveCursor(
    db,
    awaitedResultsName(id),
    rows.length === 0
      ? null
      : JSON.stringify({
          at: clock().toISOString(),
          results: rows.map(({ entry, from: f }) => ({ entry, from: f })),
          subject: currentSubjectOf(db, id)?.ref,
        })
  );
  return rows.flatMap((r) =>
    r.record.result?.readAt === null ? [r.from] : []
  );
}

/** Moves his ask of entry `entry` from `from`, which closed without reading it, to `to`: the result is owed there now. */
export function moveHandedWork(
  db: Database,
  entry: number,
  from: string,
  to: string
): void {
  const raw = readCursor(db, handedRecordName(entry, from));
  if (raw === null || from === to) {
    return;
  }
  const record = JSON.parse(raw) as HandedRecord;
  runWrite(
    db,
    "update or ignore handed_work set assignment_id = ? where entry_id = ? and assignment_id = ?",
    [to, entry, from]
  );
  saveCursor(db, handedRecordName(entry, from), null);
  openHandedRecord(db, entry, to, record);
  const waiter = record.reportsTo;
  const awaited =
    waiter === undefined ? undefined : readAwaitedResults(db, waiter);
  if (waiter !== undefined && awaited !== undefined) {
    saveCursor(
      db,
      awaitedResultsName(waiter),
      JSON.stringify({
        ...awaited,
        results: awaited.results.map((r) =>
          r.from === from ? { entry: r.entry, from: to } : r
        ),
      })
    );
  }
}
