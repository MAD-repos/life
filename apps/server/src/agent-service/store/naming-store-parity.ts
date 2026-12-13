import type { Database } from "bun:sqlite";
import { isAbsolute, join, resolve } from "node:path";
import type {
  AgentRow,
  AssignmentRow,
} from "../../agent-service-reads/agent-service-read";
import type { MoveRow } from "../../agent-service-reads/move-read";
import type { MigrationRoots } from "../../core/final-migration-contract";
import { sha256Hasher } from "../../core/hash";
import { pathInside } from "../../core/path-inside";
import { RuntimeName } from "../../core/runtimes";

// Path remapping and full 25-table SHA-256 content parity for the isolated N2 store step (v5 -> v6).
// Raw row values and digests stay internal; callers emit only aggregate counts and stable blocker codes.

const ZERO = 0;
const ONE = 1;
const DESK_DIR = "desk";
const AGENT_SERVICE_DIR = "agent-service";
const PATH_SPLIT_RE = /[\\/]+/u;
const TRAILING_SLASH_RE = /\/+$/u;

type PathKind = "already_new" | "invalid" | "remapped" | "unchanged";
interface PathContext {
  readonly finalRoot: string;
  readonly newRoots: readonly string[];
  readonly v5Roots: readonly string[];
}
interface ParitySnapshot {
  readonly expectedClosedSessions: ReadonlyMap<string, number>;
  readonly expectedFixedSessions: ReadonlyMap<string, number>;
  readonly expectedV6TablesDigest: string;
  readonly rawV5Digest: string;
}

const REQUEST_EVENT_RENAMES: ReadonlyMap<string, string> = new Map([
  ["decision.answered", "requestForOwner.answered"],
  ["decision.lapsed", "requestForOwner.lapsed"],
  ["decision.withdrawn", "requestForOwner.withdrawn"],
  ["decision.revision_asked", "requestForOwner.revision_asked"],
  ["decision.sent_back", "requestForOwner.sent_back"],
]);

const remapRequestEventName = (name: string): string =>
  REQUEST_EVENT_RENAMES.get(name) ?? name;

interface CursorParityRow {
  readonly name: string;
  readonly value: string;
}
interface EventParityRow {
  readonly assignmentId: string;
  readonly consumedAt: string | null;
  readonly droppedAt: string | null;
  readonly eventId: string;
  readonly name: string;
  readonly payload: string;
  readonly receivedAt: string;
}
interface MatterWorkParityRow {
  readonly agentId: string;
  readonly lastResult: string | null;
  readonly lastTurnAt: string | null;
  readonly lease: string;
  readonly matterId: string;
  readonly session: string | null;
}
interface SessionParityRow {
  readonly agentId: string;
  readonly contextAtFirstCall: number | null;
  readonly endedAt: string | null;
  readonly link: string;
  readonly ref: string;
  readonly rulesDigest: string | null;
  readonly runtime: string;
  readonly startedAt: string;
  readonly whyEnded: string | null;
}

const UNCHANGED_TABLES = [
  "agent_change",
  "anchor",
  "handed_work",
  "life_work_follow",
  "life_work_handoff",
  "main_question",
  "quiet_line",
  "report_line",
  "role_runtime_seen",
  "runtime_block",
  "runtime_fallback",
  "t3_thread",
  "thread_entry",
  "thread_entry_file",
  "turn",
  "turn_input",
] as const;

const CURSOR_SELECT_SQL = "select name, value from cursor";
const EVENT_SELECT_SQL =
  "select assignment_id as assignmentId, event_id as eventId, name, payload, received_at as receivedAt, consumed_at as consumedAt, dropped_at as droppedAt from event";
const MATTER_WORK_SELECT_SQL =
  "select matter_id as matterId, agent_id as agentId, session, lease, last_result as lastResult, last_turn_at as lastTurnAt from matter_work";
const SESSION_SELECT_SQL =
  "select agent_id as agentId, runtime, ref, link, started_at as startedAt, ended_at as endedAt, why_ended as whyEnded, context_at_first_call as contextAtFirstCall, rules_digest as rulesDigest from session";

const pathContextOf = (
  source: MigrationRoots,
  staging?: MigrationRoots
): PathContext => {
  const bases = staging
    ? [source.finalState, staging.finalState, source.state]
    : [source.finalState, source.state];
  return {
    finalRoot: resolve(join((staging ?? source).finalState, AGENT_SERVICE_DIR)),
    newRoots: [
      ...new Set(bases.map((b: string) => resolve(join(b, AGENT_SERVICE_DIR)))),
    ],
    v5Roots: [...new Set(bases.map((b: string) => resolve(join(b, DESK_DIR))))],
  };
};

const remapDeskPath = (
  raw: string,
  ctx: PathContext
): { readonly kind: PathKind; readonly value: string } => {
  const isBad =
    raw.includes("\0") ||
    (raw.split(PATH_SPLIT_RE).includes("..") &&
      ctx.v5Roots.some((r: string): boolean => {
        const p = resolve(r).replace(TRAILING_SLASH_RE, "");
        return raw === p || raw.startsWith(`${p}/`) || raw.startsWith(`${p}\\`);
      }));
  if (isBad) {
    return { kind: "invalid", value: raw };
  }
  if (raw.length === ZERO || !isAbsolute(raw)) {
    return { kind: "unchanged", value: raw };
  }
  if (ctx.newRoots.some((r: string): boolean => pathInside(r, raw) !== null)) {
    return { kind: "already_new", value: raw };
  }
  const rel = ctx.v5Roots
    .map((r: string): string | null => pathInside(r, raw))
    .find((v: string | null): v is string => v !== null);
  return rel === undefined
    ? { kind: "unchanged", value: raw }
    : {
        kind: "remapped",
        value: rel.length === ZERO ? ctx.finalRoot : join(ctx.finalRoot, rel),
      };
};

const encodeCell = (value: unknown): string => {
  if (value === null || value === undefined) {
    return "N";
  }
  if (value instanceof Uint8Array) {
    return `U:${Buffer.from(value).toString("base64")}`;
  }
  switch (typeof value) {
    case "string":
      return `S:${JSON.stringify(value)}`;
    case "number":
      return `D:${Object.is(value, -ZERO) ? "0" : String(value)}`;
    case "bigint":
      return `I:${value.toString()}`;
    case "boolean":
      return value === true ? "B:1" : "B:0";
    default:
      return `O:${JSON.stringify(value)}`;
  }
};

const encodeRow = (cells: readonly unknown[]): string =>
  JSON.stringify(cells.map(encodeCell));

const hashParts = (parts: readonly string[]): string => {
  const hasher = sha256Hasher();
  for (const part of parts) {
    hasher.update(part);
    hasher.update("\n");
  }
  return hasher.digest("hex");
};

const hashTableRows = (
  label: string,
  rows: readonly (readonly unknown[])[]
): string => {
  const encoded = rows.map(encodeRow).sort();
  return hashParts([label, String(encoded.length), ...encoded]);
};

const hashUnchangedTables = (
  db: Database,
  columnsByTable: ReadonlyMap<string, string>
): string =>
  hashParts(
    UNCHANGED_TABLES.map((tbl: string): string => {
      const colList = columnsByTable.get(tbl) ?? "*";
      const rows = db
        .query<unknown[], []>(`select ${colList} from ${tbl}`)
        .values();
      return hashTableRows(tbl, rows);
    })
  );

const hashRenamedTables = (db: Database, isV6: boolean): string => {
  const ownerSql = isV6
    ? "select request_id, assignment_id from request_owner"
    : "select decision_id, assignment_id from decision_owner";
  const stopSql = isV6
    ? "select request_id, assignment_id, turn_id, approve_option, asked_at from spending_stop_request"
    : "select decision_id, assignment_id, turn_id, approve_option, asked_at from spending_stop_decision";
  return hashParts([
    hashTableRows("request_owner", db.query<unknown[], []>(ownerSql).values()),
    hashTableRows(
      "spending_stop_request",
      db.query<unknown[], []>(stopSql).values()
    ),
  ]);
};

const isActiveClaude = (row: AgentRow): boolean =>
  row.runtime === RuntimeName.enum.claude &&
  (row.status === "active" || row.status === "stopped");

const agentCellsOf = (row: AgentRow, ctx?: PathContext): unknown[] => {
  const isClear = ctx !== undefined && isActiveClaude(row);
  return [
    row.id,
    row.brief,
    row.runtime,
    ctx ? remapDeskPath(row.folder, ctx).value : row.folder,
    row.model,
    row.effort,
    isClear ? undefined : row.session,
    isClear ? undefined : row.link,
    row.status,
    row.name,
    row.role,
    row.created_at,
    row.ended_at,
    row.outcome,
    row.stopped_at,
  ];
};

type SnapshotAssignment = Omit<AssignmentRow, "opened_by"> &
  Record<"opened_by", AssignmentRow["opened_by"] | "desk">;
type SnapshotMove = Omit<MoveRow, "failed"> & {
  failed: MoveRow["failed"] | "desk_full";
};

const assignmentCellsOf = (
  row: SnapshotAssignment,
  ctx?: PathContext
): unknown[] => [
  row.id,
  row.agent_id,
  row.opened_at,
  ctx && row.opened_by === "desk" ? "agent_service" : row.opened_by,
  row.said,
  row.wait_events,
  row.wait_until,
  row.wait_reason,
  row.wait_is_default,
  ctx ? remapDeskPath(row.notes_path, ctx).value : row.notes_path,
  row.closed_at,
  row.outcome,
  row.why_not_started,
  row.matter_id,
];

const moveCellsOf = (row: SnapshotMove, isTransform: boolean): unknown[] => [
  row.ask,
  row.agent_id,
  row.assignment_id,
  row.to_agent,
  row.to_runtime,
  row.from_runtime,
  row.from_model,
  row.from_effort,
  row.from_session,
  row.from_link,
  row.asked_at,
  row.moved_at,
  row.failed_at,
  isTransform && row.failed === "desk_full" ? "agent_service_full" : row.failed,
];

const matterWorkCellsOf = (
  row: MatterWorkParityRow,
  claudeAgents?: ReadonlySet<string>,
  claudeRefs?: ReadonlySet<string>
): unknown[] => {
  const isClear =
    claudeAgents !== undefined &&
    claudeRefs !== undefined &&
    row.session !== null &&
    (claudeAgents.has(row.agentId) || claudeRefs.has(row.session));
  return [
    row.matterId,
    row.agentId,
    isClear ? undefined : row.session,
    row.lease,
    row.lastResult,
    row.lastTurnAt,
  ];
};

const sessionKeyHashOf = (row: SessionParityRow): string =>
  hashParts([
    encodeRow([
      row.agentId,
      row.runtime,
      row.ref,
      row.link,
      row.startedAt,
      row.contextAtFirstCall,
      row.rulesDigest,
    ]),
  ]);

const sessionFullHashOf = (
  row: SessionParityRow,
  whyEnded: string | null = row.whyEnded
): string =>
  hashParts([
    encodeRow([
      row.agentId,
      row.runtime,
      row.ref,
      row.link,
      row.startedAt,
      row.endedAt,
      whyEnded,
      row.contextAtFirstCall,
      row.rulesDigest,
    ]),
  ]);

const bumpCount = (map: Map<string, number>, key: string): void => {
  map.set(key, (map.get(key) ?? ZERO) + ONE);
};

const hasConsumedCount = (map: Map<string, number>, key: string): boolean => {
  const prev = map.get(key) ?? ZERO;
  if (prev <= ZERO) {
    return false;
  }
  if (prev === ONE) {
    map.delete(key);
  } else {
    map.set(key, prev - ONE);
  }
  return true;
};

const cursorCellsOf = (
  row: CursorParityRow,
  isTransform: boolean
): unknown[] => [
  isTransform ? remapRequestEventName(row.name) : row.name,
  row.value,
];

const eventCellsOf = (row: EventParityRow, isTransform: boolean): unknown[] => [
  row.assignmentId,
  row.eventId,
  isTransform ? remapRequestEventName(row.name) : row.name,
  row.payload,
  row.receivedAt,
  row.consumedAt,
  row.droppedAt,
];

const hashMutableTables = (
  db: Database,
  ctx?: PathContext,
  claudeAgents?: ReadonlySet<string>,
  claudeRefs?: ReadonlySet<string>
): string => {
  const isTransform = ctx !== undefined;
  const agents = db.query<AgentRow, []>("select * from agent").all();
  const asgs = db
    .query<SnapshotAssignment, []>("select * from assignment")
    .all();
  const moves = db.query<SnapshotMove, []>("select * from move").all();
  const work = db.query<MatterWorkParityRow, []>(MATTER_WORK_SELECT_SQL).all();
  const events = db.query<EventParityRow, []>(EVENT_SELECT_SQL).all();
  const cursors = db.query<CursorParityRow, []>(CURSOR_SELECT_SQL).all();
  return hashParts([
    hashTableRows(
      "agent",
      agents.map((r) => agentCellsOf(r, ctx))
    ),
    hashTableRows(
      "assignment",
      asgs.map((r) => assignmentCellsOf(r, ctx))
    ),
    hashTableRows(
      "move",
      moves.map((r) => moveCellsOf(r, isTransform))
    ),
    hashTableRows(
      "matter_work",
      work.map((r) => matterWorkCellsOf(r, claudeAgents, claudeRefs))
    ),
    hashTableRows(
      "event",
      events.map((r) => eventCellsOf(r, isTransform))
    ),
    hashTableRows(
      "cursor",
      cursors.map((r) => cursorCellsOf(r, isTransform))
    ),
  ]);
};

const computeV5RawDigest = (
  db: Database,
  columnsByTable: ReadonlyMap<string, string>
): string => {
  const sessions = db.query<SessionParityRow, []>(SESSION_SELECT_SQL).all();
  return hashParts([
    hashUnchangedTables(db, columnsByTable),
    hashRenamedTables(db, false),
    hashMutableTables(db),
    hashTableRows(
      "session",
      sessions.map((r) => [
        r.agentId,
        r.runtime,
        r.ref,
        r.link,
        r.startedAt,
        r.endedAt,
        r.whyEnded,
        r.contextAtFirstCall,
        r.rulesDigest,
      ])
    ),
  ]);
};

const buildExpectedSessions = (
  sessions: readonly SessionParityRow[]
): {
  readonly closed: ReadonlyMap<string, number>;
  readonly fixed: ReadonlyMap<string, number>;
} => {
  const fixed = new Map<string, number>();
  const closed = new Map<string, number>();
  for (const r of sessions) {
    if (r.runtime === RuntimeName.enum.claude && r.endedAt === null) {
      bumpCount(closed, sessionKeyHashOf(r));
    } else {
      const isParked =
        r.runtime === RuntimeName.enum.claude &&
        (r.whyEnded === "runtime" || r.whyEnded === "fallback");
      bumpCount(
        fixed,
        sessionFullHashOf(r, isParked ? "migration" : r.whyEnded)
      );
    }
  }
  return { closed, fixed };
};

const readV5ParitySnapshot = (
  db: Database,
  ctx: PathContext,
  columnsByTable: ReadonlyMap<string, string>
): ParitySnapshot => {
  const agents = db.query<AgentRow, []>("select * from agent").all();
  const sessions = db.query<SessionParityRow, []>(SESSION_SELECT_SQL).all();
  const claudeAgents = new Set(agents.filter(isActiveClaude).map((r) => r.id));
  const claudeRefs = new Set(
    sessions
      .filter((r) => r.runtime === RuntimeName.enum.claude)
      .map((r) => r.ref)
  );
  const expSessions = buildExpectedSessions(sessions);
  const expectedV6TablesDigest = hashParts([
    hashUnchangedTables(db, columnsByTable),
    hashRenamedTables(db, false),
    hashMutableTables(db, ctx, claudeAgents, claudeRefs),
  ]);
  return {
    expectedClosedSessions: expSessions.closed,
    expectedFixedSessions: expSessions.fixed,
    expectedV6TablesDigest,
    rawV5Digest: computeV5RawDigest(db, columnsByTable),
  };
};

const isStagedV5ParityMatch = (
  db: Database,
  source: ParitySnapshot,
  columnsByTable: ReadonlyMap<string, string>
): boolean => computeV5RawDigest(db, columnsByTable) === source.rawV5Digest;

const hasMatchingV6Sessions = (
  db: Database,
  source: ParitySnapshot
): boolean => {
  const fixed = new Map(source.expectedFixedSessions);
  const closed = new Map(source.expectedClosedSessions);
  for (const r of db.query<SessionParityRow, []>(SESSION_SELECT_SQL).all()) {
    const isFixed = hasConsumedCount(fixed, sessionFullHashOf(r));
    const isClosed =
      !isFixed &&
      r.runtime === RuntimeName.enum.claude &&
      typeof r.endedAt === "string" &&
      r.endedAt.length > ZERO &&
      r.whyEnded === "migration" &&
      hasConsumedCount(closed, sessionKeyHashOf(r));
    if (!(isFixed || isClosed)) {
      return false;
    }
  }
  return fixed.size === ZERO && closed.size === ZERO;
};

const isStagedV6ParityMatch = (
  db: Database,
  source: ParitySnapshot,
  columnsByTable: ReadonlyMap<string, string>
): boolean => {
  const actualTables = hashParts([
    hashUnchangedTables(db, columnsByTable),
    hashRenamedTables(db, true),
    hashMutableTables(db),
  ]);
  return (
    actualTables === source.expectedV6TablesDigest &&
    hasMatchingV6Sessions(db, source)
  );
};

export type { ParitySnapshot, PathContext, PathKind };
export {
  AGENT_SERVICE_DIR,
  DESK_DIR,
  isStagedV5ParityMatch,
  isStagedV6ParityMatch,
  ONE,
  pathContextOf,
  REQUEST_EVENT_RENAMES,
  readV5ParitySnapshot,
  remapDeskPath,
  ZERO,
};
