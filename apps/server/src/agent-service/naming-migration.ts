import type {
  MigrationReport,
  MigrationRoots,
} from "../core/final-migration-contract";
import {
  inspectNamingChatChanges,
  inspectNamingLedger,
  inspectNamingRequests,
  stageN3AndN4,
  verifyNamingChatChanges,
  verifyNamingLedger,
  verifyNamingRequests,
} from "./naming-migration-data";
import type { NamingFormat } from "./naming-migration-roots";
import {
  checkCrossRowVersions,
  mergeMigrationReports,
  migrationReportOf,
  validateMigrationRoots,
  validateStagingRootsPair,
  ZERO_COUNT,
} from "./naming-migration-roots";
import {
  inspectNamingSettings,
  inspectNamingStateTree,
  stageN1,
  verifyNamingSettings,
  verifyNamingStateTree,
} from "./naming-migration-state";
import {
  inspectNamingStore,
  stageNamingStore,
  verifyNamingStore,
} from "./store/naming-store-step";

const NAMING_STEP = "naming";

interface NamingStoreAdapter {
  readonly inspect: (roots: MigrationRoots) => Promise<MigrationReport>;
  readonly stage: (
    source: MigrationRoots,
    staging: MigrationRoots
  ) => Promise<MigrationReport>;
  readonly verify: (staging: MigrationRoots) => Promise<MigrationReport>;
}

const DEFAULT_STORE: NamingStoreAdapter = {
  inspect: inspectNamingStore,
  stage: stageNamingStore,
  verify: verifyNamingStore,
};

const inferredVersionOf = (
  formats: readonly NamingFormat[]
): "unknown" | "v1" | "v2" => {
  const hasV1 = formats.includes("v1");
  const hasV2 = formats.includes("v2");
  if (hasV1 && !hasV2) {
    return "v1";
  }
  return hasV2 && !hasV1 ? "v2" : "unknown";
};

const inspectAllRows = async (
  roots: MigrationRoots,
  store: NamingStoreAdapter,
  shouldCheckHardlinks: boolean
): Promise<MigrationReport> => {
  const [settings, state, requests, chat] = await Promise.all([
    inspectNamingSettings(roots, shouldCheckHardlinks),
    inspectNamingStateTree(roots, shouldCheckHardlinks),
    inspectNamingRequests(roots, shouldCheckHardlinks),
    inspectNamingChatChanges(roots, shouldCheckHardlinks),
  ]);
  // A repeated stage must validate the converted store, not treat it as legacy input.
  const inspectStore = state.format === "v2" ? store.verify : store.inspect;
  const storeReport =
    state.report.blockers.length === ZERO_COUNT
      ? await inspectStore(roots)
      : migrationReportOf();
  const expected = inferredVersionOf([
    settings.format,
    state.format,
    requests.format,
    chat.format,
  ]);
  const ledger = await inspectNamingLedger(
    roots,
    shouldCheckHardlinks,
    expected
  );
  const crossRow = checkCrossRowVersions(
    [
      settings.format,
      state.format,
      requests.format,
      ledger.format,
      chat.format,
    ],
    NAMING_STEP
  );
  return mergeMigrationReports([
    settings.report,
    state.report,
    storeReport,
    requests.report,
    ledger.report,
    chat.report,
    migrationReportOf({}, crossRow),
  ]);
};

const applyStagedOrder = async (
  source: MigrationRoots,
  staging: MigrationRoots,
  store: NamingStoreAdapter
): Promise<MigrationReport> => {
  const n1Report = await stageN1(staging);
  if (n1Report.blockers.length > ZERO_COUNT) {
    return n1Report;
  }
  const n2Report = await store.stage(source, staging);
  if (n2Report.blockers.length > ZERO_COUNT) {
    return mergeMigrationReports([n1Report, n2Report]);
  }
  const n3N4Report = await stageN3AndN4(staging);
  return mergeMigrationReports([n1Report, n2Report, n3N4Report]);
};

/** Read-only inspection of N1–N4 against `source`. Never writes or touches `finalState`. */
const inspectNaming = async (
  source: MigrationRoots,
  store: NamingStoreAdapter = DEFAULT_STORE
): Promise<MigrationReport> => {
  const rootBlockers = await validateMigrationRoots(source);
  if (rootBlockers.length > ZERO_COUNT) {
    return migrationReportOf({}, rootBlockers);
  }
  return await inspectAllRows(source, store, false);
};

/**
 * Transforms the coordinator's isolated `staging` snapshot in place (N1 -> N2 -> N3 -> N4).
 * Validates root isolation and all staged inputs (including N2 v5 store inspection BEFORE N1
 * moves `desk.sqlite`) prior to any write, never copies from `source`, and never does I/O on `finalState`.
 */
const stageNaming = async (
  source: MigrationRoots,
  staging: MigrationRoots,
  store: NamingStoreAdapter = DEFAULT_STORE
): Promise<MigrationReport> => {
  const rootBlockers = await validateStagingRootsPair(source, staging);
  if (rootBlockers.length > ZERO_COUNT) {
    return migrationReportOf({}, rootBlockers);
  }
  const preflight = await inspectAllRows(staging, store, true);
  if (preflight.blockers.length > ZERO_COUNT) {
    return preflight;
  }
  return await applyStagedOrder(source, staging, store);
};

/** Read-only verification of staged N1–N4 outputs in `staging`. Never writes or touches `finalState`. */
const verifyNaming = async (
  staging: MigrationRoots,
  store: NamingStoreAdapter = DEFAULT_STORE
): Promise<MigrationReport> => {
  const rootBlockers = await validateMigrationRoots(staging);
  if (rootBlockers.length > ZERO_COUNT) {
    return migrationReportOf({}, rootBlockers);
  }
  const [settings, state, storeReport, requests, ledger, chat] =
    await Promise.all([
      verifyNamingSettings(staging),
      verifyNamingStateTree(staging),
      store.verify(staging),
      verifyNamingRequests(staging),
      verifyNamingLedger(staging),
      verifyNamingChatChanges(staging),
    ]);
  return mergeMigrationReports([
    settings,
    state,
    storeReport,
    requests,
    ledger,
    chat,
  ]);
};

export { inspectNaming, stageNaming, verifyNaming };
