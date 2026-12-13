import { Database } from "bun:sqlite";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import {
  columnsOf,
  hasTable,
  isBeforeAgentServiceAnchors,
  isBeforeAskTold,
  storeVersionOf,
} from "../../agent-service-reads/agent-service-shape";
import { clock } from "../../core/clock";
import type {
  MigrationBlocker,
  MigrationReport,
  MigrationRoots,
} from "../../core/final-migration-contract";
import { pathInside } from "../../core/path-inside";
import { inspectMigrationDirectory } from "./migration-directory";
import { PREPARED_STORE_VERSION, V5_SCHEMA } from "./migration-source-schema";
import type {
  ParitySnapshot,
  PathContext,
  PathKind,
} from "./naming-store-parity";
import {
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
} from "./naming-store-parity";
import type { StoreStep } from "./store-step";
import { applyStoreStep, NAMING_STORE_VERSION, V6_DDL_SQL } from "./store-step";

// Isolated N2 versioned store step (v5 -> v6) for staged naming migration.
// Guards symlinks, hardlinks (nlink !== 1), inode aliasing, and SQLite sidecars (-journal/-wal/-shm)
// before opening SQLite; never mutates source roots, reads ambient paths, activates in live readers,
// or runs pre-v5 store steps (coordinator owns pre-v5 conversion and proof).

const STEP_ID = "N2";
const V6_VERSION: number = NAMING_STORE_VERSION;
const V5_VERSION: number = PREPARED_STORE_VERSION;
const SQLITE_BUSY_MS = 5000;
const SIDECAR_SUFFIXES = ["-journal", "-wal", "-shm"] as const;
const SPACES_RE = /\s+/gu;
const EMPTY_COUNTS: Readonly<Record<string, number>> = { "N2.stores": ZERO };

type FlagCheck = readonly [isHit: boolean, code: string];
type EntryKind = "dir" | "error" | "file" | "missing" | "other" | "symlink";
interface PathRow {
  readonly id: string;
  readonly path: string;
}
interface Summary {
  readonly columns: ReadonlyMap<string, string>;
  readonly indexes: ReadonlyMap<string, string>;
}
interface StatEntry {
  readonly dev?: number;
  readonly ino?: number;
  readonly kind: EntryKind;
  readonly nlink?: number;
}
interface FileIdentity {
  readonly dev: number;
  readonly ino: number;
}
interface StoreScan {
  readonly blockers: MigrationBlocker[];
  readonly hasV5Path: boolean;
  readonly isTarget: boolean;
  readonly targetId?: FileIdentity;
  readonly targetPath: string;
  readonly v5Id?: FileIdentity;
  readonly v5Path: string;
}

const CLAUDE_RESET_SQL =
  "update session set why_ended = 'migration' where runtime = 'claude' and why_ended in ('runtime', 'fallback'); update agent set session = null, link = null where runtime = 'claude' and status in ('active', 'stopped') and (session is not null or link is not null); update matter_work set session = null where session is not null and (agent_id in (select id from agent where runtime = 'claude' and status in ('active', 'stopped')) or session in (select ref from session where runtime = 'claude'));";

const ORPHAN_BASE = `(select count(*) from assignment s where not exists (select 1 from agent a where a.id = s.agent_id)) + (select count(*) from matter_work w where not exists (select 1 from agent a where a.id = w.agent_id)) + (select count(*) from turn t where not exists (select 1 from agent a where a.id = t.agent_id) or not exists (select 1 from assignment s where s.id = t.assignment_id)) + (select count(*) from session s where not exists (select 1 from agent a where a.id = s.agent_id)) + (select count(*) from turn_input i where not exists (select 1 from turn t where t.id = i.turn_id))
+ (select count(*) from event e where not exists (select 1 from assignment s where s.id = e.assignment_id)) + (select count(*) from anchor n where not exists (select 1 from assignment s where s.id = n.assignment_id)) + (select count(*) from main_question q where not exists (select 1 from assignment s where s.id = q.assignment_id)) + (select count(*) from quiet_line q where not exists (select 1 from assignment s where s.id = q.assignment_id)) + (select count(*) from t3_thread t where not exists (select 1 from assignment s where s.id = t.assignment_id))
+ (select count(*) from handed_work h where not exists (select 1 from assignment s where s.id = h.assignment_id) or not exists (select 1 from thread_entry e where e.id = h.entry_id)) + (select count(*) from thread_entry_file f where not exists (select 1 from thread_entry e where e.id = f.entry_id)) + (select count(*) from move m where not exists (select 1 from agent a where a.id = m.agent_id) or (m.assignment_id is not null and not exists (select 1 from assignment s where s.id = m.assignment_id)))`;
const V5_REQUEST_EVENTS_SQL = [...REQUEST_EVENT_RENAMES.keys()]
  .map((name: string) => `'${name}'`)
  .join(", ");
const V6_REQUEST_EVENTS_SQL = [...REQUEST_EVENT_RENAMES.values()]
  .map((name: string) => `'${name}'`)
  .join(", ");
const RESERVED_AGENT_IDS_SQL = "('agent_service', 'desk', 'owner', 'life')";
const RESERVED_AGENT_COLLISION_EXPR = `((select count(*) from agent where lower(trim(id)) in ${RESERVED_AGENT_IDS_SQL}) + (select count(*) from agent_change where agent_id is not null and lower(trim(agent_id)) in ${RESERVED_AGENT_IDS_SQL}) + (select count(*) from move where to_agent is not null and lower(trim(to_agent)) in ${RESERVED_AGENT_IDS_SQL}) + (select count(*) from runtime_fallback where lower(trim(agent_id)) in ${RESERVED_AGENT_IDS_SQL})) as reserved_name_collision`;
const IN_FLIGHT_EXPR =
  "(select count(*) from turn where ended_at is null) as open_turn_present, (select count(*) from matter_work where lease = 'running') as running_matter_lease, (select count(*) from move m left join agent_change c on c.ask = m.ask where (c.ask is null or c.error is null) and m.failed is null and (m.moved_at is null or not exists (select 1 from turn t where t.agent_id = coalesce(m.to_agent, m.agent_id) and t.move = m.ask and t.begun_at is not null))) as in_flight_move_present";
const V5_CHECKS_SQL = `select ${IN_FLIGHT_EXPR}, ${RESERVED_AGENT_COLLISION_EXPR},
(select count(*) from assignment where opened_by not in ('owner', 'desk')) as mixed_assignment_opened_by, (select count(*) from move where failed = 'agent_service_full') as mixed_move_failed, (select count(*) from event where name in (${V6_REQUEST_EVENTS_SQL})) as mixed_event_names, (select count(*) from cursor where name in (${V6_REQUEST_EVENTS_SQL})) as mixed_cursor_names,
(${ORPHAN_BASE} + (select count(*) from decision_owner d where not exists (select 1 from assignment s where s.id = d.assignment_id)) + (select count(*) from spending_stop_decision d where not exists (select 1 from assignment s where s.id = d.assignment_id) or not exists (select 1 from turn t where t.id = d.turn_id))) as orphan_reference_present`;
const V6_CHECKS_SQL = `select ${IN_FLIGHT_EXPR}, ${RESERVED_AGENT_COLLISION_EXPR},
(select count(*) from assignment where opened_by not in ('owner', 'agent_service')) as v5_opened_by_remaining, (select count(*) from move where failed = 'desk_full') as v5_move_failed_remaining, (select count(*) from event where name in (${V5_REQUEST_EVENTS_SQL})) as v5_event_names_remaining, (select count(*) from cursor where name in (${V5_REQUEST_EVENTS_SQL})) as v5_cursor_names_remaining, (select count(*) from anchor where step not like 'ins\\_%' escape '\\') as pre_anchor_rows_present, (select count(*) from event where name = 'ask.spoken') as pre_v5_ask_told_present,
((select count(*) from agent where runtime = 'claude' and status in ('active', 'stopped') and (session is not null or link is not null)) + (select count(*) from session where runtime = 'claude' and (ended_at is null or why_ended in ('runtime', 'fallback'))) + (select count(*) from matter_work where session is not null and (agent_id in (select id from agent where runtime = 'claude' and status in ('active', 'stopped')) or session in (select ref from session where runtime = 'claude')))) as claude_resumable_session_remaining,
(${ORPHAN_BASE} + (select count(*) from request_owner r where not exists (select 1 from assignment s where s.id = r.assignment_id)) + (select count(*) from spending_stop_request r where not exists (select 1 from assignment s where s.id = r.assignment_id) or not exists (select 1 from turn t where t.id = r.turn_id))) as orphan_reference_present`;

const V5_COUNTS_SQL = `select 1 as "N2.stores", (select count(*) from assignment where opened_by = 'desk') as "N2.assignmentsOpenedBy", (select count(*) from agent where runtime = 'claude' and status in ('active', 'stopped') and (session is not null or link is not null)) as "N2.claudeAgentsCleared", (select count(*) from matter_work where session is not null and (agent_id in (select id from agent where runtime = 'claude' and status in ('active', 'stopped')) or session in (select ref from session where runtime = 'claude'))) as "N2.claudeMatterWorkCleared",
(select count(*) from session where runtime = 'claude' and why_ended in ('runtime', 'fallback')) as "N2.claudeParkedSessionsCleared", (select count(*) from session where runtime = 'claude' and ended_at is null) as "N2.claudeSessionsClosed", (select count(*) from move where failed = 'desk_full') as "N2.moveDeskFull",
(select count(*) from event where name in (${V5_REQUEST_EVENTS_SQL})) as "N2.requestEvents", (select count(*) from cursor where name in (${V5_REQUEST_EVENTS_SQL})) as "N2.requestEventCursors", (select count(*) from decision_owner) as "N2.requestOwners", (select count(*) from spending_stop_decision) as "N2.spendingStopRequests"`;
const V6_COUNTS_SQL = `select 1 as "N2.stores", (select count(*) from assignment where opened_by = 'agent_service') as "N2.assignmentsOpenedBy", 0 as "N2.claudeAgentsCleared", 0 as "N2.claudeMatterWorkCleared", 0 as "N2.claudeParkedSessionsCleared",
(select count(*) from session where runtime = 'claude' and why_ended = 'migration') as "N2.claudeSessionsClosed", (select count(*) from move where failed = 'agent_service_full') as "N2.moveDeskFull",
(select count(*) from event where name in (${V6_REQUEST_EVENTS_SQL})) as "N2.requestEvents", (select count(*) from cursor where name in (${V6_REQUEST_EVENTS_SQL})) as "N2.requestEventCursors", (select count(*) from request_owner) as "N2.requestOwners", (select count(*) from spending_stop_request) as "N2.spendingStopRequests"`;

const V5_TBL_SQL =
  "select count(*) as n from sqlite_master where type = 'table' and name in ('decision_owner','spending_stop_decision','assignment_v6','project_handoff','answerer_event')";
const V5_IDX_SQL =
  "select count(*) as n from sqlite_master where type = 'index' and name in ('decision_owner_by_assignment','spending_stop_decision_by_assignment')";
const MIXED_SCHEMA_SQL =
  "select count(*) as n from sqlite_master where (type = 'table' and name in ('request_owner','spending_stop_request','assignment_v6')) or (type = 'index' and name in ('request_owner_by_assignment','spending_stop_request_by_assignment'))";

const blockerOf = (code: string): MigrationBlocker => ({ code, step: STEP_ID });
const flagBlockersOf = (checks: readonly FlagCheck[]): MigrationBlocker[] =>
  checks
    .filter(([isHit]: FlagCheck) => isHit)
    .map(([, c]: FlagCheck) => blockerOf(c));
const reportOf = (
  counts: Readonly<Record<string, number>>,
  blockers: readonly MigrationBlocker[]
): MigrationReport => ({
  blockers: [
    ...new Map(
      blockers.map((b: MigrationBlocker) => [`${b.step}:${b.code}`, b])
    ).values(),
  ],
  counts,
});
const failReport = (code: string): MigrationReport =>
  reportOf(EMPTY_COUNTS, [blockerOf(code)]);

const normalizeSql = (sql: string): string =>
  sql
    .replace(SPACES_RE, " ")
    .replaceAll("if not exists ", "")
    .trim()
    .toLowerCase();

const readSchemaSummary = (db: Database): Summary => ({
  columns: columnsOf(db),
  indexes: new Map(
    db
      .query<{ readonly k: string; readonly v: string | undefined }, []>(
        "select name as k, sql as v from sqlite_master where type = 'index' and sql is not null"
      )
      .all()
      .map((r) => [r.k, normalizeSql(r.v ?? "")])
  ),
});

let cachedSummaries: readonly [Summary, Summary] | undefined;
const expectedSummaryOf = (isV6: boolean): Summary => {
  if (!cachedSummaries) {
    const mem = new Database(":memory:");
    mem.run(V5_SCHEMA);
    const v5 = readSchemaSummary(mem);
    mem.run(V6_DDL_SQL);
    cachedSummaries = [v5, readSchemaSummary(mem)];
    mem.close();
  }
  return isV6 ? cachedSummaries[ONE] : cachedSummaries[ZERO];
};

const lstatEntry = async (path: string): Promise<StatEntry> => {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) {
      return { kind: "symlink" };
    }
    if (info.isDirectory()) {
      return { dev: info.dev, ino: info.ino, kind: "dir" };
    }
    return info.isFile()
      ? { dev: info.dev, ino: info.ino, kind: "file", nlink: info.nlink }
      : { kind: "other" };
  } catch (error: unknown) {
    const isMissing =
      typeof error === "object" &&
      error !== null &&
      Object.getOwnPropertyDescriptor(error, "code")?.value === "ENOENT";
    return { kind: isMissing ? "missing" : "error" };
  }
};

const safeReal = async (p: string): Promise<string> => {
  try {
    return await realpath(p);
  } catch {
    return resolve(p);
  }
};

const checkRootOverlap = async (
  source: MigrationRoots,
  staging: MigrationRoots
): Promise<MigrationBlocker[]> => {
  const targets = [source.state, source.ownerData, source.machine];
  const [sReal, ...tReals] = await Promise.all([
    safeReal(staging.state),
    ...targets.map(safeReal),
  ]);
  const sLex = resolve(staging.state);
  const isHit = (a: string, b: string): boolean =>
    pathInside(a, b) !== null || pathInside(b, a) !== null;
  return targets.some(
    (t: string, i: number): boolean =>
      isHit(sLex, resolve(t)) || isHit(sReal, tReals[i] ?? resolve(t))
  )
    ? [blockerOf("overlapping_roots")]
    : [];
};

const scanSlot = async (
  dir: string,
  file: string
): Promise<{
  readonly blockers: MigrationBlocker[];
  readonly identity?: FileIdentity;
  readonly isPresent: boolean;
}> => {
  const [de, fe, ...sidecars] = await Promise.all([
    lstatEntry(dir),
    lstatEntry(file),
    ...SIDECAR_SUFFIXES.map((s) => lstatEntry(`${file}${s}`)),
  ]);
  const isSym =
    de.kind === "symlink" ||
    fe.kind === "symlink" ||
    sidecars.some((e) => e.kind === "symlink");
  const isHardlink = fe.kind === "file" && fe.nlink !== ONE;
  const isBad =
    (de.kind !== "missing" && de.kind !== "dir") ||
    (fe.kind !== "missing" && fe.kind !== "file");
  const isDirty = sidecars.some((e) => e.kind !== "missing");
  const blockers = flagBlockersOf([
    [isSym, "symlink_path"],
    [isHardlink, "hardlink_store_file"],
    [!isSym && isBad, "invalid_store_entry"],
    [isDirty, "unclean_store_journal"],
  ]);
  const identity =
    fe.kind === "file" && fe.dev !== undefined && fe.ino !== undefined
      ? { dev: fe.dev, ino: fe.ino }
      : undefined;
  return { blockers, identity, isPresent: fe.kind === "file" };
};

const emptyScan = (b: MigrationBlocker[], l = "", t = ""): StoreScan => ({
  blockers: b,
  hasV5Path: false,
  isTarget: false,
  v5Path: l,
  targetPath: t,
});

const scanStoreFiles = async (roots: MigrationRoots): Promise<StoreScan> => {
  const isValid = Object.values(roots).every(
    (v: string) => v.length > ZERO && !v.includes("\0") && isAbsolute(v)
  );
  if (!isValid) {
    return emptyScan([blockerOf("invalid_root_path")]);
  }
  const v5Path = join(roots.state, DESK_DIR, "desk.sqlite");
  const targetPath = join(
    roots.state,
    AGENT_SERVICE_DIR,
    "agent-service.sqlite"
  );
  const blockers = (
    await Promise.all(
      [roots.state, roots.ownerData, roots.machine].map((path) =>
        inspectMigrationDirectory(path, "N2")
      )
    )
  ).flat();
  if (blockers.length > ZERO) {
    return emptyScan(blockers, v5Path, targetPath);
  }
  const [v5, target] = await Promise.all([
    scanSlot(join(roots.state, DESK_DIR), v5Path),
    scanSlot(join(roots.state, AGENT_SERVICE_DIR), targetPath),
  ]);
  return {
    blockers: [...v5.blockers, ...target.blockers],
    hasV5Path: v5.isPresent,
    isTarget: target.isPresent,
    v5Id: v5.identity,
    v5Path,
    targetId: target.identity,
    targetPath,
  };
};

const queryCount = (db: Database, sql: string): number =>
  db.query<{ readonly n: number }, []>(sql).get()?.n ?? ZERO;
const runCheckSql = (db: Database, sql: string): MigrationBlocker[] =>
  Object.entries(db.query<Record<string, number>, []>(sql).get() ?? {})
    .filter(([, count]: [string, number]): boolean => count > ZERO)
    .map(([code]: [string, number]): MigrationBlocker => blockerOf(code));

const checkSqliteIntegrity = (db: Database): MigrationBlocker[] => {
  const rows = db.query<[string], []>("pragma integrity_check").values();
  const isOk = rows.length === ONE && rows[ZERO]?.[ZERO] === "ok";
  const hasFk =
    db.query<unknown[], []>("pragma foreign_key_check").values().length > ZERO;
  return flagBlockersOf([
    [!isOk, "sqlite_integrity_failed"],
    [hasFk, "sqlite_foreign_key_failed"],
  ]);
};

const pathBlockerOf = (
  kind: PathKind,
  raw: string,
  staging?: MigrationRoots
): MigrationBlocker[] => {
  if (kind === "invalid") {
    return [blockerOf("invalid_stored_path")];
  }
  if (!staging) {
    return kind === "already_new" ? [blockerOf("mixed_store_paths")] : [];
  }
  if (kind === "remapped") {
    return [blockerOf("v5_path_remaining")];
  }
  const stgRoot = resolve(staging.state);
  const isLeaked =
    stgRoot !== resolve(staging.finalState) &&
    isAbsolute(raw) &&
    pathInside(stgRoot, raw) !== null;
  return isLeaked ? [blockerOf("staging_path_leaked")] : [];
};

const auditPaths = (
  db: Database,
  ctx: PathContext,
  staging?: MigrationRoots
): { blockers: MigrationBlocker[]; folders: number; notes: number } => {
  const target: PathKind = staging ? "already_new" : "remapped";
  const f = db
    .query<PathRow, []>("select id, folder as path from agent")
    .all()
    .map((r) => ({ k: remapDeskPath(r.path, ctx).kind, p: r.path }));
  const n = db
    .query<PathRow, []>("select id, notes_path as path from assignment")
    .all()
    .map((r) => ({ k: remapDeskPath(r.path, ctx).kind, p: r.path }));
  return {
    blockers: [...f, ...n].flatMap((x) => pathBlockerOf(x.k, x.p, staging)),
    folders: f.filter((x) => x.k === target).length,
    notes: n.filter((x) => x.k === target).length,
  };
};

const readStoreCounts = (
  db: Database,
  isV6: boolean,
  folders: number,
  notes: number
): Record<string, number> => ({
  ...(db
    .query<Record<string, number>, []>(isV6 ? V6_COUNTS_SQL : V5_COUNTS_SQL)
    .get() ?? EMPTY_COUNTS),
  "N2.agentFolders": folders,
  "N2.assignmentNotesPaths": notes,
});

const hasDifferentColumns = (
  expected: Summary["columns"],
  actual: Summary["columns"]
): boolean =>
  actual.size !== expected.size ||
  [...expected].some(([table, names]) => actual.get(table) !== names);

const hasPreparedColumns = (db: Database): boolean =>
  !hasDifferentColumns(expectedSummaryOf(false).columns, columnsOf(db));

const checkV5VersionAndShape = (
  db: Database,
  isSource: boolean
): MigrationBlocker[] => {
  const version = storeVersionOf(db);
  if (version < V5_VERSION || version > V6_VERSION) {
    return [
      blockerOf(
        version < V5_VERSION ? "store_version_pre_v5" : "store_version_unknown"
      ),
    ];
  }
  if (version === V6_VERSION && isSource) {
    return [blockerOf("mixed_store_version")];
  }
  return flagBlockersOf([
    [isBeforeAgentServiceAnchors(db), "pre_anchor_shape_present"],
    [isBeforeAskTold(db), "pre_v5_ask_told_present"],
    [
      hasTable(db, "anchor") &&
        queryCount(
          db,
          "select count(*) as n from anchor where step not like 'ins\\_%' escape '\\'"
        ) > ZERO,
      "pre_anchor_rows_present",
    ],
    [queryCount(db, MIXED_SCHEMA_SQL) > ZERO, "mixed_schema_tables"],
    [!hasPreparedColumns(db), "store_shape_not_v5"],
  ]);
};

const inspectV5Db = (
  db: Database,
  ctx: PathContext,
  isSource: boolean
): MigrationReport => {
  const pre = [
    ...checkSqliteIntegrity(db),
    ...checkV5VersionAndShape(db, isSource),
  ];
  if (pre.length > ZERO) {
    return reportOf(EMPTY_COUNTS, pre);
  }
  const actual = readSchemaSummary(db).indexes;
  const hasMissingIdx = [...expectedSummaryOf(false).indexes.entries()].some(
    ([name, def]: [string, string]): boolean => actual.get(name) !== def
  );
  const paths = auditPaths(db, ctx);
  return reportOf(readStoreCounts(db, false, paths.folders, paths.notes), [
    ...(hasMissingIdx ? [blockerOf("store_index_missing")] : []),
    ...runCheckSql(db, V5_CHECKS_SQL),
    ...paths.blockers,
  ]);
};

const checkV6Schema = (db: Database): MigrationBlocker[] => {
  const expected = expectedSummaryOf(true);
  const actual = readSchemaSummary(db);
  const hasShape = hasDifferentColumns(expected.columns, actual.columns);
  const hasIdx = [...expected.indexes.entries()].some(
    ([n, d]) => actual.indexes.get(n) !== d
  );
  const tbl = normalizeSql(
    db
      .query<{ sql: string | undefined }, []>(
        "select sql from sqlite_master where type = 'table' and name = 'assignment'"
      )
      .get()?.sql ?? ""
  );
  const isCheckOk =
    tbl.includes("opened_by in ('owner', 'agent_service')") &&
    tbl.includes("closed_at is not null or wait_until is not null") &&
    !tbl.includes("opened_by in ('owner', 'desk')");
  return flagBlockersOf([
    [queryCount(db, V5_TBL_SQL) > ZERO, "v5_table_present"],
    [queryCount(db, V5_IDX_SQL) > ZERO, "v5_index_present"],
    [hasShape, "v6_shape_mismatch"],
    [!isCheckOk, "v6_assignment_check_mismatch"],
    [hasIdx, "v6_index_missing"],
  ]);
};

const verifyV6Db = (
  db: Database,
  staging: MigrationRoots,
  ctx: PathContext = pathContextOf(staging)
): MigrationReport => {
  const integrity = checkSqliteIntegrity(db);
  const version = storeVersionOf(db);
  if (version !== V6_VERSION) {
    const code =
      version < V6_VERSION ? "store_version_not_v6" : "store_version_unknown";
    return reportOf(EMPTY_COUNTS, [...integrity, blockerOf(code)]);
  }
  const shape = [...integrity, ...checkV6Schema(db)];
  if (shape.length > ZERO) {
    return reportOf(EMPTY_COUNTS, shape);
  }
  const paths = auditPaths(db, ctx, staging);
  return reportOf(readStoreCounts(db, true, paths.folders, paths.notes), [
    ...runCheckSql(db, V6_CHECKS_SQL),
    ...paths.blockers,
  ]);
};

const withReadOnlyStore = <T>(
  path: string,
  read: (db: Database) => T,
  onError: () => T
): T => {
  let db: Database | undefined;
  try {
    db = new Database(path, { readonly: true, strict: true });
    db.run(`pragma busy_timeout = ${SQLITE_BUSY_MS}`);
    return read(db);
  } catch {
    return onError();
  } finally {
    db?.close();
  }
};

const withReadOnlyReport = (
  path: string,
  read: (db: Database) => MigrationReport
): MigrationReport =>
  withReadOnlyStore(path, read, () =>
    failReport("store_corrupt_or_unreadable")
  );

const remapColumn = (
  db: Database,
  ctx: PathContext,
  table: "agent" | "assignment",
  col: "folder" | "notes_path"
): void => {
  const update = db.prepare<unknown, [string, string]>(
    `update ${table} set ${col} = ? where id = ?`
  );
  for (const row of db
    .query<PathRow, []>(`select id, ${col} as path from ${table}`)
    .all()) {
    const mapped = remapDeskPath(row.path, ctx);
    if (mapped.kind === "remapped") {
      update.run(mapped.value, row.id);
    }
  }
};

const renameRequestEvents = (tx: Database): void => {
  const updateEvent = tx.prepare<unknown, [string, string]>(
    "update event set name = ? where name = ?"
  );
  const updateCursor = tx.prepare<unknown, [string, string]>(
    "update cursor set name = ? where name = ?"
  );
  for (const [fromName, toName] of REQUEST_EVENT_RENAMES) {
    updateEvent.run(toName, fromName);
    updateCursor.run(toName, fromName);
  }
};

const createNamingStoreStep = (ctx: PathContext): StoreStep => ({
  change: (tx: Database): void => {
    tx.run(V6_DDL_SQL);
    remapColumn(tx, ctx, "agent", "folder");
    remapColumn(tx, ctx, "assignment", "notes_path");
    renameRequestEvents(tx);
    tx.run(
      "update session set ended_at = ?, why_ended = 'migration' where runtime = 'claude' and ended_at is null",
      [clock().toISOString()]
    );
    tx.run(CLAUDE_RESET_SQL);
  },
  id: "2026-12-13-naming-store",
  isBefore: (tx: Database): boolean => storeVersionOf(tx) === V5_VERSION,
});

const runIsolatedNamingStep = (
  stagedPath: string,
  ctx: PathContext
): MigrationBlocker[] => {
  const step = createNamingStoreStep(ctx);
  const db = new Database(stagedPath, { strict: true });
  try {
    db.run(
      `pragma busy_timeout = ${SQLITE_BUSY_MS}; pragma journal_mode = delete; pragma synchronous = full`
    );
    applyStoreStep(db, step, V6_VERSION, { isRequired: true });
    db.run("pragma journal_mode = delete");
    return [];
  } catch {
    return [blockerOf("step_transaction_failed")];
  } finally {
    db.close();
  }
};

const verifyV6WithParity = (
  db: Database,
  staging: MigrationRoots,
  ctx: PathContext,
  sourceParity: ParitySnapshot
): MigrationReport => {
  const verified = verifyV6Db(db, staging, ctx);
  if (verified.blockers.length > ZERO) {
    return verified;
  }
  return isStagedV6ParityMatch(
    db,
    sourceParity,
    expectedSummaryOf(false).columns
  )
    ? verified
    : reportOf(verified.counts, [blockerOf("parity_mismatch")]);
};

const inspectStagedBeforeStep = (
  db: Database,
  staging: MigrationRoots,
  ctx: PathContext,
  sourceParity: ParitySnapshot
): { readonly isStage: boolean; readonly report: MigrationReport } => {
  const version = storeVersionOf(db);
  if (version === V6_VERSION) {
    return {
      isStage: false,
      report: verifyV6WithParity(db, staging, ctx, sourceParity),
    };
  }
  if (version !== V5_VERSION) {
    return {
      isStage: false,
      report: failReport(
        version < V5_VERSION ? "store_version_pre_v5" : "store_version_unknown"
      ),
    };
  }
  const inspected = inspectV5Db(db, ctx, false);
  const isMatch =
    inspected.blockers.length === ZERO &&
    isStagedV5ParityMatch(db, sourceParity, expectedSummaryOf(false).columns);
  return {
    isStage: isMatch,
    report:
      inspected.blockers.length > ZERO || isMatch
        ? inspected
        : failReport("staged_source_mismatch"),
  };
};

const executeStageTransition = (
  stagedPath: string,
  staging: MigrationRoots,
  ctx: PathContext,
  sourceParity: ParitySnapshot
): MigrationReport => {
  const pre = withReadOnlyStore(
    stagedPath,
    (db: Database) => inspectStagedBeforeStep(db, staging, ctx, sourceParity),
    () => ({
      isStage: false,
      report: failReport("store_corrupt_or_unreadable"),
    })
  );
  if (!pre.isStage) {
    return pre.report;
  }
  const stepBlockers = runIsolatedNamingStep(stagedPath, ctx);
  if (stepBlockers.length > ZERO) {
    return reportOf(EMPTY_COUNTS, stepBlockers);
  }
  const verified = withReadOnlyReport(stagedPath, (db: Database) =>
    verifyV6WithParity(db, staging, ctx, sourceParity)
  );
  return verified.blockers.length > ZERO
    ? verified
    : reportOf(pre.report.counts, []);
};

const isSameFile = (a?: FileIdentity, b?: FileIdentity): boolean =>
  a !== undefined && b !== undefined && a.dev === b.dev && a.ino === b.ino;

const validateStageScans = (
  src: StoreScan,
  stg: StoreScan
): MigrationBlocker[] => [
  ...src.blockers,
  ...stg.blockers,
  ...flagBlockersOf([
    [isSameFile(src.v5Id, stg.targetId), "hardlink_store_file"],
    [src.hasV5Path && src.isTarget, "mixed_store_paths"],
    [!src.hasV5Path && src.isTarget, "target_store_conflict"],
    [stg.hasV5Path, "mixed_store_paths"],
    [
      !(src.hasV5Path || src.isTarget) && stg.isTarget,
      "staging_store_unexpected",
    ],
    [src.hasV5Path && !src.isTarget && !stg.isTarget, "staged_store_missing"],
  ]),
];

/** Inspects `source.state/desk/desk.sqlite` read-only and reports N2 planned counts and blockers. */
const inspectNamingStore = async (
  source: MigrationRoots
): Promise<MigrationReport> => {
  const scan = await scanStoreFiles(source);
  const blockers = [
    ...scan.blockers,
    ...flagBlockersOf([
      [scan.hasV5Path && scan.isTarget, "mixed_store_paths"],
      [!scan.hasV5Path && scan.isTarget, "target_store_conflict"],
    ]),
  ];
  if (blockers.length > ZERO || !scan.hasV5Path) {
    return reportOf(EMPTY_COUNTS, blockers);
  }
  return withReadOnlyReport(scan.v5Path, (db: Database) =>
    inspectV5Db(db, pathContextOf(source), true)
  );
};

/** Stages the isolated v5 -> v6 N2 store step on `staging.state/agent-service/agent-service.sqlite` (copied by N1). */
const stageNamingStore = async (
  source: MigrationRoots,
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const [srcScan, stgScan] = await Promise.all([
    scanStoreFiles(source),
    scanStoreFiles(staging),
  ]);
  const overlap =
    srcScan.blockers.length === ZERO && stgScan.blockers.length === ZERO
      ? await checkRootOverlap(source, staging)
      : [];
  const scanBlockers =
    overlap.length > ZERO ? overlap : validateStageScans(srcScan, stgScan);
  if (scanBlockers.length > ZERO || !srcScan.hasV5Path) {
    return reportOf(EMPTY_COUNTS, scanBlockers);
  }
  const ctx = pathContextOf(source, staging);
  const inspected = withReadOnlyStore<{
    readonly parity?: ParitySnapshot;
    readonly report: MigrationReport;
  }>(
    srcScan.v5Path,
    (db: Database) => {
      const report = inspectV5Db(db, ctx, true);
      const parity =
        report.blockers.length === ZERO
          ? readV5ParitySnapshot(db, ctx, expectedSummaryOf(false).columns)
          : undefined;
      return { parity, report };
    },
    () => ({ report: failReport("store_corrupt_or_unreadable") })
  );
  return inspected.report.blockers.length > ZERO || !inspected.parity
    ? inspected.report
    : executeStageTransition(
        stgScan.targetPath,
        staging,
        ctx,
        inspected.parity
      );
};

/** Verifies the staged v6 `staging.state/agent-service/agent-service.sqlite` read-only. */
const verifyNamingStore = async (
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const scan = await scanStoreFiles(staging);
  const blockers = [
    ...scan.blockers,
    ...flagBlockersOf([[scan.hasV5Path, "v5_store_present"]]),
  ];
  if (blockers.length > ZERO || !scan.isTarget) {
    return reportOf(EMPTY_COUNTS, blockers);
  }
  return withReadOnlyReport(scan.targetPath, (db: Database) =>
    verifyV6Db(db, staging)
  );
};

export {
  hasPreparedColumns,
  inspectNamingStore,
  stageNamingStore,
  verifyNamingStore,
};
