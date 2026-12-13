import { chmod, readFile, rm, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import type {
  MigrationBlocker,
  MigrationReport,
  MigrationRoots,
} from "../core/final-migration-contract";
import { isObject } from "../core/settings";
import { openReadOnly, openWritable } from "../core/sqlite";
import {
  Stored,
  SubmittedRequestEvent,
} from "../memory/owner-requests/submitted-request-events";
import { LEDGER, OWNER_REQUESTS } from "../memory/store/memory-paths";
import { LedgerEntry } from "../records/ledger-entry";
import type { NamingFormat } from "./naming-migration-roots";
import {
  blockerOf,
  mergeMigrationReports,
  migrationReportOf,
  modeBitsOf,
  NEW_ACTOR_ID,
  OLD_ACTOR_ID,
  renameFileNoClobber,
  writeFileAtomicWithMode,
  writeTempFileWithMode,
  ZERO_COUNT,
} from "./naming-migration-roots";
import type { RowInspection } from "./naming-migration-state";
import { isSqliteIntegrityOk } from "./naming-migration-state";
import {
  inspectMigrationDirectory,
  inspectRegularFile,
  readLstat,
} from "./store/migration-directory";

const REQUESTS_STEP = "naming.n3.requests_for_owner";
const LEDGER_STEP = "naming.n3.ledger";
const CHAT_STEP = "naming.n4.chat_changes";
const V1_REQUESTS_FILENAME = "decisions.jsonl";
const LEDGER_FILENAME = basename(LEDGER);
const MEMORY_DIR = "memory";

const NEW_REQUESTS = basename(OWNER_REQUESTS);

const CHAT_FILE = "chat-changes.sqlite";
const SIDECARS = ["-wal", "-shm", "-journal"] as const;
const REACH_COLS = ["source", "state", "why", "reads"] as const;
const V1_STATES = new Set(["ready", "connecting", "ok", "down", "signed_out"]);
const V2_STATES = new Set([
  "ready",
  "connecting",
  "unknown",
  "down",
  "signed_out",
]);
const SCHEMA_V1 = 1;
const SCHEMA_V2 = 2;
const SCHEMA_V3 = 3;
const NEWLINE_BYTE = 0x0a;
const LAST_INDEX = -1;
const SQLITE_BUSY_MS = 5000;
const utf8Fatal = new TextDecoder("utf-8", { fatal: true });

interface LineResult {
  readonly blocker?: MigrationBlocker;
  readonly isRewritten: boolean;
  readonly outputLine: string;
}

interface JsonlPlan {
  readonly blockers: MigrationBlocker[];
  readonly lines: string[];
  readonly mode: number;
  readonly originalLines: string[];
  readonly rewritten: number;
  readonly total: number;
}

type DecodedJsonl =
  | { readonly blockers: MigrationBlocker[] }
  | { readonly lines: string[]; readonly mode: number };

const decodeJsonlBytes = (
  bytes: Buffer,
  mode: number,
  step: string
): DecodedJsonl => {
  if (bytes.length === ZERO_COUNT) {
    return { lines: [], mode };
  }
  if (bytes.at(LAST_INDEX) !== NEWLINE_BYTE) {
    return { blockers: blockerOf(step, "jsonl_torn_tail") };
  }
  try {
    return {
      lines: utf8Fatal.decode(bytes).slice(ZERO_COUNT, LAST_INDEX).split("\n"),
      mode,
    };
  } catch {
    return { blockers: blockerOf(step, "invalid_utf8") };
  }
};

const parseObjectLine = (line: string): Record<string, unknown> | undefined => {
  try {
    const parsed: unknown = JSON.parse(line);
    return isObject(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const lineError = (line: string, step: string, code: string): LineResult => ({
  blocker: { code, step },
  isRewritten: false,
  outputLine: line,
});

const rewriteActorLine = (options: {
  readonly actor: unknown;
  readonly line: string;
  readonly mode: "v1" | "v2" | "unknown";
  readonly rewrite: () => string;
  readonly step: string;
}): LineResult => {
  if (options.mode === "v1" && options.actor === NEW_ACTOR_ID) {
    return lineError(options.line, options.step, "reserved_name_collision");
  }
  if (options.actor !== OLD_ACTOR_ID) {
    return { isRewritten: false, outputLine: options.line };
  }
  return options.mode === "v2"
    ? lineError(options.line, options.step, "retired_actor_present")
    : { isRewritten: true, outputLine: options.rewrite() };
};

const evaluateV3Request = (
  line: string,
  raw: Record<string, unknown>,
  mode: "v1" | "v2"
): LineResult => {
  const parsed = SubmittedRequestEvent.safeParse(raw);
  if (!parsed.success) {
    return lineError(line, REQUESTS_STEP, "jsonl_malformed");
  }
  if (parsed.data.kind !== "asked") {
    return { isRewritten: false, outputLine: line };
  }
  return rewriteActorLine({
    actor: parsed.data.asker,
    line,
    mode,
    rewrite: () => JSON.stringify({ ...raw, asker: NEW_ACTOR_ID }),
    step: REQUESTS_STEP,
  });
};

const evaluateRequestLine = (line: string, mode: "v1" | "v2"): LineResult => {
  const raw = parseObjectLine(line);
  if (raw === undefined) {
    return lineError(line, REQUESTS_STEP, "jsonl_malformed");
  }
  const ver = raw.schemaVersion;
  if (ver === SCHEMA_V1 || ver === SCHEMA_V2) {
    return Stored.safeParse(raw).success
      ? { isRewritten: false, outputLine: line }
      : lineError(line, REQUESTS_STEP, "jsonl_malformed");
  }
  return ver === SCHEMA_V3
    ? evaluateV3Request(line, raw, mode)
    : lineError(line, REQUESTS_STEP, "unknown_schema_version");
};

const inspectJsonlFile = async (options: {
  readonly evalLine: (line: string) => LineResult;
  readonly path: string;
  readonly shouldCheckHardlinks: boolean;
  readonly step: string;
}): Promise<{
  readonly blockers: MigrationBlocker[];
  readonly plan?: JsonlPlan;
}> => {
  const file = await inspectRegularFile(
    options.path,
    options.step,
    options.shouldCheckHardlinks
  );
  if (file.blockers.length > ZERO_COUNT || file.stat === undefined) {
    return { blockers: file.blockers };
  }
  const loaded = decodeJsonlBytes(
    await readFile(options.path),
    modeBitsOf(file.stat.mode),
    options.step
  );
  if ("blockers" in loaded) {
    return { blockers: loaded.blockers };
  }
  const results = loaded.lines.map(
    (line: string): LineResult =>
      line.length === ZERO_COUNT
        ? { isRewritten: false, outputLine: line }
        : options.evalLine(line)
  );
  const blockers = results
    .map((r: LineResult) => r.blocker)
    .filter((b): b is MigrationBlocker => b !== undefined);
  return {
    blockers,
    plan: {
      blockers,
      lines: results.map((r: LineResult): string => r.outputLine),
      mode: loaded.mode,
      originalLines: loaded.lines,
      rewritten: results.filter((r: LineResult): boolean => r.isRewritten)
        .length,
      total: loaded.lines.filter((l: string): boolean => l.length > ZERO_COUNT)
        .length,
    },
  };
};

const historicalRequestCounts = (
  lines: readonly string[]
): Record<string, number> => {
  const counts = {
    "b5.preV3": 0,
    "b5.follow": 0,
    "b5.project": 0,
    "b5.inferredRoles": 0,
  };
  const count = (line: string): void => {
    const raw = parseObjectLine(line);
    if (raw === undefined) {
      return;
    }
    counts["b5.preV3"] += Number(
      raw.schemaVersion === SCHEMA_V1 || raw.schemaVersion === SCHEMA_V2
    );
    counts["b5.follow"] += Number(Object.hasOwn(raw, "follow"));
    counts["b5.project"] += Number(Object.hasOwn(raw, "project"));
    if (Array.isArray(raw.plan) && Array.isArray(raw.options)) {
      counts["b5.inferredRoles"] += raw.options.filter(
        (o: unknown): boolean =>
          isObject(o) &&
          typeof o.id === "string" &&
          o.role === undefined &&
          (o.id === "start" || o.id === "decline")
      ).length;
    }
  };
  for (const line of lines) {
    count(line);
  }
  return counts;
};

const inspectRequestsPaths = async (
  memDir: string,
  shouldCheckHardlinks: boolean
): Promise<RowInspection & { readonly plan?: JsonlPlan }> => {
  const v1Path = join(memDir, V1_REQUESTS_FILENAME);
  const newPath = join(memDir, NEW_REQUESTS);
  const [v1Stat, newStat] = await Promise.all([
    readLstat(v1Path),
    readLstat(newPath),
  ]);
  if (v1Stat !== undefined && newStat !== undefined) {
    return {
      format: "neutral",
      report: migrationReportOf(
        {},
        blockerOf(REQUESTS_STEP, "mixed_requests_files")
      ),
    };
  }
  if (v1Stat === undefined && newStat === undefined) {
    return { format: "absent", report: migrationReportOf() };
  }
  const activeFormat: NamingFormat = v1Stat === undefined ? "v2" : "v1";
  const { blockers, plan } = await inspectJsonlFile({
    evalLine: (line: string) => evaluateRequestLine(line, activeFormat),
    path: v1Stat === undefined ? newPath : v1Path,
    shouldCheckHardlinks,
    step: REQUESTS_STEP,
  });
  return {
    format: plan === undefined ? "neutral" : activeFormat,
    plan,
    report: migrationReportOf(
      plan === undefined
        ? {}
        : {
            ...historicalRequestCounts(plan.originalLines),
            "n3.requests.rewritten": plan.rewritten,
            "n3.requests.total": plan.total,
          },
      blockers
    ),
  };
};

const inspectNamingRequests = async (
  roots: MigrationRoots,
  shouldCheckHardlinks: boolean
): Promise<RowInspection & { readonly plan?: JsonlPlan }> => {
  const dirBlockers = await inspectMigrationDirectory(
    join(roots.ownerData, MEMORY_DIR),
    REQUESTS_STEP
  );
  return dirBlockers.length > ZERO_COUNT
    ? { format: "neutral", report: migrationReportOf({}, dirBlockers) }
    : await inspectRequestsPaths(
        join(roots.ownerData, MEMORY_DIR),
        shouldCheckHardlinks
      );
};

const serializeLines = (lines: readonly string[]): string =>
  lines.length === ZERO_COUNT ? "" : `${lines.join("\n")}\n`;

const stageNamingRequests = async (
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const memDir = join(staging.ownerData, MEMORY_DIR);
  const inspected = await inspectNamingRequests(staging, true);
  if (inspected.format !== "v1" || inspected.plan === undefined) {
    return migrationReportOf({ "n3.requests.rewritten": ZERO_COUNT });
  }
  const tempPath = await writeTempFileWithMode(
    memDir,
    serializeLines(inspected.plan.lines),
    inspected.plan.mode
  );
  await renameFileNoClobber(tempPath, join(memDir, NEW_REQUESTS)).catch(
    async (error: unknown): Promise<never> => {
      await rm(tempPath, { force: true });
      throw error;
    }
  );
  await unlink(join(memDir, V1_REQUESTS_FILENAME));
  return inspected.report;
};

const verifyNamingRequests = async (
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const inspected = await inspectNamingRequests(staging, true);
  if (inspected.report.blockers.length > ZERO_COUNT) {
    return inspected.report;
  }
  return inspected.format === "v1"
    ? migrationReportOf(
        {},
        blockerOf(REQUESTS_STEP, "retired_requests_file_present")
      )
    : inspected.report;
};

// The captured card is evidence. Only its envelope key changes.
const isComplaintForActor = (value: unknown, actor: unknown): boolean => {
  if (!isObject(value)) {
    return false;
  }
  const hasDecisionKey = Object.hasOwn(value, "decision");
  const newKey = Object.hasOwn(value, "requestForOwner");
  return (
    (actor === OLD_ACTOR_ID && hasDecisionKey && !newKey) ||
    (actor === NEW_ACTOR_ID && newKey && !hasDecisionKey)
  );
};

const convertedComplaint = (value: unknown): unknown => {
  if (!isObject(value)) {
    return value;
  }
  const { decision, ...rest } = value;
  return { ...rest, requestForOwner: decision };
};

const evaluateLedgerLine = (
  line: string,
  expected: "v1" | "v2" | "unknown"
): LineResult => {
  const raw = parseObjectLine(line);
  const parsed = raw === undefined ? undefined : LedgerEntry.safeParse(raw);
  if (raw === undefined || parsed === undefined || !parsed.success) {
    return lineError(line, LEDGER_STEP, "jsonl_malformed");
  }
  if (parsed.data.kind !== "ask" || !isObject(raw.after)) {
    return { isRewritten: false, outputLine: line };
  }
  const { after } = raw;
  if (
    after.complaint !== undefined &&
    !isComplaintForActor(after.complaint, after.agent)
  ) {
    return lineError(line, LEDGER_STEP, "invalid_complaint_snapshot");
  }
  return rewriteActorLine({
    actor: parsed.data.after.agent,
    line,
    mode: expected,
    rewrite: () =>
      JSON.stringify({
        ...raw,
        after: {
          ...after,
          agent: NEW_ACTOR_ID,
          complaint: convertedComplaint(after.complaint),
        },
      }),
    step: LEDGER_STEP,
  });
};

const hasLedgerAskActor = (
  lines: readonly string[],
  actorId: string
): boolean =>
  lines.some((line: string): boolean => {
    const raw = parseObjectLine(line);
    return (
      raw?.kind === "ask" && isObject(raw.after) && raw.after.agent === actorId
    );
  });

const ledgerFormatFromActors = (
  hasOld: boolean,
  hasNew: boolean
): NamingFormat => {
  if (hasOld && hasNew) {
    return "neutral";
  }
  if (hasOld) {
    return "v1";
  }
  return hasNew ? "v2" : "neutral";
};

const summarizeLedgerPlan = (
  blockers: readonly MigrationBlocker[],
  plan: JsonlPlan | undefined
): RowInspection & { readonly plan?: JsonlPlan } => {
  if (plan === undefined) {
    return { format: "neutral", report: migrationReportOf({}, blockers) };
  }
  const hasOld = hasLedgerAskActor(plan.originalLines, OLD_ACTOR_ID);
  const hasNew = hasLedgerAskActor(plan.originalLines, NEW_ACTOR_ID);
  const collision =
    hasOld && hasNew ? blockerOf(LEDGER_STEP, "reserved_name_collision") : [];
  return {
    format: ledgerFormatFromActors(hasOld, hasNew),
    plan,
    report: migrationReportOf(
      { "n3.ledger.rewritten": plan.rewritten, "n3.ledger.total": plan.total },
      [...blockers, ...collision]
    ),
  };
};

const inspectNamingLedger = async (
  roots: MigrationRoots,
  shouldCheckHardlinks: boolean,
  expected: "v1" | "v2" | "unknown" = "unknown"
): Promise<RowInspection & { readonly plan?: JsonlPlan }> => {
  const dirBlockers = await inspectMigrationDirectory(
    join(roots.ownerData, MEMORY_DIR),
    LEDGER_STEP
  );
  if (dirBlockers.length > ZERO_COUNT) {
    return { format: "neutral", report: migrationReportOf({}, dirBlockers) };
  }
  const path = join(roots.ownerData, MEMORY_DIR, LEDGER_FILENAME);
  if ((await readLstat(path)) === undefined) {
    return { format: "absent", report: migrationReportOf() };
  }
  const { blockers, plan } = await inspectJsonlFile({
    evalLine: (line: string) => evaluateLedgerLine(line, expected),
    path,
    shouldCheckHardlinks,
    step: LEDGER_STEP,
  });
  return summarizeLedgerPlan(blockers, plan);
};

const stageNamingLedger = async (
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const path = join(staging.ownerData, MEMORY_DIR, LEDGER_FILENAME);
  const inspected = await inspectNamingLedger(staging, true, "unknown");
  if (inspected.plan === undefined || inspected.plan.rewritten === ZERO_COUNT) {
    return migrationReportOf({ "n3.ledger.rewritten": ZERO_COUNT });
  }
  await writeFileAtomicWithMode(
    path,
    serializeLines(inspected.plan.lines),
    inspected.plan.mode
  );
  return inspected.report;
};

const verifyNamingLedger = async (
  staging: MigrationRoots
): Promise<MigrationReport> =>
  (await inspectNamingLedger(staging, true, "v2")).report;

interface ChatScan {
  readonly blockers: MigrationBlocker[];
  readonly okRows: number;
  readonly unknownRows: number;
}

const emptyChatScan = (code: string): ChatScan => ({
  blockers: blockerOf(CHAT_STEP, code),
  okRows: ZERO_COUNT,
  unknownRows: ZERO_COUNT,
});

const validateReachSchema = (
  sqlite: ReturnType<typeof openReadOnly>
): string | undefined => {
  const tbl = sqlite
    .query<{ name: string }, []>(
      "select name from sqlite_master where type = 'table' and name = 'network_reach'"
    )
    .get();
  if (tbl === null) {
    return "sqlite_missing_table";
  }
  const cols = new Set(
    sqlite
      .query<{ name: string }, []>("pragma table_info('network_reach')")
      .all()
      .map((c: { name: string }): string => c.name)
  );
  return REACH_COLS.some((c: string): boolean => !cols.has(c))
    ? "sqlite_schema_invalid"
    : undefined;
};

const classifyReachRows = (
  rows: readonly { readonly state: unknown }[],
  isVerify: boolean
): ChatScan => {
  const isInvalid = rows.some(
    ({ state }): boolean =>
      typeof state !== "string" ||
      !(V1_STATES.has(state) || V2_STATES.has(state))
  );
  const okRows = rows.filter(({ state }): boolean => state === "ok").length;
  const unknownRows = rows.filter(
    ({ state }): boolean => state === "unknown"
  ).length;
  return {
    blockers: [
      ...(isInvalid ? blockerOf(CHAT_STEP, "invalid_network_reach_state") : []),
      ...(okRows > ZERO_COUNT && unknownRows > ZERO_COUNT
        ? blockerOf(CHAT_STEP, "mixed_network_reach_states")
        : []),
      ...(isVerify && okRows > ZERO_COUNT
        ? blockerOf(CHAT_STEP, "retired_network_reach_state")
        : []),
    ],
    okRows,
    unknownRows,
  };
};

const scanChatChangesDb = (dbPath: string, isVerify: boolean): ChatScan => {
  if (!isSqliteIntegrityOk(dbPath)) {
    return emptyChatScan("sqlite_corrupt");
  }
  const sqlite = openReadOnly(dbPath);
  try {
    const schemaError = validateReachSchema(sqlite);
    if (schemaError !== undefined) {
      return emptyChatScan(schemaError);
    }
    return classifyReachRows(
      sqlite
        .query<{ state: unknown }, []>("select state from network_reach")
        .all(),
      isVerify
    );
  } finally {
    sqlite.close();
  }
};

const chatFormatOf = (scan: ChatScan): NamingFormat => {
  if (scan.okRows > ZERO_COUNT) {
    return "v1";
  }
  return scan.unknownRows > ZERO_COUNT ? "v2" : "neutral";
};

const inspectNamingChatChanges = async (
  roots: MigrationRoots,
  shouldCheckHardlinks: boolean,
  isVerify = false,
  isLiveProbe = false
): Promise<
  RowInspection & { readonly mode?: number; readonly okRows: number }
> => {
  const dbPath = join(roots.state, CHAT_FILE);
  const [file, sideStats] = await Promise.all([
    inspectRegularFile(dbPath, CHAT_STEP, shouldCheckHardlinks),
    Promise.all(
      SIDECARS.map(async (s: string) => await readLstat(`${dbPath}${s}`))
    ),
  ]);
  const sideBlockers = sideStats.flatMap((stat): MigrationBlocker[] =>
    stat === undefined || (isLiveProbe && stat.isFile() && stat.nlink === 1)
      ? []
      : blockerOf(
          CHAT_STEP,
          stat.isSymbolicLink()
            ? "symlink_not_allowed"
            : "sqlite_sidecar_present"
        )
  );
  if (file.blockers.length > ZERO_COUNT || sideBlockers.length > ZERO_COUNT) {
    return {
      format: "neutral",
      okRows: ZERO_COUNT,
      report: migrationReportOf({}, [...file.blockers, ...sideBlockers]),
    };
  }
  if (file.stat === undefined) {
    return {
      format: "absent",
      okRows: ZERO_COUNT,
      report: migrationReportOf({
        "n4.chat_changes.ok_to_unknown": ZERO_COUNT,
      }),
    };
  }
  const scan = scanChatChangesDb(dbPath, isVerify);
  return {
    format: chatFormatOf(scan),
    mode: modeBitsOf(file.stat.mode),
    okRows: scan.okRows,
    report: migrationReportOf(
      { "n4.chat_changes.ok_to_unknown": scan.okRows },
      scan.blockers
    ),
  };
};

const runChatUpdateTx = (dbPath: string): void => {
  const sqlite = openWritable(dbPath, SQLITE_BUSY_MS, { strict: true });
  try {
    sqlite.transaction((): void => {
      sqlite.run(
        "update network_reach set state = 'unknown' where state = 'ok'"
      );
    })();
    sqlite.run("pragma wal_checkpoint(truncate)");
    sqlite.run("pragma journal_mode = delete");
  } finally {
    sqlite.close();
  }
};

const stageNamingChatChanges = async (
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const dbPath = join(staging.state, CHAT_FILE);
  const inspected = await inspectNamingChatChanges(staging, true);
  if (inspected.okRows === ZERO_COUNT || inspected.mode === undefined) {
    return migrationReportOf({ "n4.chat_changes.ok_to_unknown": ZERO_COUNT });
  }
  runChatUpdateTx(dbPath);
  await Promise.all(
    SIDECARS.map(
      async (s: string) => await rm(`${dbPath}${s}`, { force: true })
    )
  );
  await chmod(dbPath, inspected.mode);
  return inspected.report;
};

const verifyNamingChatChanges = async (
  staging: MigrationRoots
): Promise<MigrationReport> =>
  (await inspectNamingChatChanges(staging, true, true)).report;

const stageN3AndN4 = async (
  staging: MigrationRoots
): Promise<MigrationReport> =>
  mergeMigrationReports([
    await stageNamingRequests(staging),
    await stageNamingLedger(staging),
    await stageNamingChatChanges(staging),
  ]);

export type { JsonlPlan };
export {
  CHAT_FILE,
  CHAT_STEP,
  inspectNamingChatChanges,
  inspectNamingLedger,
  inspectNamingRequests,
  LEDGER_STEP,
  REQUESTS_STEP,
  stageN3AndN4,
  verifyNamingChatChanges,
  verifyNamingLedger,
  verifyNamingRequests,
};
