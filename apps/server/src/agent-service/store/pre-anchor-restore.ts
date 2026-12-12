import { Database } from "bun:sqlite";
import {
  chmod,
  constants,
  copyFile,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  hasTable,
  isBeforeAgentServiceAnchors,
  isOldShape,
  STORE_VERSION,
  storeVersionOf,
} from "../../agent-service-reads/agent-service-shape";
import { sha256Hex, sha256Of } from "../../core/hash";
import { errorOf } from "../../core/log-line";
import { pathInside } from "../../core/path-inside";
import { APP_FOLDERS } from "../../core/platform";
import { isOpenMatter } from "../../memory/matters/matter-events";
import type { MatterNow } from "../../records/matter-event";
import { MatterEvent } from "../../records/matter-event";
import { inspectMigrationDirectory, readLstat } from "./migration-directory";
import type {
  AnchorResolutionIssue,
  MatterMergeIssue,
  RestoreEvidence,
  StoreStep,
} from "./store-step";
import {
  agentServiceAnchorsStep,
  buildVerifiedMatterRefIndex,
  projectRestoreMatterEvents,
  resolvePreAnchorAssignments,
  runStoreSteps,
  STORE_STEPS,
} from "./store-step";

const STEP_ID = "pre-anchor-restore";
const STORE_FILE = "desk.sqlite";
const PRIVATE_DIR_MODE = 0o700;
const SHA256_HEX = /^[0-9a-f]{64}$/iu;
const LINE_BREAK = /\r?\n/u;
const CORE_TABLES =
  "agent,anchor,assignment,cursor,event,turn,turn_input".split(",");
const SIDECARS = ["-wal", "-shm", "-journal"] as const;
const OPEN_ANCHORS_SQL =
  "select s.id as assignmentId, n.step as step from assignment s join anchor n on n.assignment_id = s.id where s.closed_at is null and s.matter_id is null and not exists (select 1 from anchor i where i.assignment_id = s.id and i.step like 'ins\\_%' escape '\\') order by s.id, n.rowid";
const OPEN_TURNS_SQL =
  "select t.id as turnId, t.assignment_id as assignmentId from turn t join assignment s on s.id = t.assignment_id where t.ended_at is null and s.closed_at is null and s.matter_id is null and exists (select 1 from anchor n where n.assignment_id = s.id) and not exists (select 1 from anchor i where i.assignment_id = s.id and i.step like 'ins\\_%' escape '\\') order by t.id";
const STAGED_ASG_SQL =
  "select coalesce(matter_id, '') as matterId, closed_at is not null as isClosed, coalesce(outcome, '') as outcome from assignment where id = ?";
const STAGED_TURN_SQL =
  "select ended_at is not null as isEnded, coalesce(outcome, '') as outcome from turn where id = ? and assignment_id = ?";

type Code =
  | "ambiguous_destination"
  | "conflicting_ref"
  | "dangling_merge"
  | "database_hash_mismatch"
  | "empty_historical_log"
  | "empty_target_log"
  | "hardlink_rejected"
  | "historical_log_hash_mismatch"
  | "invalid_manifest"
  | "invalid_staging_dir"
  | "invalid_store"
  | "invalid_store_shape"
  | "invalid_store_version"
  | "invalid_target_evidence"
  | "lost_destination"
  | "malformed_historical_log"
  | "malformed_target_log"
  | "merge_cycle"
  | "missing_historical_log"
  | "missing_store"
  | "missing_target_log"
  | "non_empty_staging_dir"
  | "sidecar_present"
  | "skipped_store_version"
  | "staging_overlaps_source"
  | "step_failed"
  | "symlink_rejected"
  | "target_log_hash_mismatch"
  | "unresolved_anchor";

interface VerifiedBackupArtifact {
  readonly path: string;
  readonly sha256: string;
}
interface PreAnchorBackupManifest {
  readonly backupId: string;
  readonly database: VerifiedBackupArtifact;
  readonly evidence: RestoreEvidence;
  readonly historicalMatterLog: VerifiedBackupArtifact;
}
type SurvivingTargetEvidence = VerifiedBackupArtifact & {
  readonly kind: "matter-log";
};
interface Resolved {
  readonly assignmentId: string;
  readonly matterId: string;
}
interface Blocker {
  readonly assignmentId?: string;
  readonly code: Code;
  readonly detail: string;
  readonly matterId?: string;
  readonly ref?: string;
  readonly stepId: string;
}
interface PreAnchorRestoreInspectInput {
  readonly backup: PreAnchorBackupManifest;
  readonly target: SurvivingTargetEvidence;
}
interface StagedPreAnchorRestoreInput extends PreAnchorRestoreInspectInput {
  readonly stagingDir: string;
}
interface Refusal {
  readonly blockers: readonly Blocker[];
  readonly ok: false;
}
type PreAnchorRestoreInspectResult =
  | {
      readonly targetVersion: number;
      readonly initialVersion: number;
      readonly ok: true;
      readonly resolvedAssignments: readonly Resolved[];
    }
  | Refusal;
type StagedPreAnchorRestoreResult =
  | {
      readonly initialVersion: number;
      readonly ok: true;
      readonly resolvedAssignments: readonly Resolved[];
      readonly stagedStorePath: string;
      readonly stagedStoreSha256: string;
      readonly version: number;
    }
  | Refusal;

type RefMap = ReadonlyMap<string, ReadonlySet<string>>;
type IdSet = ReadonlySet<string>;
interface OpenTurn {
  readonly assignmentId: string;
  readonly turnId: number;
}
interface StoreCheck {
  blockers: Blocker[];
  initialVersion: number;
  openTurns: OpenTurn[];
  resolvedAssignments: Resolved[];
}
interface Verified {
  readonly databaseSha256: string;
  readonly initialVersion: number;
  readonly openTurns: readonly OpenTurn[];
  readonly resolvedAssignments: readonly Resolved[];
  readonly sourceDev: number;
  readonly sourceIno: number;
  readonly verifiedMatterOf: ReadonlyMap<string, string>;
}
type Outcome = Refusal | { readonly data: Verified; readonly ok: true };

const err = (
  code: Code,
  detail: string,
  extra?: Partial<Omit<Blocker, "code" | "detail">>
): Blocker => ({ code, detail, stepId: STEP_ID, ...extra });
const isNonEmpty = (v: string): boolean => v.trim().length > 0;
const mergeBlockers = (issues: readonly MatterMergeIssue[]): Blocker[] =>
  issues.map(
    (i: MatterMergeIssue): Blocker =>
      err(i.code, `Merge issue: ${i.code}`, {
        matterId: i.matterId,
        ref: i.ref,
      })
  );
const realpathFor = async (p: string): Promise<string> => {
  if ((await readLstat(p)) !== undefined) {
    return realpath(p);
  }
  const parent = dirname(p);
  return parent === p ? p : join(await realpathFor(parent), basename(p));
};
const isPathOverlap = (a: string, b: string): boolean =>
  pathInside(a, b) !== null || pathInside(b, a) !== null;
const withReadOnly = <T>(
  p: string,
  read: (db: Database) => T,
  onErr: () => T
): T => {
  let db: Database | undefined;
  try {
    db = new Database(p, { readonly: true });
    return read(db);
  } catch {
    return onErr();
  } finally {
    db?.close();
  }
};

const checkNoSidecars = async (dbPath: string): Promise<Blocker[]> =>
  (
    await Promise.all(
      SIDECARS.map(async (s: string): Promise<Blocker[]> => {
        const info = await readLstat(`${dbPath}${s}`);
        if (info === undefined) {
          return [];
        }
        return [
          err(
            info.isSymbolicLink() ? "symlink_rejected" : "sidecar_present",
            `Sidecar ${s}`
          ),
        ];
      })
    )
  ).flat();

const checkUnlinkedFile = async (
  p: string,
  missing: "missing_historical_log" | "missing_store" | "missing_target_log"
): Promise<{ blockers: Blocker[]; dev: number; ino: number }> => {
  const info = await readLstat(p);
  if (info === undefined) {
    return { blockers: [err(missing, "File missing")], dev: 0, ino: 0 };
  }
  if (info.isSymbolicLink()) {
    return {
      blockers: [err("symlink_rejected", "Symlink rejected")],
      dev: 0,
      ino: 0,
    };
  }
  if (!info.isFile()) {
    return { blockers: [err(missing, "Not a regular file")], dev: 0, ino: 0 };
  }
  return info.nlink > 1
    ? {
        blockers: [err("hardlink_rejected", "Hardlink rejected")],
        dev: 0,
        ino: 0,
      }
    : { blockers: [], dev: info.dev, ino: info.ino };
};

const validateShape = (
  input: PreAnchorRestoreInspectInput
): { blockers: Blocker[] } => {
  const { backup: b, target: t } = input;
  const isM =
    isNonEmpty(b.backupId) &&
    isNonEmpty(b.database.path) &&
    SHA256_HEX.test(b.database.sha256) &&
    isNonEmpty(b.historicalMatterLog.path) &&
    SHA256_HEX.test(b.historicalMatterLog.sha256);
  const isT =
    t.kind === "matter-log" && isNonEmpty(t.path) && SHA256_HEX.test(t.sha256);
  return {
    blockers: [
      ...(isM ? [] : [err("invalid_manifest", "Invalid backup manifest")]),
      ...(isT
        ? []
        : [err("invalid_target_evidence", "Invalid target evidence")]),
    ],
  };
};

const checkStagingIsolation = async (
  input: StagedPreAnchorRestoreInput
): Promise<Blocker[]> => {
  const stagedReal = await realpathFor(input.stagingDir);
  const installed = await Promise.all(
    Object.values(APP_FOLDERS).map(realpathFor)
  );
  if (
    installed.some((root: string): boolean => isPathOverlap(stagedReal, root))
  ) {
    return [err("invalid_staging_dir", "Staging dir resolves to app state")];
  }
  const srcDirs = [
    dirname(input.backup.database.path),
    dirname(input.backup.historicalMatterLog.path),
    dirname(input.target.path),
  ];
  const srcReals = await Promise.all(srcDirs.map(realpathFor));
  return srcReals.some((s: string): boolean => isPathOverlap(stagedReal, s))
    ? [err("staging_overlaps_source", "Staging dir overlaps source")]
    : [];
};

const directoryBlocker = async (
  path: string,
  fallback: Code
): Promise<Blocker | undefined> => {
  const [issue] = await inspectMigrationDirectory(path, "B1");
  if (!issue) {
    return undefined;
  }
  const code =
    issue.code === "symlink_not_allowed" ? "symlink_rejected" : fallback;
  return err(code, "Invalid restore directory");
};

const validateFreshStagingDir = async (
  input: StagedPreAnchorRestoreInput
): Promise<Blocker[]> => {
  const problem = await directoryBlocker(
    input.stagingDir,
    "invalid_staging_dir"
  );
  if (problem) {
    return [problem];
  }
  const info = await readLstat(input.stagingDir);
  const iso = await checkStagingIsolation(input);
  if (iso.length > 0) {
    return iso;
  }
  return info !== undefined && (await readdir(input.stagingDir)).length > 0
    ? [err("non_empty_staging_dir", "Staging dir must be empty")]
    : [];
};

const verifyDbFile = async (
  a: VerifiedBackupArtifact
): Promise<{
  blockers: Blocker[];
  dev: number;
  ino: number;
  sha256: string;
}> => {
  const sha256 = a.sha256.toLowerCase();
  const [f, sidecars] = await Promise.all([
    checkUnlinkedFile(a.path, "missing_store"),
    checkNoSidecars(a.path),
  ]);
  if (f.blockers.length > 0 || sidecars.length > 0) {
    return { blockers: [...f.blockers, ...sidecars], dev: 0, ino: 0, sha256 };
  }
  const isOk = (await sha256Of(a.path)) === sha256;
  return {
    blockers: isOk
      ? []
      : [err("database_hash_mismatch", "Store hash mismatch")],
    dev: f.dev,
    ino: f.ino,
    sha256,
  };
};

const parseLogBytes = (
  bytes: Uint8Array,
  kind: "historical" | "target",
  evidence: RestoreEvidence
): { blockers: Blocker[]; matters: readonly MatterNow[] } => {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return {
      blockers: [err(`malformed_${kind}_log`, "Invalid UTF-8")],
      matters: [],
    };
  }
  const lines = text.split(LINE_BREAK).filter(isNonEmpty);
  if (lines.length === 0) {
    return {
      blockers: [err(`empty_${kind}_log`, "Matter log is empty")],
      matters: [],
    };
  }
  const valid = lines
    .map((line: string): MatterEvent | undefined => {
      try {
        const p = MatterEvent.safeParse(JSON.parse(line));
        return p.success ? p.data : undefined;
      } catch {
        return undefined;
      }
    })
    .filter((e: MatterEvent | undefined): e is MatterEvent => e !== undefined);
  return valid.length === lines.length
    ? { blockers: [], matters: projectRestoreMatterEvents(valid, evidence) }
    : {
        blockers: [err(`malformed_${kind}_log`, "Malformed matter log")],
        matters: [],
      };
};

const readVerifiedLog = async (
  a: VerifiedBackupArtifact,
  kind: "historical" | "target",
  evidence: RestoreEvidence
): Promise<{ blockers: Blocker[]; matters: readonly MatterNow[] }> => {
  const f = await checkUnlinkedFile(a.path, `missing_${kind}_log`);
  if (f.blockers.length > 0) {
    return { blockers: f.blockers, matters: [] };
  }
  const bytes = await readFile(a.path);
  return sha256Hex(bytes) === a.sha256.toLowerCase()
    ? parseLogBytes(bytes, kind, evidence)
    : {
        blockers: [err(`${kind}_log_hash_mismatch`, "Log hash mismatch")],
        matters: [],
      };
};

const resolveTargets = async (
  target: SurvivingTargetEvidence,
  evidence: RestoreEvidence
): Promise<{ blockers: Blocker[]; survivingIds: IdSet }> => {
  const loaded = await readVerifiedLog(target, "target", evidence);
  if (loaded.blockers.length > 0) {
    return { blockers: loaded.blockers, survivingIds: new Set<string>() };
  }
  const graph = buildVerifiedMatterRefIndex(loaded.matters);
  return {
    blockers: mergeBlockers(graph.issues),
    survivingIds: new Set<string>(
      loaded.matters.filter(isOpenMatter).map((m: MatterNow): string => m.id)
    ),
  };
};

const skippedBlockers = (db: Database, stamped: number): Blocker[] => [
  ...STORE_STEPS.slice(0, stamped)
    .filter((step: StoreStep): boolean => step.isBefore(db))
    .map(
      (step: StoreStep): Blocker =>
        err("skipped_store_version", "Skipped step", { stepId: step.id })
    ),
  ...(stamped === STORE_VERSION && isOldShape(db, true)
    ? [err("invalid_store_shape", "Store shape mismatches schema")]
    : []),
];

const anchorBlockers = (issues: readonly AnchorResolutionIssue[]): Blocker[] =>
  issues.map(
    (i: AnchorResolutionIssue): Blocker =>
      err(i.code, `Anchor resolution failed: ${i.code}`, {
        assignmentId: i.assignmentId,
        ...(i.matterId === undefined ? {} : { matterId: i.matterId }),
        ...(i.ref === undefined ? {} : { ref: i.ref }),
      })
  );

const validateVersion = (db: Database, ver: number): Blocker[] => {
  if (!Number.isInteger(ver) || ver < 0 || ver > STORE_VERSION) {
    return [err("invalid_store_version", `Invalid store version ${ver}`)];
  }
  return skippedBlockers(db, ver);
};

const failStore = (blockers: Blocker[], initialVersion = 0): StoreCheck => ({
  blockers,
  initialVersion,
  openTurns: [],
  resolvedAssignments: [],
});

const inspectOpenStore = (
  db: Database,
  byRef: RefMap,
  survivingIds: IdSet
): StoreCheck => {
  const ver = storeVersionOf(db);
  const preBlockers = CORE_TABLES.every((t: string): boolean => hasTable(db, t))
    ? validateVersion(db, ver)
    : [err("invalid_store", "Store missing core tables")];
  if (preBlockers.length > 0) {
    return failStore(preBlockers, ver);
  }
  const anchors = db
    .query<{ assignmentId: string; step: string }, []>(OPEN_ANCHORS_SQL)
    .all();
  if (!(ver === 0 && isBeforeAgentServiceAnchors(db))) {
    const code = ver > 0 ? "skipped_store_version" : "invalid_store_shape";
    return failStore(
      anchors.length > 0 ? [err(code, "Unmapped anchors")] : [],
      ver
    );
  }
  const { issues, resolvedAssignments } = resolvePreAnchorAssignments(
    anchors,
    byRef,
    survivingIds
  );
  return {
    blockers: anchorBlockers(issues),
    initialVersion: ver,
    openTurns: db.query<OpenTurn, []>(OPEN_TURNS_SQL).all(),
    resolvedAssignments,
  };
};

const inspectVerifiedInputs = async (
  input: PreAnchorRestoreInspectInput
): Promise<Outcome> => {
  const [dbCheck, histLog, targetCheck] = await Promise.all([
    verifyDbFile(input.backup.database),
    readVerifiedLog(
      input.backup.historicalMatterLog,
      "historical",
      input.backup.evidence
    ),
    resolveTargets(input.target, input.backup.evidence),
  ]);
  const graph =
    histLog.blockers.length === 0
      ? buildVerifiedMatterRefIndex(histLog.matters)
      : { byRef: new Map<string, Set<string>>(), issues: [] };
  const blockers = [
    ...dbCheck.blockers,
    ...histLog.blockers,
    ...targetCheck.blockers,
    ...mergeBlockers(graph.issues),
  ];
  if (blockers.length > 0) {
    return { blockers, ok: false };
  }
  const storeCheck = withReadOnly(
    input.backup.database.path,
    (db: Database): StoreCheck =>
      inspectOpenStore(db, graph.byRef, targetCheck.survivingIds),
    (): StoreCheck =>
      failStore([err("invalid_store", "Backup store unreadable or corrupt")])
  );
  if (storeCheck.blockers.length > 0) {
    return { blockers: storeCheck.blockers, ok: false };
  }
  const verifiedMatterOf = new Map<string, string>(
    [...graph.byRef.entries()].flatMap(
      ([ref, dests]: [string, ReadonlySet<string>]): [string, string][] => {
        const [only] = dests;
        return dests.size === 1 && only !== undefined ? [[ref, only]] : [];
      }
    )
  );
  return {
    data: {
      databaseSha256: dbCheck.sha256,
      initialVersion: storeCheck.initialVersion,
      openTurns: storeCheck.openTurns,
      resolvedAssignments: storeCheck.resolvedAssignments,
      sourceDev: dbCheck.dev,
      sourceIno: dbCheck.ino,
      verifiedMatterOf,
    },
    ok: true,
  };
};

const runInspection = async (
  input: PreAnchorRestoreInspectInput
): Promise<Outcome> => {
  const shape = validateShape(input);
  if (shape.blockers.length > 0) {
    return { blockers: shape.blockers, ok: false };
  }
  const files = [
    input.backup.database,
    input.backup.historicalMatterLog,
    input.target,
  ];
  const problems = await Promise.all(
    files.map(({ path }) => directoryBlocker(dirname(path), "invalid_manifest"))
  );
  const blockers = problems.filter((issue) => issue !== undefined);
  if (blockers.length > 0) {
    return { blockers, ok: false };
  }
  return inspectVerifiedInputs(input);
};

const checkStagedFile = async (
  stagedPath: string,
  insp: Verified
): Promise<{ blockers: Blocker[]; sha256: string }> => {
  const [f, sidecars, sha256] = await Promise.all([
    checkUnlinkedFile(stagedPath, "missing_store"),
    checkNoSidecars(stagedPath),
    sha256Of(stagedPath),
  ]);
  const isSameInode = f.dev === insp.sourceDev && f.ino === insp.sourceIno;
  return {
    blockers: [
      ...f.blockers,
      ...sidecars,
      ...(isSameInode
        ? [err("hardlink_rejected", "Staged store shares source inode")]
        : []),
    ],
    sha256,
  };
};

const copyExclusivelyAndVerify = async (
  sourcePath: string,
  stagedPath: string,
  insp: Verified
): Promise<Blocker[]> => {
  const dir = dirname(stagedPath);
  await mkdir(dir, { mode: PRIVATE_DIR_MODE, recursive: true });
  await chmod(dir, PRIVATE_DIR_MODE);
  await copyFile(sourcePath, stagedPath, constants.COPYFILE_EXCL);
  const checked = await checkStagedFile(stagedPath, insp);
  return [
    ...checked.blockers,
    ...(checked.sha256 === insp.databaseSha256
      ? []
      : [err("database_hash_mismatch", "Copied store hash mismatch")]),
  ];
};

const checkpointJournal = (stagedPath: string): void => {
  const db = new Database(stagedPath);
  try {
    const [checkpoint] = db.query("pragma wal_checkpoint(truncate)").values();
    if (
      checkpoint?.[0] !== 0 ||
      db.query("pragma journal_mode = delete").values()[0]?.[0] !== "delete"
    ) {
      throw new Error("Staged database is not sealed");
    }
  } finally {
    db.close();
  }
};

const runStepsAndFinalize = async (
  stagedPath: string,
  stagingDir: string,
  insp: Verified
): Promise<Blocker | undefined> => {
  try {
    runStoreSteps(stagedPath, stagingDir, [
      agentServiceAnchorsStep(insp.verifiedMatterOf),
      ...STORE_STEPS.slice(1),
    ]);
    checkpointJournal(stagedPath);
    // SQLite can leave a shared-memory index after switching to DELETE. Never discard a WAL or journal.
    await rm(`${stagedPath}-shm`, { force: true });
    return undefined;
  } catch (error) {
    return err("step_failed", errorOf(error).error);
  }
};

const verifyStagedRows = (db: Database, insp: Verified): Blocker[] => [
  ...insp.resolvedAssignments.flatMap((item: Resolved): Blocker[] => {
    const [r] = db
      .query<{ isClosed: number; matterId: string; outcome: string }, [string]>(
        STAGED_ASG_SQL
      )
      .all(item.assignmentId);
    return r !== undefined &&
      r.matterId === item.matterId &&
      r.isClosed === 0 &&
      r.outcome.length === 0
      ? []
      : [err("invalid_store_shape", "Staged assignment mismatch", item)];
  }),
  ...insp.openTurns.flatMap((turn: OpenTurn): Blocker[] => {
    const [r] = db
      .query<{ isEnded: number; outcome: string }, [number, string]>(
        STAGED_TURN_SQL
      )
      .all(turn.turnId, turn.assignmentId);
    return r !== undefined && r.isEnded === 0 && r.outcome.length === 0
      ? []
      : [
          err("invalid_store_shape", "Staged open turn ended", {
            assignmentId: turn.assignmentId,
          }),
        ];
  }),
];

const verifyFinalStaged = async (
  src: string,
  staged: string,
  insp: Verified
): Promise<{ blockers: Blocker[]; sha256: string }> => {
  const [checked, srcSha] = await Promise.all([
    checkStagedFile(staged, insp),
    sha256Of(src),
  ]);
  const dbBlockers = withReadOnly(
    staged,
    (db: Database): Blocker[] => {
      const v = storeVersionOf(db);
      return v === STORE_VERSION
        ? [...skippedBlockers(db, v), ...verifyStagedRows(db, insp)]
        : [
            err(
              "skipped_store_version",
              `Staged version ${v} != ${STORE_VERSION}`
            ),
          ];
    },
    (): Blocker[] => [err("invalid_store", "Staged store unreadable")]
  );
  const srcErr =
    srcSha === insp.databaseSha256
      ? []
      : [err("database_hash_mismatch", "Source store changed")];
  return {
    blockers: [...checked.blockers, ...srcErr, ...dbBlockers],
    sha256: checked.sha256,
  };
};

const runAndVerifyStaged = async (
  input: StagedPreAnchorRestoreInput,
  insp: Verified
): Promise<StagedPreAnchorRestoreResult> => {
  const staged = join(input.stagingDir, STORE_FILE);
  const copyErr = await copyExclusivelyAndVerify(
    input.backup.database.path,
    staged,
    insp
  );
  if (copyErr.length > 0) {
    return { blockers: copyErr, ok: false };
  }
  const stepErr = await runStepsAndFinalize(staged, input.stagingDir, insp);
  if (stepErr !== undefined) {
    return { blockers: [stepErr], ok: false };
  }
  const fin = await verifyFinalStaged(input.backup.database.path, staged, insp);
  return fin.blockers.length > 0
    ? { blockers: fin.blockers, ok: false }
    : {
        initialVersion: insp.initialVersion,
        ok: true,
        resolvedAssignments: insp.resolvedAssignments,
        stagedStorePath: staged,
        stagedStoreSha256: fin.sha256,
        version: STORE_VERSION,
      };
};

/** Read-only preflight inspection for a pre-anchor store restore without writing anything. */
const inspectPreAnchorStoreRestore = async (
  input: PreAnchorRestoreInspectInput
): Promise<PreAnchorRestoreInspectResult> => {
  const res = await runInspection(input);
  if (!res.ok) {
    return { blockers: res.blockers, ok: false };
  }
  const { initialVersion, resolvedAssignments } = res.data;
  return {
    initialVersion,
    ok: true,
    resolvedAssignments,
    targetVersion: STORE_VERSION,
  };
};

/** Stages a verified pre-anchor restore in an exclusive empty private directory using the real store step runner. */
const stagePreAnchorStoreRestore = async (
  input: StagedPreAnchorRestoreInput
): Promise<StagedPreAnchorRestoreResult> => {
  const inspected = await runInspection(input);
  if (!inspected.ok) {
    return inspected;
  }
  const blockers = await validateFreshStagingDir(input);
  return blockers.length > 0
    ? { blockers, ok: false }
    : runAndVerifyStaged(input, inspected.data);
};

export type {
  PreAnchorRestoreInspectResult,
  StagedPreAnchorRestoreInput,
  StagedPreAnchorRestoreResult,
};
export { inspectPreAnchorStoreRestore, stagePreAnchorStoreRestore };
