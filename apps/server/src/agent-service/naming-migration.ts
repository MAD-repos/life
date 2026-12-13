import type {
  MigrationReport,
  MigrationRoots,
} from "../core/final-migration-contract";
import type { JsonlPlan } from "./naming-migration-data";
import {
  inspectNamingChatChanges,
  inspectNamingLedger,
  inspectNamingRequests,
  stageN3AndN4,
  verifyNamingChatChanges,
  verifyNamingLedger,
  verifyNamingRequests,
} from "./naming-migration-data";
import { notificationHistory } from "./naming-migration-notifications";
import { checkPreparedStagingParity } from "./naming-migration-parity";
import type { NamingFormat } from "./naming-migration-roots";
import {
  blockerOf,
  checkCrossRowVersions,
  mergeMigrationReports,
  migrationReportOf,
  validateMigrationRoots,
  validateStagingRootsPair,
  ZERO_COUNT,
} from "./naming-migration-roots";
import type { SpendingDayPlan } from "./naming-migration-spending";
import {
  inspectNamingSpending,
  stageNamingSpending,
  verifyNamingSpending,
} from "./naming-migration-spending";
import {
  inspectNamingSettings,
  inspectNamingStateTree,
  stageN1,
  verifyNamingSettings,
  verifyNamingStateTree,
} from "./naming-migration-state";
import { compareHistoricalMemory } from "./preserve-memory-history";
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

interface SnapshotInspection {
  readonly ledgerPlan?: JsonlPlan;
  readonly notificationFingerprint?: string;
  readonly report: MigrationReport;
  readonly requestsPlan?: JsonlPlan;
  readonly spendingPlans?: readonly SpendingDayPlan[];
  readonly stateFormat: NamingFormat;
  readonly version: "unknown" | "v1" | "v2";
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

const inspectStoreRow = async (
  roots: MigrationRoots,
  store: NamingStoreAdapter | undefined,
  stateFormat: NamingFormat,
  hasStateBlockers: boolean
): Promise<MigrationReport> => {
  if (store === undefined || hasStateBlockers) {
    return migrationReportOf();
  }
  // A repeated stage must validate the converted store, not treat it as legacy input.
  return stateFormat === "v2"
    ? await store.verify(roots)
    : await store.inspect(roots);
};

const inspectSnapshot = async (
  roots: MigrationRoots,
  store: NamingStoreAdapter | undefined,
  shouldCheckHardlinks: boolean
): Promise<SnapshotInspection> => {
  const [settings, state, requests, chat, spending, notifications] =
    await Promise.all([
      inspectNamingSettings(roots, shouldCheckHardlinks),
      inspectNamingStateTree(roots, shouldCheckHardlinks),
      inspectNamingRequests(roots, shouldCheckHardlinks),
      inspectNamingChatChanges(roots, shouldCheckHardlinks),
      inspectNamingSpending(roots, shouldCheckHardlinks),
      notificationHistory(roots, "inspect"),
    ]);
  const storeReport = await inspectStoreRow(
    roots,
    store,
    state.format,
    state.report.blockers.length > ZERO_COUNT
  );
  const formats = [
    settings,
    state,
    requests,
    chat,
    spending,
    notifications,
  ].map((row) => row.format);
  const ledger = await inspectNamingLedger(
    roots,
    shouldCheckHardlinks,
    inferredVersionOf(formats)
  );
  const allFormats = [...formats, ledger.format];
  return {
    notificationFingerprint: notifications.fingerprint,
    ledgerPlan: ledger.plan,
    report: mergeMigrationReports([
      settings.report,
      state.report,
      storeReport,
      requests.report,
      ledger.report,
      chat.report,
      spending.report,
      notifications.report,
      migrationReportOf({}, checkCrossRowVersions(allFormats, NAMING_STEP)),
    ]),
    requestsPlan: requests.plan,
    spendingPlans: spending.plans,
    stateFormat: state.format,
    version: inferredVersionOf(allFormats),
  };
};

const preflightStagePair = async (
  source: MigrationRoots,
  staging: MigrationRoots,
  store: NamingStoreAdapter
): Promise<MigrationReport> => {
  const stg = await inspectSnapshot(staging, store, true);
  if (stg.report.blockers.length > ZERO_COUNT) {
    return stg.report;
  }
  const src = await inspectSnapshot(source, undefined, false);
  if (src.report.blockers.length > ZERO_COUNT) {
    return src.report;
  }
  if (src.version === "v2" && stg.version === "v1") {
    return migrationReportOf(
      {},
      blockerOf(NAMING_STEP, "staging_version_behind_source")
    );
  }
  return comparePreparedHistory(source, staging, src, stg);
};

const comparePreparedHistory = async (
  source: MigrationRoots,
  staging: MigrationRoots,
  src: SnapshotInspection,
  stg: SnapshotInspection
): Promise<MigrationReport> => {
  const parityBlockers = await checkPreparedStagingParity({
    source,
    srcLedger: src.ledgerPlan,
    srcRequests: src.requestsPlan,
    srcSpending: src.spendingPlans,
    srcStateFormat: src.stateFormat,
    staging,
    stgLedger: stg.ledgerPlan,
    stgRequests: stg.requestsPlan,
    stgSpending: stg.spendingPlans,
    stgStateFormat: stg.stateFormat,
  });
  const blockers =
    src.notificationFingerprint === stg.notificationFingerprint
      ? parityBlockers
      : [
          ...parityBlockers,
          ...blockerOf(NAMING_STEP, "notification_history_mismatch"),
        ];
  return blockers.length > ZERO_COUNT
    ? migrationReportOf({}, blockers)
    : compareHistoricalMemory(source, staging);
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
  const n3N4Report = mergeMigrationReports([
    await stageN3AndN4(staging),
    await stageNamingSpending(staging),
    (await notificationHistory(staging, "stage")).report,
  ]);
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
  return (await inspectSnapshot(source, store, false)).report;
};

/**
 * Transforms the coordinator's isolated `staging` snapshot in place (N1 -> N2 -> N3 -> N4).
 * Validates root isolation, staged inputs (including N2 store inspection/verification), and
 * N1/N3/N4 parity against the prepared `source` snapshot prior to any write.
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
  const preflight = await preflightStagePair(source, staging, store);
  if (preflight.blockers.length > ZERO_COUNT) {
    return preflight;
  }
  return mergeMigrationReports([
    preflight,
    await applyStagedOrder(source, staging, store),
  ]);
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
  const [
    settings,
    state,
    storeReport,
    requests,
    ledger,
    chat,
    spending,
    notifications,
  ] = await Promise.all([
    verifyNamingSettings(staging),
    verifyNamingStateTree(staging),
    store.verify(staging),
    verifyNamingRequests(staging),
    verifyNamingLedger(staging),
    verifyNamingChatChanges(staging),
    verifyNamingSpending(staging),
    notificationHistory(staging, "verify"),
  ]);
  return mergeMigrationReports([
    settings,
    state,
    storeReport,
    requests,
    ledger,
    chat,
    spending,
    notifications.report,
  ]);
};

export { inspectNaming, stageNaming, verifyNaming };
