import { Database } from "bun:sqlite";
import { copyFile, mkdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { SCHEMA } from "../../agent-service-reads/agent-service-schema";
import {
  columnsOf,
  isOldShape,
  STORE_VERSION,
  storeVersionOf,
} from "../../agent-service-reads/agent-service-shape";
import { clock } from "../../core/clock";
import { isThere, readJson, writeJson } from "../../core/files";
import { NO_DELETIONS } from "../../memory/corrections/deletions";
import { matterWatchOf } from "../../memory/matters/matter-document";
import { readUnmergedMatters } from "../../memory/matters/matter-index-reads";
import { appendMatterEvent } from "../../memory/matters/matter-writer";
import type { MatterNow } from "../../records/matter-event";
import { MatterWatch } from "../../records/matter-event";
import type { WaitFilter } from "../../records/registered-agent";
import {
  HANDOFF_TRIGGERS,
  openAgentServiceStore,
  writing,
} from "./agent-service-writes";

// Explicit, offline, one-time conversion from a pre-replacement v7 agent-service store + matter log to the clean v8
// Matter/agent epoch. Materializes a brand-new v8 SQLite store from `openAgentServiceStore`, copies kept v8 tables from
// a WAL-safe `VACUUM INTO` snapshot (dropping `assignment.notes_path`, `matter_work`, and `request_owner`), migrates
// unique Matter notes and active Matter waits into `matter-log.jsonl`, and proves exact schema parity with a fresh store.

const PRIOR_STORE_VERSION = 7;

interface ConvertStoreV8Input {
  /** Optional test hook invoked at `"staged"`, `"backed_up"`, `"swapped"` to rehearse crash/interruption recovery. */
  checkpoint?: (stage: "staged" | "backed_up" | "swapped") => void;
  /** Path to `memory/matter-log.jsonl` (migrates non-empty Matter notes and active Matter waits into canonical events). */
  matterLogPath?: string;
  /** Path to the agent-service SQLite database (`agent-service.sqlite`). */
  storePath: string;
  /** Directory where staged transaction and rollback backup live (must be on the same filesystem for atomic rename). */
  workDir: string;
}

interface ConvertStoreV8Result {
  alreadyCurrent: boolean;
  notesMigrated: number;
  version: number;
  waitsMigrated: number;
}

interface TransactionState {
  matterLogPath?: string;
  stage: "staging" | "backed_up" | "swapped" | "complete";
  storePath: string;
}

interface NotesRow {
  id: string;
  matterId: string;
  notesPath: string;
}

interface ActiveMatterWaitRow {
  id: string;
  matterId: string;
  waitEvents: string;
  waitReason: string | null;
  waitUntil: string;
}

interface WorkPaths {
  backupLog: string;
  backupStore: string;
  sourceSnapshot: string;
  stagedLog: string;
  stagedStore: string;
  tx: string;
}

const workPathsOf = (workDir: string): WorkPaths => ({
  backupLog: join(workDir, "backup-matter-log.jsonl"),
  backupStore: join(workDir, "backup.sqlite"),
  sourceSnapshot: join(workDir, "source-v7.sqlite"),
  stagedLog: join(workDir, "staged-matter-log.jsonl"),
  stagedStore: join(workDir, "staged.sqlite"),
  tx: join(workDir, "v8-transaction.json"),
});

const clearWalSidecars = async (dbPath: string): Promise<void> => {
  await rm(`${dbPath}-wal`, { force: true });
  await rm(`${dbPath}-shm`, { force: true });
};

/**
 * Copies a SQLite database using SQLite's own `VACUUM INTO` snapshot so committed, uncheckpointed WAL transactions
 * are always preserved in a self-contained single-file database.
 */
const snapshotSqlite = async (
  sourcePath: string,
  destPath: string
): Promise<void> => {
  await rm(destPath, { force: true });
  await clearWalSidecars(destPath);
  const db = new Database(sourcePath, { readwrite: true });
  try {
    db.run("vacuum into ?", [destPath]);
  } finally {
    db.close();
  }
};

/** Deterministic structural fingerprint of every table, column, index and trigger in `db` for clean-vs-converted parity. */
const schemaFingerprintOf = (db: Database): string => {
  const objects = db
    .query<
      { name: string; sql: string | null; tbl_name: string; type: string },
      []
    >(
      "select type, name, tbl_name, sql from sqlite_master where name not like 'sqlite_%' order by type, name"
    )
    .all();
  const cols = [...columnsOf(db).entries()].toSorted(([a], [b]) =>
    a.localeCompare(b)
  );
  return JSON.stringify({ cols, objects });
};

let freshFingerprintCache: string | undefined;

const freshSchemaFingerprint = (): string => {
  if (freshFingerprintCache === undefined) {
    const db = new Database(":memory:");
    db.run(SCHEMA + HANDOFF_TRIGGERS);
    freshFingerprintCache = schemaFingerprintOf(db);
    db.close();
  }
  return freshFingerprintCache;
};

/**
 * Recovers an interrupted v8 conversion cleanly:
 * - Before backup/swap (`staging`): removes staging artifacts; source files remain untouched.
 * - After backup/partial swap (`backed_up` or `swapped`): restores original store and matter log from backup.
 * - After completion (`complete`): no-op.
 */
const recoverInterruptedV8Conversion = async (
  workDir: string
): Promise<boolean> => {
  const paths = workPathsOf(workDir);
  if (!isThere(paths.tx)) {
    return false;
  }
  const tx = readJson<TransactionState>(paths.tx);
  if (tx === undefined || tx.stage === "complete") {
    return false;
  }
  if (tx.stage === "backed_up" || tx.stage === "swapped") {
    if (isThere(paths.backupStore)) {
      await clearWalSidecars(tx.storePath);
      await copyFile(paths.backupStore, tx.storePath);
    }
    if (tx.matterLogPath !== undefined && isThere(paths.backupLog)) {
      await copyFile(paths.backupLog, tx.matterLogPath);
    }
  }
  await rm(paths.sourceSnapshot, { force: true });
  await rm(paths.stagedStore, { force: true });
  await clearWalSidecars(paths.stagedStore);
  await rm(paths.stagedLog, { force: true });
  await rm(paths.tx, { force: true });
  return true;
};

const verifySqliteHealthy = (dbPath: string, expectedVersion: number): void => {
  const db = new Database(dbPath, { readonly: true });
  try {
    const check = db.query("pragma integrity_check").values().flat().join(",");
    if (check !== "ok") {
      throw new Error(`SQLite integrity check failed: ${check}`);
    }
    if (storeVersionOf(db) !== expectedVersion || isOldShape(db, true)) {
      throw new Error(
        `Converted store failed schema/version check (got v${storeVersionOf(db)}, want v${expectedVersion})`
      );
    }
    if (schemaFingerprintOf(db) !== freshSchemaFingerprint()) {
      throw new Error("Converted store schema does not match fresh v8 schema");
    }
  } finally {
    db.close();
  }
};

const readNotesText = async (notesPath: string): Promise<string> => {
  if (!isThere(notesPath)) {
    return "";
  }
  return (await readFile(notesPath, "utf8")).trim();
};

const selectEligibleNotesRows = (
  db: Database,
  byId: Map<string, MatterNow>
) => {
  const cols = columnsOf(db).get("assignment")?.split(",") ?? [];
  if (!cols.includes("notes_path")) {
    return [];
  }
  const rows = db
    .query<NotesRow, []>(
      "select id, matter_id as matterId, notes_path as notesPath from assignment where matter_id is not null and notes_path != '' order by opened_at desc"
    )
    .all();
  return rows.flatMap((row) => {
    const m = byId.get(row.matterId);
    const hasExistingBody = m?.body !== undefined && m.body.trim().length > 0;
    return m === undefined || m.bodySuppressed === true || hasExistingBody
      ? []
      : [{ m, row }];
  });
};

const groupUniqueMatterNotes = (
  entries: readonly { entry: { m: MatterNow; row: NotesRow }; raw: string }[]
): { m: MatterNow; opId: string; parts: string[] }[] => {
  const byMatter = new Map<
    string,
    { m: MatterNow; opId: string; parts: string[] }
  >();
  for (const { entry, raw } of entries) {
    const existing = byMatter.get(entry.row.matterId);
    if (!existing) {
      byMatter.set(entry.row.matterId, {
        m: entry.m,
        opId: `v8-notes:${entry.row.id}`,
        parts: [raw],
      });
    } else if (!existing.parts.includes(raw)) {
      existing.parts.push(raw);
    }
  }
  return [...byMatter.values()];
};

const writtenCountOf = (
  event: Parameters<typeof appendMatterEvent>[0],
  stagedLogPath: string
): 0 | 1 =>
  "isWritten" in appendMatterEvent(event, { file: stagedLogPath }) ? 1 : 0;

const migrateMatterNotesToLog = async (
  db: Database,
  byId: Map<string, MatterNow>,
  stagedLogPath: string
) => {
  const eligible = selectEligibleNotesRows(db, byId);
  const texts = await Promise.all(
    eligible.map(({ row }) => readNotesText(row.notesPath))
  );
  const nonEmpty = eligible
    .map((entry, index) => ({ entry, raw: texts[index] ?? "" }))
    .filter(({ raw }) => raw.length > 0);
  let notesMigrated = 0;
  for (const { m, opId, parts } of groupUniqueMatterNotes(nonEmpty)) {
    notesMigrated += writtenCountOf(
      {
        at: clock().toISOString(),
        body: parts.join("\n\n---\n\n"),
        by: "code",
        kind: "revised",
        matterId: m.id,
        opId,
        refs: [m.primary],
      },
      stagedLogPath
    );
  }
  return notesMigrated;
};

const parseWaitFilters = (raw: string): WaitFilter[] => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WaitFilter[]) : [];
  } catch {
    return [];
  }
};

const MAX_MIGRATED_TRIGGERS = 20;

const stripSince = (watch: MatterWatch & { since?: string }): MatterWatch =>
  MatterWatch.parse(
    Object.fromEntries(Object.entries(watch).filter(([k]) => k !== "since"))
  );

const appendUniqueTriggers = (
  base: readonly MatterWatch["triggers"][number][],
  incoming: readonly MatterWatch["triggers"][number][]
): MatterWatch["triggers"] => {
  const out = [...base];
  for (const trigger of incoming) {
    if (out.every((cur) => !Bun.deepEquals(cur, trigger))) {
      out.push(trigger);
    }
  }
  return out;
};

const mergeV7Watch = (
  existing: MatterWatch & { since?: string },
  sqlWatch: MatterWatch
): MatterWatch => {
  const cleanExisting = stripSince(existing);
  const mergedTriggers = appendUniqueTriggers(
    cleanExisting.triggers,
    sqlWatch.triggers
  );
  const mergedStanding = appendUniqueTriggers(
    cleanExisting.standingTriggers ?? [],
    sqlWatch.standingTriggers ?? []
  );
  return {
    ...cleanExisting,
    ...(mergedStanding.length > 0 ? { standingTriggers: mergedStanding } : {}),
    triggers: mergedTriggers.slice(0, MAX_MIGRATED_TRIGGERS),
    until: sqlWatch.until ?? cleanExisting.until,
  };
};

const migrateOneWaitRow = (
  row: ActiveMatterWaitRow,
  m: MatterNow,
  isFirstForMatter: boolean,
  stagedLogPath: string
): 0 | 1 => {
  const sqlWatch = matterWatchOf({
    events: parseWaitFilters(row.waitEvents),
    reason: row.waitReason ?? "follow up",
    until: row.waitUntil,
  });
  if (sqlWatch === undefined) {
    return 0;
  }
  const existingDefault = isFirstForMatter
    ? (m.waits?.default ?? m.watch)
    : undefined;
  const targetWatch =
    existingDefault === undefined
      ? sqlWatch
      : mergeV7Watch(existingDefault, sqlWatch);
  if (
    existingDefault !== undefined &&
    Bun.deepEquals(stripSince(existingDefault), targetWatch)
  ) {
    return 0;
  }
  return writtenCountOf(
    {
      at: clock().toISOString(),
      by: "code",
      kind: "watch",
      matterId: m.id,
      opId: `v8-wait:${row.id}`,
      waitId: isFirstForMatter ? "default" : `v7:${row.id}`,
      watch: targetWatch,
    },
    stagedLogPath
  );
};

const matchedWaitRowsOf = (
  rows: readonly ActiveMatterWaitRow[],
  byId: ReadonlyMap<string, MatterNow>
): { m: MatterNow; row: ActiveMatterWaitRow }[] =>
  rows.flatMap((row) => {
    const m = byId.get(row.matterId);
    return m === undefined ? [] : [{ m, row }];
  });

const migrateMatterWaitsToLog = (
  db: Database,
  byId: Map<string, MatterNow>,
  stagedLogPath: string
): { migratedAssignmentIds: Set<string>; waitsMigrated: number } => {
  const migratedAssignmentIds = new Set<string>();
  const rows = db
    .query<ActiveMatterWaitRow, []>(
      "select id, matter_id as matterId, wait_events as waitEvents, wait_until as waitUntil, wait_reason as waitReason from assignment where closed_at is null and matter_id is not null and wait_until is not null order by (wait_events != '[]') desc, (wait_reason is not null) desc, opened_at desc"
    )
    .all();
  const seenMatters = new Set<string>();
  let waitsMigrated = 0;
  for (const { m, row } of matchedWaitRowsOf(rows, byId)) {
    waitsMigrated += migrateOneWaitRow(
      row,
      m,
      !seenMatters.has(m.id),
      stagedLogPath
    );
    seenMatters.add(m.id);
    migratedAssignmentIds.add(row.id);
  }
  return { migratedAssignmentIds, waitsMigrated };
};

const tableNamesOf = (db: Database, schema: "main" | "v7"): string[] =>
  db
    .query<{ name: string }, []>(
      `select name from ${schema}.sqlite_master where type = 'table' and name not like 'sqlite_%' order by name`
    )
    .all()
    .map((r) => r.name);

const columnNamesOf = (
  db: Database,
  schema: "main" | "v7",
  table: string
): string[] =>
  db
    .query<{ name: string }, []>(`pragma ${schema}.table_info("${table}")`)
    .all()
    .map((r) => r.name);

const copyTableFromV7 = (db: Database, table: string): void => {
  const v7Cols = new Set(columnNamesOf(db, "v7", table));
  const common = columnNamesOf(db, "main", table).filter((c) => v7Cols.has(c));
  if (common.length === 0) {
    return;
  }
  const cols = common.map((c) => `"${c}"`).join(", ");
  db.run(
    `insert into main."${table}" (${cols}) select ${cols} from v7."${table}"`
  );
};

const clearMigratedMatterWaits = (
  db: Database,
  migratedAssignmentIds: ReadonlySet<string>
): void => {
  for (const assignmentId of migratedAssignmentIds) {
    db.run(
      "update assignment set wait_events = '[]', wait_until = null, wait_reason = null, wait_is_default = 0 where id = ?",
      [assignmentId]
    );
  }
};

const materializeCleanV8Store = async (
  sourceSnapshotPath: string,
  stagedStorePath: string,
  migratedAssignmentIds: ReadonlySet<string>
): Promise<void> => {
  await rm(stagedStorePath, { force: true });
  await clearWalSidecars(stagedStorePath);
  const v8db = openAgentServiceStore(stagedStorePath);
  try {
    v8db.run("attach database ? as v7", [sourceSnapshotPath]);
    const v7Tables = new Set(tableNamesOf(v8db, "v7"));
    const v8Tables = tableNamesOf(v8db, "main");
    writing(v8db, () => {
      for (const table of v8Tables) {
        if (v7Tables.has(table)) {
          copyTableFromV7(v8db, table);
        }
      }
      clearMigratedMatterWaits(v8db, migratedAssignmentIds);
    });
    v8db.run("detach database v7");
  } finally {
    v8db.close();
  }
  const compact = new Database(stagedStorePath);
  try {
    compact.run("pragma journal_mode = delete");
  } finally {
    compact.close();
  }
  await clearWalSidecars(stagedStorePath);
};

const probeSourceVersion = (storePath: string): number => {
  const probe = new Database(storePath, { readonly: true });
  try {
    const version = storeVersionOf(probe);
    if (version === STORE_VERSION && !isOldShape(probe, true)) {
      return STORE_VERSION;
    }
    if (version !== PRIOR_STORE_VERSION) {
      throw new Error(
        `Unsupported store version v${version}: expected v${PRIOR_STORE_VERSION} for one-time v8 conversion`
      );
    }
    return version;
  } finally {
    probe.close();
  }
};

const stageConversion = async (input: ConvertStoreV8Input, hasLog: boolean) => {
  const paths = workPathsOf(input.workDir);
  await snapshotSqlite(input.storePath, paths.sourceSnapshot);
  if (hasLog && input.matterLogPath !== undefined) {
    await copyFile(input.matterLogPath, paths.stagedLog);
  }
  let notesMigrated = 0;
  let waitsMigrated = 0;
  let migratedAssignmentIds = new Set<string>();
  const v7db = new Database(paths.sourceSnapshot, { readonly: true });
  try {
    if (hasLog) {
      const stagedIndexPath = join(input.workDir, "staged-matter-index.sqlite");
      const matters = readUnmergedMatters(
        NO_DELETIONS,
        paths.stagedLog,
        stagedIndexPath
      );
      const byId = new Map(matters.map((m) => [m.id, m]));
      notesMigrated = await migrateMatterNotesToLog(
        v7db,
        byId,
        paths.stagedLog
      );
      ({ migratedAssignmentIds, waitsMigrated } = migrateMatterWaitsToLog(
        v7db,
        byId,
        paths.stagedLog
      ));
    }
  } finally {
    v7db.close();
  }
  await materializeCleanV8Store(
    paths.sourceSnapshot,
    paths.stagedStore,
    migratedAssignmentIds
  );
  await rm(paths.sourceSnapshot, { force: true });
  verifySqliteHealthy(paths.stagedStore, STORE_VERSION);
  return { notesMigrated, waitsMigrated };
};

const commitStagedConversion = async (
  input: ConvertStoreV8Input,
  tx: TransactionState,
  hasLog: boolean
): Promise<void> => {
  const { checkpoint, matterLogPath, storePath, workDir } = input;
  const paths = workPathsOf(workDir);
  await snapshotSqlite(storePath, paths.backupStore);
  if (hasLog && matterLogPath !== undefined) {
    await copyFile(matterLogPath, paths.backupLog);
  }
  tx.stage = "backed_up";
  writeJson(paths.tx, tx);
  checkpoint?.("backed_up");

  await clearWalSidecars(storePath);
  await mkdir(dirname(storePath), { recursive: true });
  await rename(paths.stagedStore, storePath);
  if (hasLog && matterLogPath !== undefined) {
    await rename(paths.stagedLog, matterLogPath);
  }
  tx.stage = "swapped";
  writeJson(paths.tx, tx);
  checkpoint?.("swapped");

  verifySqliteHealthy(storePath, STORE_VERSION);
  tx.stage = "complete";
  writeJson(paths.tx, tx);
};

/**
 * Converts a v7 store (and optionally its Matter notes and active Matter waits into `matter-log.jsonl`) to a clean
 * `STORE_VERSION` (v8) store with exact schema parity against `openAgentServiceStore`.
 * Idempotent: returns `{ alreadyCurrent: true }` on a store already at `STORE_VERSION`.
 * Refuses any store that is neither `PRIOR_STORE_VERSION` (v7) nor `STORE_VERSION` (v8).
 */
const convertStoreV8 = async (
  input: ConvertStoreV8Input
): Promise<ConvertStoreV8Result> => {
  const { checkpoint, matterLogPath, storePath, workDir } = input;
  const paths = workPathsOf(workDir);
  if (!isThere(storePath)) {
    throw new Error(`Store not found: ${storePath}`);
  }
  await mkdir(workDir, { recursive: true });
  if (await recoverInterruptedV8Conversion(workDir)) {
    throw new Error(
      "Recovered interrupted v8 conversion. Inspect backup and re-run to convert."
    );
  }
  if (probeSourceVersion(storePath) === STORE_VERSION) {
    return {
      alreadyCurrent: true,
      notesMigrated: 0,
      version: STORE_VERSION,
      waitsMigrated: 0,
    };
  }
  const tx: TransactionState = { matterLogPath, stage: "staging", storePath };
  writeJson(paths.tx, tx);
  const hasLog = matterLogPath !== undefined && isThere(matterLogPath);
  const { notesMigrated, waitsMigrated } = await stageConversion(input, hasLog);
  checkpoint?.("staged");
  await commitStagedConversion(input, tx, hasLog);
  return {
    alreadyCurrent: false,
    notesMigrated,
    version: STORE_VERSION,
    waitsMigrated,
  };
};

export {
  type ConvertStoreV8Input,
  type ConvertStoreV8Result,
  convertStoreV8,
  PRIOR_STORE_VERSION,
  recoverInterruptedV8Conversion,
  schemaFingerprintOf,
};
