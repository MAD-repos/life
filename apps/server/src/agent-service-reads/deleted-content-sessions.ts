import type { Database } from "bun:sqlite";
import { deletionsNow } from "../memory/corrections/corrections";
import type { Deletions } from "../memory/corrections/deletions";
import { parseThreadEntryRef } from "../memory/refs/refs";
import { hasTable } from "./agent-service-shape";

// Which agent sessions may hold words he deleted (docs/agent-harness.md, "What a deletion reaches in an agent's
// session"). A session's native history (its T3 thread, its provider's own session) keeps whatever its turns were told
// or read, and nothing takes words out of it. So a session that ran while deleted words existed is never resumed, and
// its runtime thread is discarded (`discardDeletedContentThreads`). Derived on every read from his deletion records
// (`corrections.jsonl`) and the store's sessions and turns: nothing stored, so a restart decides the same.
//
// When the deleted words came into being is known only for a Life thread entry (`thread:<id>`, its `asked_at`): a
// session whose turns had all ended before it holds none of it. Anything else (a message, a fact, a quiet line, a cut)
// may have reached any session through its tools, so every session opened before the deletion holds it.

/** One deletion as an agent's session sees it: when he made it, and since when its words could reach a session (ms). */
interface DeletionSpan {
  at: number;
  since: number;
}

/** A session of the store, and how far its turns reach. */
export interface HeldSession {
  agentId: string;
  /** Whether one of its turns is still open (running or not yet ended). */
  isRunning: boolean;
  ref: string;
  runtime: string;
}

interface SessionRow {
  agentId: string;
  lastEnded: string | null;
  /** Its open turns, and those of them under way: a turn claimed but not yet begun was told nothing yet. */
  open: number;
  openBegun: number;
  ref: string;
  runtime: string;
  startedAt: string;
}

const SESSIONS_SQL = `select s.agent_id as agentId, s.ref as ref, s.runtime as runtime, min(s.started_at) as startedAt,
  (select max(t.ended_at) from turn t where t.agent_id = s.agent_id and t.session = s.ref) as lastEnded,
  (select count(*) from turn t where t.agent_id = s.agent_id and t.session = s.ref and t.ended_at is null) as open,
  (select count(*) from turn t where t.agent_id = s.agent_id and t.session = s.ref and t.ended_at is null and t.begun_at is not null) as openBegun
  from session s`;

/** Each of his deletions as spans; a thread entry's words reach no session before it was asked. */
function deletionSpansOf(db: Database, d: Deletions): DeletionSpan[] {
  const asked = new Map<number, number>();
  const ids = [...(d.deletedAt?.keys() ?? [])].flatMap((ref) => {
    const id = parseThreadEntryRef(ref);
    return id === undefined ? [] : [id];
  });
  if (ids.length > 0 && hasTable(db, "thread_entry")) {
    for (const row of db
      .query<{ asked_at: string; id: number }, [string]>(
        "select id, asked_at from thread_entry where id in (select value from json_each(?1))"
      )
      .all(JSON.stringify(ids))) {
      asked.set(row.id, Date.parse(row.asked_at));
    }
  }
  const spans: DeletionSpan[] = [];
  for (const [ref, at] of d.deletedAt ?? []) {
    const id = parseThreadEntryRef(ref);
    spans.push({
      at: Date.parse(at),
      since:
        id === undefined
          ? Number.NEGATIVE_INFINITY
          : (asked.get(id) ?? Number.NEGATIVE_INFINITY),
    });
  }
  for (const at of d.hidden.values()) {
    spans.push({ at: Date.parse(at), since: Number.NEGATIVE_INFINITY });
  }
  return spans;
}

/** Whether `s`, opened at `startedAt` and active until `lastActive` (ms), may hold a deletion of `spans`. Pure. */
const isHeldOf = (
  spans: readonly DeletionSpan[],
  startedAt: number,
  lastActive: number
) => spans.some((d) => d.at >= startedAt && d.since <= lastActive);

const lastActiveOf = (row: SessionRow) =>
  row.openBegun > 0
    ? Number.POSITIVE_INFINITY
    : Math.max(
        Date.parse(row.startedAt),
        row.lastEnded === null ? 0 : Date.parse(row.lastEnded)
      );

/**
 * Whether agent `agentId`'s session `ref` may go on as far as his deletions go: it holds none of the words he deleted
 * (see above). A session the store has no row for is not trusted.
 */
export function isSessionClearOfDeletions(
  db: Database,
  agentId: string,
  ref: string,
  d: Deletions = deletionsNow()
): boolean {
  if ((d.deletedAt?.size ?? 0) === 0 && d.hidden.size === 0) {
    return true;
  }
  const row = db
    .query<SessionRow, [string, string]>(
      `${SESSIONS_SQL} where s.agent_id = ?1 and s.ref = ?2 group by s.agent_id, s.ref`
    )
    .get(agentId, ref);
  if (!row) {
    return false;
  }
  return !isHeldOf(
    deletionSpansOf(db, d),
    Date.parse(row.startedAt),
    lastActiveOf(row)
  );
}

/** Every session of the store that may hold words he deleted, oldest first; a session two agents shared is listed once. */
export function sessionsHoldingDeletedOf(
  db: Database,
  d: Deletions = deletionsNow()
): HeldSession[] {
  if (
    ((d.deletedAt?.size ?? 0) === 0 && d.hidden.size === 0) ||
    !hasTable(db, "session")
  ) {
    return [];
  }
  const spans = deletionSpansOf(db, d);
  const held = new Map<string, HeldSession>();
  for (const row of db
    .query<SessionRow, []>(
      `${SESSIONS_SQL} group by s.agent_id, s.ref order by min(s.started_at)`
    )
    .all()) {
    if (!isHeldOf(spans, Date.parse(row.startedAt), lastActiveOf(row))) {
      continue;
    }
    const key = `${row.runtime}\n${row.ref}`;
    const before = held.get(key);
    held.set(key, {
      agentId: before?.agentId ?? row.agentId,
      isRunning: (before?.isRunning ?? false) || row.open > 0,
      ref: row.ref,
      runtime: row.runtime,
    });
  }
  return [...held.values()];
}
