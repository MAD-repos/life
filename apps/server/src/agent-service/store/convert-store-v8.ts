import { Database } from "bun:sqlite";
import { copyFile, mkdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  isOldShape,
  STORE_VERSION,
  storeVersionOf,
} from "../../agent-service-reads/agent-service-shape";
import { clock } from "../../core/clock";
import { isThere, readJson, writeJson } from "../../core/files";
import { NO_DELETIONS } from "../../memory/corrections/deletions";
import { readUnmergedMatters } from "../../memory/matters/matter-index-reads";
import { appendMatterEvent } from "../../memory/matters/matter-writer";
import type { MatterNow } from "../../records/matter-event";

// Explicit, offline, one-time conversion from a pre-replacement v7 agent-service store + matter log to the clean v8
// Matter/agent epoch. Never runs automatically at app startup. Supports crash/interruption recovery via a staged
// transaction directory and deterministic `opId` idempotency for Matter working-document migration.

const PRIOR_STORE_VERSION = 7;

interface ConvertStoreV8Input {
  /** Optional test hook invoked at `"staged"`, `"backed_up"`, `"swapped"` to rehearse crash/interruption recovery. */
  checkpoint?: (stage: "staged" | "backed_up" | "swapped") => void;
  /** Path to `memory/matter-log.jsonl` (migrates non-empty Matter assignment notes into Matter `body`). */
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

interface WorkPaths {
  backupLog: string;
  backupStore: string;
  stagedLog: string;
  stagedStore: string;
  tx: string;
}

const workPathsOf = (workDir: string): WorkPaths => ({
  backupLog: join(workDir, "backup-matter-log.jsonl"),
  backupStore: join(workDir, "backup.sqlite"),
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

const migrateMatterNotesToLog = async (
  db: Database,
  stagedLogPath: string,
  stagedIndexPath: string
) => {
  const matters = readUnmergedMatters(
    NO_DELETIONS,
    stagedLogPath,
    stagedIndexPath
  );
  const eligible = selectEligibleNotesRows(
    db,
    new Map(matters.map((m) => [m.id, m]))
  );
  const texts = await Promise.all(
    eligible.map(({ row }) => readNotesText(row.notesPath))
  );
  const nonEmpty = eligible
    .map((entry, index) => ({ entry, raw: texts[index] ?? "" }))
    .filter(({ raw }) => raw.length > 0);
  let notesMigrated = 0;
  for (const { m, opId, parts } of groupUniqueMatterNotes(nonEmpty)) {
    const res = appendMatterEvent(
      {
        at: clock().toISOString(),
        body: parts.join("\n\n---\n\n"),
        by: "code",
        kind: "revised",
        matterId: m.id,
        opId,
        refs: [m.primary],
      },
      { file: stagedLogPath }
    );
    if ("isWritten" in res) {
      notesMigrated += 1;
    }
  }
  return notesMigrated;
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
  await snapshotSqlite(input.storePath, paths.stagedStore);
  if (hasLog && input.matterLogPath !== undefined) {
    await copyFile(input.matterLogPath, paths.stagedLog);
  }
  let notesMigrated = 0;
  const db = new Database(paths.stagedStore);
  try {
    if (hasLog) {
      notesMigrated = await migrateMatterNotesToLog(
        db,
        paths.stagedLog,
        join(input.workDir, "staged-matter-index.sqlite")
      );
    }
    db.run(`pragma user_version = ${STORE_VERSION}`);
    db.run("pragma journal_mode = delete");
  } finally {
    db.close();
  }
  await clearWalSidecars(paths.stagedStore);
  verifySqliteHealthy(paths.stagedStore, STORE_VERSION);
  return notesMigrated;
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
 * Converts a v7 store (and optionally its Matter assignment notes into `matter-log.jsonl`) to `STORE_VERSION` (v8).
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
    return { alreadyCurrent: true, notesMigrated: 0, version: STORE_VERSION };
  }
  const tx: TransactionState = { matterLogPath, stage: "staging", storePath };
  writeJson(paths.tx, tx);
  const hasLog = matterLogPath !== undefined && isThere(matterLogPath);
  const notesMigrated = await stageConversion(input, hasLog);
  checkpoint?.("staged");
  await commitStagedConversion(input, tx, hasLog);
  return { alreadyCurrent: false, notesMigrated, version: STORE_VERSION };
};

export {
  type ConvertStoreV8Input,
  type ConvertStoreV8Result,
  convertStoreV8,
  PRIOR_STORE_VERSION,
  recoverInterruptedV8Conversion,
};
