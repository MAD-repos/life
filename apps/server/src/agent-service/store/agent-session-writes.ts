import type { Database } from "bun:sqlite";
import {
  currentAssignmentOf,
  standingAgents,
} from "../../agent-service-reads/agent-service-read";
import { lastWorkerOfMatter } from "../../agent-service-reads/matter-wake-reads";
import type { ParkedSession } from "../../agent-service-reads/move-read";
import type { AgentRole } from "../../core/agent-role";
import { clock } from "../../core/clock";
import { newId } from "../../core/hash";
import { selectWorkerOf } from "../../memory/matters/held-matters";
import type { OpenedBy } from "../../records/registered-agent";
import {
  forgetShownSteps,
  markAssignmentDueNow,
  runWrite,
  writing,
} from "./agent-service-writes";

// Store write transitions for `agent`, `assignment` creation/repoint, `anchor`, `session` switches,
// `agent_change`, `native_session`, `runtime_block`, `runtime_fallback`, `role_runtime_seen`, and `quiet_line` clear.
// Move rows and move/resume rollbacks live in `move-writes.ts`.
// Store functions never open their own `db.transaction(...)`; callers own transaction boundaries.

/** Inserts a new active agent row. */
export const addAgent = (
  db: Database,
  a: {
    brief: string;
    createdAt: string;
    effort: string | null;
    folder: string;
    id: string;
    model: string | null;
    name: string | null;
    role: AgentRole | null;
    runtime: string;
  }
) =>
  runWrite(
    db,
    "insert into agent (id, brief, runtime, folder, model, effort, name, role, status, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)",
    [
      a.id,
      a.brief,
      a.runtime,
      a.folder,
      a.model,
      a.effort,
      a.name,
      a.role,
      a.createdAt,
    ]
  );

/** Inserts an open assignment row and, when anchored on an intention, its `anchor` row. */
export function addAssignment(
  db: Database,
  s: {
    agentId: string;
    id: string;
    intention?: string;
    matter: string | null;
    openedAt: string;
    openedBy: OpenedBy;
    said?: string | null;
    waitReason: string;
  }
) {
  runWrite(
    db,
    "insert into assignment (id, agent_id, opened_at, opened_by, said, wait_until, wait_reason, matter_id) values (?1, ?2, ?3, ?4, ?5, ?3, ?7, ?6)",
    [
      s.id,
      s.agentId,
      s.openedAt,
      s.openedBy,
      s.said ?? null,
      s.matter,
      s.waitReason,
    ]
  );
  if (!s.matter && s.intention) {
    runWrite(
      db,
      "insert into anchor (assignment_id, step, added_at) values (?, ?, ?)",
      [s.id, s.intention, s.openedAt]
    );
  }
}

/** Re-points `assignmentId` to `matterId` and drops any old `anchor` rows. */
export function repointAssignmentToMatter(
  db: Database,
  assignmentId: string,
  matterId: string
) {
  runWrite(db, "update assignment set matter_id = ? where id = ?", [
    matterId,
    assignmentId,
  ]);
  runWrite(db, "delete from anchor where assignment_id = ?", [assignmentId]);
}

/** Updates `agent`'s runtime, model, effort, session, and link. */
export function setAgentRuntime(
  db: Database,
  id: string,
  runtime: string,
  target?: {
    effort?: string | null;
    link?: string | null;
    model?: string | null;
    ref?: string | null;
  } | null
) {
  const sessionRef = target?.ref ?? null;
  runWrite(
    db,
    "update agent set runtime = ?, model = ?, effort = ?, session = ?, link = ? where id = ?",
    [
      runtime,
      target?.model ?? null,
      target?.effort ?? null,
      sessionRef,
      target?.link ?? null,
      id,
    ]
  );
}

/** Ends agent `agentId`'s session `ref` as `full`: it no longer fits its model's window, so the next turn starts another. */
export const endFullSession = (
  db: Database,
  agentId: string,
  ref: string,
  at: string
): void => {
  runWrite(
    db,
    "update session set ended_at = ?, why_ended = 'full' where agent_id = ? and ref = ? and ended_at is null",
    [at, agentId, ref]
  );
};

/**
 * Canonical agent session switch: updates `agent`, parks the current open
 * `session` row (`parkedAs`), optionally reopens a verified `reusable` parked session, forgets shown steps on all
 * assignments of `agentId`, and clears any `runtime_fallback` row.
 */
export function switchAgentSession(
  db: Database,
  s: {
    agentId: string;
    at: string;
    effort?: string | null;
    model?: string | null;
    parkedAs: "fallback" | "runtime";
    reusable: ParkedSession | null;
    runtime: string;
  }
) {
  setAgentRuntime(
    db,
    s.agentId,
    s.runtime,
    s.reusable ?? { effort: s.effort ?? null, model: s.model ?? null }
  );
  runWrite(
    db,
    "update session set ended_at = ?, why_ended = ? where agent_id = ? and ended_at is null",
    [s.at, s.parkedAs, s.agentId]
  );
  if (s.reusable) {
    runWrite(
      db,
      "update session set ended_at = null, why_ended = null where agent_id = ? and ref = ? and runtime = ? and why_ended in ('runtime', 'fallback')",
      [s.agentId, s.reusable.ref, s.runtime]
    );
  }
  for (const row of db
    .query<{ id: string }, [string]>(
      "select id from assignment where agent_id = ?"
    )
    .all(s.agentId)) {
    forgetShownSteps(db, row.id);
  }
  runWrite(db, "delete from runtime_fallback where agent_id = ?", [s.agentId]);
}

/** Records a fallback to `toRuntime` on an agent with no session yet (`agent`, `matter_work`, `runtime_fallback`). */
export function recordRuntimeFallback(
  db: Database,
  a: {
    effort: string | null;
    id: string;
    model: string | null;
    runtime: string;
  },
  toRuntime: string,
  at: string
) {
  setAgentRuntime(db, a.id, toRuntime);
  runWrite(
    db,
    "insert or replace into runtime_fallback (agent_id, from_runtime, from_model, from_effort, at) values (?, ?, ?, ?, ?)",
    [a.id, a.runtime, a.model, a.effort, at]
  );
}

/** Removes any pending fallback record for `agentId`. */
export const clearRuntimeFallback = (db: Database, agentId: string) =>
  runWrite(db, "delete from runtime_fallback where agent_id = ?", [agentId]);

/** Updates editable profile columns on `agent`: `name`, `model`/`effort`, or `brief`. */
export function updateAgentProfile(
  db: Database,
  id: string,
  patch:
    | { brief: string }
    | { effort: string | null; model: string | null }
    | { name: string | null }
) {
  if ("name" in patch) {
    runWrite(db, "update agent set name = ? where id = ?", [patch.name, id]);
  } else if ("brief" in patch) {
    runWrite(db, "update agent set brief = ? where id = ?", [patch.brief, id]);
  } else {
    runWrite(db, "update agent set model = ?, effort = ? where id = ?", [
      patch.model,
      patch.effort,
      id,
    ]);
  }
}

/** Deletes assignment `assignmentId`'s `quiet_line`. */
export const clearQuietLine = (db: Database, assignmentId: string) =>
  runWrite(db, "delete from quiet_line where assignment_id = ?", [
    assignmentId,
  ]);

/** Activates agent `agentId` and marks its current assignment due now via `writeWait`. */
export function resumeAgent(db: Database, agentId: string, reason: string) {
  runWrite(
    db,
    "update agent set status = 'active', stopped_at = null where id = ?",
    [agentId]
  );
  const current = currentAssignmentOf(db, agentId, true);
  if (current) {
    markAssignmentDueNow(db, current.id, reason);
  }
  return current;
}

/** Stops active agent `agentId`; 0 (nothing changed) when it is not active. */
export function stopAgent(db: Database, agentId: string, at: string) {
  const { changes } = runWrite(
    db,
    "update agent set status = 'stopped', stopped_at = ? where id = ? and status = 'active'",
    [at, agentId]
  );
  return changes;
}

/** Records an applied or refused owner ask in `agent_change`. */
export const recordAgentChange = (
  db: Database,
  c: {
    agentId: string | null;
    appliedAt: string;
    ask: string;
    error?: string | null;
  }
) =>
  runWrite(
    db,
    "insert into agent_change (ask, agent_id, error, applied_at) values (?, ?, ?, ?)",
    [c.ask, c.agentId, c.error ?? null, c.appliedAt]
  );

/** Records the last seen runtime setting for standing `role`. */
export const upsertRoleRuntimeSeen = (
  db: Database,
  role: AgentRole,
  runtime: string,
  at: string
) =>
  runWrite(
    db,
    "insert or replace into role_runtime_seen (role, runtime, seen_at) values (?, ?, ?)",
    [role, runtime, at]
  );

/**
 * Records each of `nativeIds`, a runtime's own ids of session `session` (`native_session`), seen at `at`. A native id
 * already held by another session keeps its first one, which its acts were found under: returns those it refused.
 */
export const recordNativeSessions = (
  db: Database,
  session: string,
  nativeIds: readonly string[],
  at: string
): { nativeId: string; session: string }[] =>
  writing(db, () =>
    nativeIds.flatMap((nativeId) => {
      db.run(
        "insert into native_session (native_id, session, seen_at) values (?, ?, ?) on conflict (native_id) do nothing",
        [nativeId, session, at]
      );
      const held = db
        .query<{ session: string }, [string]>(
          "select session from native_session where native_id = ?"
        )
        .get(nativeId);
      return held && held.session !== session
        ? [{ nativeId, session: held.session }]
        : [];
    })
  );

/**
 * Sets agent `agentId`'s open turn (one at most) on session `session` before its runtime is handed the prompt, so a
 * reply lost on the way still leaves the turn naming the thread its acts ran in. False when no turn is open.
 */
export const holdTurnSession = (
  db: Database,
  agentId: string,
  session: string
): boolean =>
  runWrite(
    db,
    "update turn set session = ? where agent_id = ? and ended_at is null",
    [session, agentId]
  ).changes > 0;

/** Records the latest block probe for `runtime`. */
export const upsertRuntimeBlock = (
  db: Database,
  runtime: string,
  why: string | null,
  at: string
) =>
  runWrite(
    db,
    "insert into runtime_block (runtime, why, checked_at) values (?, ?, ?) on conflict (runtime) do update set why = excluded.why, checked_at = excluded.checked_at",
    [runtime, why, at]
  );

/** Claims a standing worker profile for `matterId` and creates its disposable `assignment` without opening a nested transaction. */
export const claimStandingWorkerForMatter = (
  db: Database,
  matterId: string,
  opts: { openedBy: OpenedBy; said?: string }
): { agentId: string; assignmentId: string } | undefined => {
  const worker = selectWorkerOf(standingAgents(db))({
    lastWorker: lastWorkerOfMatter(db, matterId),
  });
  if (worker === undefined) {
    return undefined;
  }
  const id = newId("asg");
  addAssignment(db, {
    agentId: worker.id,
    id,
    matter: matterId,
    openedAt: clock().toISOString(),
    openedBy: opts.openedBy,
    said: opts.said,
    waitReason: "first turn",
  });
  return { agentId: worker.id, assignmentId: id };
};
