import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  MigrationBlocker,
  MigrationRoots,
} from "../core/final-migration-contract";
import { sha256Of } from "../core/hash";
import { isObject } from "../core/settings";
import { openReadOnly } from "../core/sqlite";
import type { JsonlPlan } from "./naming-migration-data";
import {
  CHAT_FILE,
  CHAT_STEP,
  LEDGER_STEP,
  REQUESTS_STEP,
} from "./naming-migration-data";
import type { NamingFormat } from "./naming-migration-roots";
import {
  blockerOf,
  modeBitsOf,
  NEW_AGENT_SERVICE_DIR,
  OLD_AGENT_SERVICE_DIR,
  ZERO_COUNT,
} from "./naming-migration-roots";
import type { SpendingDayPlan } from "./naming-migration-spending";
import { checkSpendingParity } from "./naming-migration-spending";
import {
  NEW_DB,
  NEW_DOORS,
  NEW_KEY,
  OLD_DB,
  OLD_DOORS,
  SETTINGS_FILE,
  SETTINGS_STEP,
  STATE_STEP,
  V1_AGENT_SERVICE_KEY,
} from "./naming-migration-state";
import { readLstat } from "./store/migration-directory";

const SPACES_RE = /\s+/gu;
const utf8Fatal = new TextDecoder("utf-8", { fatal: true });

const compareStrings = (left: string, right: string): number =>
  left.localeCompare(right);

const canonicalizeJson = (value: unknown): unknown => {
  if (value instanceof Uint8Array) {
    return { __blob: Buffer.from(value).toString("base64") };
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeJson);
  }
  if (!isObject(value)) {
    return value;
  }
  const entries = Object.keys(value)
    .toSorted(compareStrings)
    .map((key: string): [string, unknown] => [
      key,
      canonicalizeJson(value[key]),
    ]);
  return Object.fromEntries(entries);
};

const readCanonicalSettings = async (
  roots: MigrationRoots
): Promise<{ readonly json: string; readonly mode: number } | undefined> => {
  const path = join(roots.state, SETTINGS_FILE);
  const stat = await readLstat(path);
  if (stat === undefined) {
    return undefined;
  }
  const parsed: unknown = JSON.parse(utf8Fatal.decode(await readFile(path)));
  if (!isObject(parsed)) {
    return undefined;
  }
  const mapped = Object.fromEntries(
    Object.entries(parsed).map(([k, v]): [string, unknown] =>
      k === OLD_AGENT_SERVICE_DIR ? ["agentService", v] : [k, v]
    )
  );
  return {
    json: JSON.stringify(canonicalizeJson(mapped)),
    mode: modeBitsOf(stat.mode),
  };
};

const checkSettingsParity = async (
  source: MigrationRoots,
  staging: MigrationRoots
): Promise<MigrationBlocker[]> => {
  const [src, stg] = await Promise.all([
    readCanonicalSettings(source),
    readCanonicalSettings(staging),
  ]);
  if (src === undefined && stg === undefined) {
    return [];
  }
  const isMatch =
    src !== undefined &&
    stg !== undefined &&
    src.mode === stg.mode &&
    src.json === stg.json;
  return isMatch ? [] : blockerOf(SETTINGS_STEP, "settings_parity_mismatch");
};

const canonicalStateRelPath = (relPath: string, isV1: boolean): string => {
  if (!isV1) {
    return relPath;
  }
  if (relPath === OLD_DB) {
    return NEW_DB;
  }
  if (relPath === V1_AGENT_SERVICE_KEY) {
    return NEW_KEY;
  }
  if (relPath === OLD_DOORS) {
    return NEW_DOORS;
  }
  return relPath.startsWith(`${OLD_DOORS}/`)
    ? `${NEW_DOORS}${relPath.slice(OLD_DOORS.length)}`
    : relPath;
};

interface StateEntryFingerprint {
  readonly digest?: string;
  readonly kind: "dir" | "file";
  readonly mode: number;
  readonly path: string;
}

const collectSingleEntry = async (options: {
  readonly dirPath: string;
  readonly isV1: boolean;
  readonly name: string;
  readonly relPrefix: string;
  readonly shouldSkipDbDigest: boolean;
}): Promise<StateEntryFingerprint[]> => {
  const full = join(options.dirPath, options.name);
  const rawRel =
    options.relPrefix.length === ZERO_COUNT
      ? options.name
      : `${options.relPrefix}/${options.name}`;
  const canonicalRel = canonicalStateRelPath(rawRel, options.isV1);
  const stat = await readLstat(full);
  if (stat?.isDirectory() === true) {
    const children = await collectStateEntries({
      dirPath: full,
      isV1: options.isV1,
      relPrefix: rawRel,
      shouldSkipDbDigest: options.shouldSkipDbDigest,
    });
    return [
      { kind: "dir", mode: modeBitsOf(stat.mode), path: canonicalRel },
      ...children,
    ];
  }
  if (stat?.isFile() !== true) {
    return [];
  }
  return [
    {
      ...(options.shouldSkipDbDigest && canonicalRel === NEW_DB
        ? {}
        : { digest: await sha256Of(full) }),
      kind: "file",
      mode: modeBitsOf(stat.mode),
      path: canonicalRel,
    },
  ];
};

const collectStateEntries = async (options: {
  readonly dirPath: string;
  readonly isV1: boolean;
  readonly relPrefix: string;
  readonly shouldSkipDbDigest: boolean;
}): Promise<StateEntryFingerprint[]> => {
  const names = (await readdir(options.dirPath)).toSorted(compareStrings);
  const nested = await Promise.all(
    names.map(
      async (name: string): Promise<StateEntryFingerprint[]> =>
        await collectSingleEntry({ ...options, name })
    )
  );
  return nested.flat();
};

const readCanonicalStateTree = async (
  roots: MigrationRoots,
  format: NamingFormat,
  shouldSkipDbDigest: boolean
): Promise<string | undefined> => {
  if (format === "absent") {
    return undefined;
  }
  const isV1 = format === "v1";
  const dirPath = join(
    roots.state,
    isV1 ? OLD_AGENT_SERVICE_DIR : NEW_AGENT_SERVICE_DIR
  );
  const entries = await collectStateEntries({
    dirPath,
    isV1,
    relPrefix: "",
    shouldSkipDbDigest,
  });
  entries.sort((a, b): number => a.path.localeCompare(b.path));
  const root = await readLstat(dirPath);
  return root === undefined
    ? undefined
    : JSON.stringify([modeBitsOf(root.mode), entries]);
};

const checkStateTreeParity = async (options: {
  readonly source: MigrationRoots;
  readonly srcFormat: NamingFormat;
  readonly staging: MigrationRoots;
  readonly stgFormat: NamingFormat;
}): Promise<MigrationBlocker[]> => {
  if (options.srcFormat === "absent" && options.stgFormat === "absent") {
    return [];
  }
  const shouldSkipDbDigest =
    options.srcFormat === "v1" && options.stgFormat === "v2";
  const [srcTree, stgTree] = await Promise.all([
    readCanonicalStateTree(
      options.source,
      options.srcFormat,
      shouldSkipDbDigest
    ),
    readCanonicalStateTree(
      options.staging,
      options.stgFormat,
      shouldSkipDbDigest
    ),
  ]);
  return srcTree !== undefined && srcTree === stgTree
    ? []
    : blockerOf(STATE_STEP, "state_tree_parity_mismatch");
};

const checkJsonlPlanParity = (
  srcPlan: JsonlPlan | undefined,
  stgPlan: JsonlPlan | undefined,
  step: string,
  code: string
): MigrationBlocker[] => {
  if (srcPlan === undefined && stgPlan === undefined) {
    return [];
  }
  const isMatch =
    srcPlan !== undefined &&
    stgPlan !== undefined &&
    srcPlan.mode === stgPlan.mode &&
    srcPlan.lines.length === stgPlan.lines.length &&
    srcPlan.lines.every(
      (line: string, idx: number): boolean => line === stgPlan.lines[idx]
    );
  return isMatch ? [] : blockerOf(step, code);
};

const readTableRowsCanonical = (
  sqlite: ReturnType<typeof openReadOnly>,
  tableName: string
): readonly string[] => {
  if (tableName === "network_reach") {
    return sqlite
      .query<Record<string, unknown>, []>(
        "select source, case when state = 'ok' then 'unknown' else state end as state, why, reads from network_reach order by source"
      )
      .all()
      .map((row) => JSON.stringify(canonicalizeJson(row)));
  }
  const escaped = tableName.replaceAll('"', '""');
  return sqlite
    .query<Record<string, unknown>, []>(`select * from "${escaped}"`)
    .all()
    .map((row) => JSON.stringify(canonicalizeJson(row)))
    .toSorted(compareStrings);
};

const readCanonicalChatChanges = async (
  roots: MigrationRoots
): Promise<
  { readonly mode: number; readonly snapshot: string } | undefined
> => {
  const dbPath = join(roots.state, CHAT_FILE);
  const stat = await readLstat(dbPath);
  if (stat === undefined) {
    return undefined;
  }
  const sqlite = openReadOnly(dbPath);
  try {
    const tables = sqlite
      .query<{ name: string; sql: string | null }, []>(
        "select name, sql from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name"
      )
      .all();
    const data = tables.map((table) => ({
      name: table.name,
      rows: readTableRowsCanonical(sqlite, table.name),
      sql: (table.sql ?? "").replace(SPACES_RE, " ").trim().toLowerCase(),
    }));
    return { mode: modeBitsOf(stat.mode), snapshot: JSON.stringify(data) };
  } finally {
    sqlite.close();
  }
};

const checkChatChangesParity = async (
  source: MigrationRoots,
  staging: MigrationRoots
): Promise<MigrationBlocker[]> => {
  const [src, stg] = await Promise.all([
    readCanonicalChatChanges(source),
    readCanonicalChatChanges(staging),
  ]);
  if (src === undefined && stg === undefined) {
    return [];
  }
  const isMatch =
    src !== undefined &&
    stg !== undefined &&
    src.mode === stg.mode &&
    src.snapshot === stg.snapshot;
  return isMatch ? [] : blockerOf(CHAT_STEP, "chat_changes_parity_mismatch");
};

const checkPreparedStagingParity = async (options: {
  readonly source: MigrationRoots;
  readonly srcLedger: JsonlPlan | undefined;
  readonly srcRequests: JsonlPlan | undefined;
  readonly srcSpending: readonly SpendingDayPlan[] | undefined;
  readonly srcStateFormat: NamingFormat;
  readonly staging: MigrationRoots;
  readonly stgLedger: JsonlPlan | undefined;
  readonly stgRequests: JsonlPlan | undefined;
  readonly stgSpending: readonly SpendingDayPlan[] | undefined;
  readonly stgStateFormat: NamingFormat;
}): Promise<MigrationBlocker[]> => {
  const [settings, state, chat] = await Promise.all([
    checkSettingsParity(options.source, options.staging),
    checkStateTreeParity({
      source: options.source,
      srcFormat: options.srcStateFormat,
      staging: options.staging,
      stgFormat: options.stgStateFormat,
    }),
    checkChatChangesParity(options.source, options.staging),
  ]);
  return [
    ...settings,
    ...state,
    ...checkJsonlPlanParity(
      options.srcRequests,
      options.stgRequests,
      REQUESTS_STEP,
      "requests_parity_mismatch"
    ),
    ...checkJsonlPlanParity(
      options.srcLedger,
      options.stgLedger,
      LEDGER_STEP,
      "ledger_parity_mismatch"
    ),
    ...chat,
    ...checkSpendingParity(options.srcSpending, options.stgSpending),
  ];
};

export { checkPreparedStagingParity };
