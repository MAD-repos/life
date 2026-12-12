import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  MigrationBlocker,
  MigrationReport,
  MigrationRoots,
} from "../core/final-migration-contract";
import { isObject, Settings } from "../core/settings";
import { openReadOnly } from "../core/sqlite";
import type { NamingFormat } from "./naming-migration-roots";
import {
  blockerOf,
  inspectRegularFile,
  mergeMigrationReports,
  migrationReportOf,
  modeBitsOf,
  NEW_AGENT_SERVICE_DIR,
  OLD_AGENT_SERVICE_DIR,
  ONE_COUNT,
  readLstat,
  renameDirNoClobber,
  renameFileNoClobber,
  writeFileAtomicWithMode,
  ZERO_COUNT,
} from "./naming-migration-roots";

const SETTINGS_STEP = "naming.n1.settings";
const STATE_STEP = "naming.n1.state";
const SETTINGS_FILE = "settings.json";
const OLD_DB = "desk.sqlite";
const NEW_DB = "agent-service.sqlite";
const V1_AGENT_SERVICE_KEY = "desk.key";
const NEW_KEY = "agent-service.key";
const OLD_DOORS = "doors";
const NEW_DOORS = "session-tool-credentials";
const JSON_INDENT = 2;
const SINGLE_LINK = 1;
const SQLITE_SIDECARS = ["-wal", "-shm", "-journal"] as const;
const LOCK_PATTERNS = [/\.lock$/u, /\.stale\.tmp$/u, /\.lock\.[^/]+\.tmp$/u];
const STATE_LOCKS = ["desk.lock", "agent-service.lock"] as const;
const utf8Fatal = new TextDecoder("utf-8", { fatal: true });

interface RowInspection {
  readonly format: NamingFormat;
  readonly report: MigrationReport;
}

const rowFail = (step: string, code: string): RowInspection => ({
  format: "neutral",
  report: migrationReportOf({}, blockerOf(step, code)),
});

const parseJsonObject = (text: string): Record<string, unknown> | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const isValidSettingsWithKey = (
  raw: Record<string, unknown>,
  key: "agentService" | "desk"
): boolean => {
  if (Settings.safeParse(raw).success) {
    return true;
  }
  const other = key === "desk" ? "agentService" : "desk";
  const rest = Object.fromEntries(
    Object.entries(raw).filter(([k]) => k !== key)
  );
  return Settings.safeParse({ ...rest, [other]: raw[key] }).success;
};

const classifySettings = (raw: Record<string, unknown>): RowInspection => {
  const hasOld = OLD_AGENT_SERVICE_DIR in raw;
  const hasNew = "agentService" in raw;
  if (hasOld && hasNew) {
    return rowFail(SETTINGS_STEP, "settings_mixed_keys");
  }
  if (hasOld) {
    const isOk = isValidSettingsWithKey(raw, "desk");
    return {
      format: "v1",
      report: migrationReportOf(
        { "n1.settings.renamed": isOk ? ONE_COUNT : ZERO_COUNT },
        isOk ? [] : blockerOf(SETTINGS_STEP, "settings_schema_invalid")
      ),
    };
  }
  const isOk = hasNew
    ? isValidSettingsWithKey(raw, "agentService")
    : Settings.safeParse(raw).success;
  return {
    format: hasNew ? "v2" : "neutral",
    report: migrationReportOf(
      { "n1.settings.renamed": ZERO_COUNT },
      isOk ? [] : blockerOf(SETTINGS_STEP, "settings_schema_invalid")
    ),
  };
};

const parseSettingsBytes = (bytes: Uint8Array): RowInspection => {
  let text: string;
  try {
    text = utf8Fatal.decode(bytes);
  } catch {
    return rowFail(SETTINGS_STEP, "invalid_utf8");
  }
  const raw = parseJsonObject(text);
  return raw === undefined
    ? rowFail(SETTINGS_STEP, "settings_malformed")
    : classifySettings(raw);
};

const inspectNamingSettings = async (
  roots: MigrationRoots,
  shouldCheckHardlinks: boolean
): Promise<RowInspection> => {
  const path = join(roots.state, SETTINGS_FILE);
  const file = await inspectRegularFile(
    path,
    SETTINGS_STEP,
    shouldCheckHardlinks
  );
  if (file.blockers.length > ZERO_COUNT) {
    return { format: "neutral", report: migrationReportOf({}, file.blockers) };
  }
  if (file.stat === undefined) {
    return {
      format: "absent",
      report: migrationReportOf({ "n1.settings.renamed": ZERO_COUNT }),
    };
  }
  return parseSettingsBytes(await readFile(path));
};

const stageNamingSettings = async (
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const path = join(staging.state, SETTINGS_FILE);
  const stat = await readLstat(path);
  if (stat === undefined) {
    return migrationReportOf({ "n1.settings.renamed": ZERO_COUNT });
  }
  const raw = parseJsonObject(utf8Fatal.decode(await readFile(path)));
  if (raw === undefined || !(OLD_AGENT_SERVICE_DIR in raw)) {
    return migrationReportOf({ "n1.settings.renamed": ZERO_COUNT });
  }
  const entries = Object.entries(raw).map(([k, v]): [string, unknown] =>
    k === OLD_AGENT_SERVICE_DIR ? ["agentService", v] : [k, v]
  );
  await writeFileAtomicWithMode(
    path,
    `${JSON.stringify(Object.fromEntries(entries), undefined, JSON_INDENT)}\n`,
    modeBitsOf(stat.mode)
  );
  return migrationReportOf({ "n1.settings.renamed": ONE_COUNT });
};

const verifyNamingSettings = async (
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const inspected = await inspectNamingSettings(staging, true);
  if (inspected.report.blockers.length > ZERO_COUNT) {
    return inspected.report;
  }
  return inspected.format === "v1"
    ? migrationReportOf({}, blockerOf(SETTINGS_STEP, "retired_settings_key"))
    : inspected.report;
};

const isSqliteIntegrityOk = (dbPath: string): boolean => {
  try {
    const sqlite = openReadOnly(dbPath);
    try {
      const rows = sqlite
        .query<Record<string, unknown>, []>("pragma integrity_check")
        .all();
      const first = rows[ZERO_COUNT];
      return (
        rows.length === ONE_COUNT &&
        first !== undefined &&
        Object.values(first)[ZERO_COUNT] === "ok"
      );
    } finally {
      sqlite.close();
    }
  } catch {
    return false;
  }
};

interface TreeScan {
  readonly blockers: MigrationBlocker[];
  readonly files: number;
}

const inspectTreeStat = async (
  full: string,
  stat: Awaited<ReturnType<typeof readLstat>>,
  shouldCheckHardlinks: boolean
): Promise<TreeScan> => {
  if (stat === undefined) {
    return { blockers: [], files: ZERO_COUNT };
  }
  if (stat.isSymbolicLink()) {
    return {
      blockers: blockerOf(STATE_STEP, "symlink_not_allowed"),
      files: ZERO_COUNT,
    };
  }
  if (stat.isDirectory()) {
    return await inspectTreeRecursive(full, shouldCheckHardlinks);
  }
  if (stat.isFile()) {
    const blockers =
      shouldCheckHardlinks && stat.nlink > SINGLE_LINK
        ? blockerOf(STATE_STEP, "hardlink_not_allowed")
        : [];
    return { blockers, files: ONE_COUNT };
  }
  return {
    blockers: blockerOf(STATE_STEP, "unsupported_file_type"),
    files: ZERO_COUNT,
  };
};

const inspectTreeRecursive = async (
  dirPath: string,
  shouldCheckHardlinks: boolean
): Promise<TreeScan> => {
  const entries = await readdir(dirPath);
  const scans = await Promise.all(
    entries.map(async (name: string): Promise<TreeScan> => {
      const full = join(dirPath, name);
      const scan = await inspectTreeStat(
        full,
        await readLstat(full),
        shouldCheckHardlinks
      );
      const hasLock = LOCK_PATTERNS.some((p: RegExp): boolean => p.test(name));
      return hasLock
        ? {
            blockers: [
              ...blockerOf(STATE_STEP, "lock_file_present"),
              ...scan.blockers,
            ],
            files: scan.files,
          }
        : scan;
    })
  );
  return {
    blockers: scans.flatMap((s: TreeScan) => s.blockers),
    files: scans.reduce(
      (n: number, s: TreeScan): number => n + s.files,
      ZERO_COUNT
    ),
  };
};

const checkDbAndSidecars = async (
  dirPath: string,
  dbName: string
): Promise<MigrationBlocker[]> => {
  const dbPath = join(dirPath, dbName);
  const [dbStat, sideStats] = await Promise.all([
    readLstat(dbPath),
    Promise.all(
      SQLITE_SIDECARS.map(async (s: string) => await readLstat(`${dbPath}${s}`))
    ),
  ]);
  const blockers = sideStats.some((s): boolean => s !== undefined)
    ? blockerOf(STATE_STEP, "sqlite_sidecar_present")
    : [];
  if (dbStat?.isFile() === true && !isSqliteIntegrityOk(dbPath)) {
    blockers.push({ code: "sqlite_corrupt", step: STATE_STEP });
  }
  return blockers;
};

const checkRenamedChildren = async (
  dirPath: string,
  isV1: boolean
): Promise<MigrationBlocker[]> => {
  const forbidden = isV1
    ? [NEW_DB, NEW_KEY, NEW_DOORS]
    : [OLD_DB, V1_AGENT_SERVICE_KEY, OLD_DOORS];
  const [forbiddenStats, doorsStat] = await Promise.all([
    Promise.all(
      forbidden.map(async (n: string) => await readLstat(join(dirPath, n)))
    ),
    readLstat(join(dirPath, isV1 ? OLD_DOORS : NEW_DOORS)),
  ]);
  const blockers = forbiddenStats.some((s): boolean => s !== undefined)
    ? blockerOf(STATE_STEP, isV1 ? "target_conflict" : "retired_state_entry")
    : [];
  if (doorsStat !== undefined && !doorsStat.isDirectory()) {
    blockers.push({ code: "doors_not_directory", step: STATE_STEP });
  }
  return blockers;
};

const inspectExistingStateDir = async (options: {
  readonly dirPath: string;
  readonly isV1: boolean;
  readonly rootLocks: readonly MigrationBlocker[];
  readonly shouldCheckHardlinks: boolean;
}): Promise<RowInspection> => {
  const [tree, children, dbBlockers] = await Promise.all([
    inspectTreeRecursive(options.dirPath, options.shouldCheckHardlinks),
    checkRenamedChildren(options.dirPath, options.isV1),
    checkDbAndSidecars(options.dirPath, options.isV1 ? OLD_DB : NEW_DB),
  ]);
  return {
    format: options.isV1 ? "v1" : "v2",
    report: migrationReportOf(
      {
        "n1.state.dir_renamed": options.isV1 ? ONE_COUNT : ZERO_COUNT,
        "n1.state.files_verified": tree.files,
      },
      [...options.rootLocks, ...tree.blockers, ...children, ...dbBlockers]
    ),
  };
};

const inspectNamingStateTree = async (
  roots: MigrationRoots,
  shouldCheckHardlinks: boolean
): Promise<RowInspection> => {
  const [v1Stat, newStat, lockStats] = await Promise.all([
    readLstat(join(roots.state, OLD_AGENT_SERVICE_DIR)),
    readLstat(join(roots.state, NEW_AGENT_SERVICE_DIR)),
    Promise.all(
      STATE_LOCKS.map(
        async (n: string) => await readLstat(join(roots.state, n))
      )
    ),
  ]);
  if (v1Stat?.isSymbolicLink() === true || newStat?.isSymbolicLink() === true) {
    return rowFail(STATE_STEP, "symlink_not_allowed");
  }
  if (v1Stat !== undefined && newStat !== undefined) {
    return rowFail(STATE_STEP, "mixed_state_dirs");
  }
  const rootLocks = lockStats.some((s): boolean => s !== undefined)
    ? blockerOf(STATE_STEP, "lock_file_present")
    : [];
  const active = v1Stat ?? newStat;
  if (active === undefined) {
    return { format: "absent", report: migrationReportOf({}, rootLocks) };
  }
  return active.isDirectory()
    ? await inspectExistingStateDir({
        dirPath: join(
          roots.state,
          v1Stat === undefined ? NEW_AGENT_SERVICE_DIR : OLD_AGENT_SERVICE_DIR
        ),
        isV1: v1Stat !== undefined,
        rootLocks,
        shouldCheckHardlinks,
      })
    : rowFail(STATE_STEP, "state_dir_not_directory");
};

const didRenameIfPresent = async (
  dir: string,
  v1Name: string,
  newName: string,
  isDir: boolean
): Promise<boolean> => {
  const src = join(dir, v1Name);
  if ((await readLstat(src)) === undefined) {
    return false;
  }
  const dst = join(dir, newName);
  await (isDir ? renameDirNoClobber(src, dst) : renameFileNoClobber(src, dst));
  return true;
};

const stageNamingStateTree = async (
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const v1Dir = join(staging.state, OLD_AGENT_SERVICE_DIR);
  const newDir = join(staging.state, NEW_AGENT_SERVICE_DIR);
  if ((await readLstat(v1Dir)) === undefined) {
    return migrationReportOf({ "n1.state.dir_renamed": ZERO_COUNT });
  }
  await renameDirNoClobber(v1Dir, newDir);
  const dbRenamed = await didRenameIfPresent(newDir, OLD_DB, NEW_DB, false);
  const keyRenamed = await didRenameIfPresent(
    newDir,
    V1_AGENT_SERVICE_KEY,
    NEW_KEY,
    false
  );
  const doorsRenamed = await didRenameIfPresent(
    newDir,
    OLD_DOORS,
    NEW_DOORS,
    true
  );
  return migrationReportOf({
    "n1.state.db_renamed": dbRenamed ? ONE_COUNT : ZERO_COUNT,
    "n1.state.dir_renamed": ONE_COUNT,
    "n1.state.doors_renamed": doorsRenamed ? ONE_COUNT : ZERO_COUNT,
    "n1.state.key_renamed": keyRenamed ? ONE_COUNT : ZERO_COUNT,
  });
};

const verifyNamingStateTree = async (
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const inspected = await inspectNamingStateTree(staging, true);
  if (inspected.report.blockers.length > ZERO_COUNT) {
    return inspected.report;
  }
  return inspected.format === "v1"
    ? migrationReportOf({}, blockerOf(STATE_STEP, "retired_state_dir_present"))
    : inspected.report;
};

const stageN1 = async (staging: MigrationRoots): Promise<MigrationReport> =>
  mergeMigrationReports([
    await stageNamingSettings(staging),
    await stageNamingStateTree(staging),
  ]);

export type { RowInspection };
export {
  inspectNamingSettings,
  inspectNamingStateTree,
  isSqliteIntegrityOk,
  stageN1,
  verifyNamingSettings,
  verifyNamingStateTree,
};
