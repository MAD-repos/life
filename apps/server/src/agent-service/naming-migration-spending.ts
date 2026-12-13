import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  MigrationBlocker,
  MigrationReport,
  MigrationRoots,
} from "../core/final-migration-contract";
import { isObject } from "../core/settings";
import type { NamingFormat } from "./naming-migration-roots";
import {
  blockerOf,
  migrationReportOf,
  modeBitsOf,
  writeFileAtomicWithMode,
  ZERO_COUNT,
} from "./naming-migration-roots";
import { inspectRegularFile, readLstat } from "./store/migration-directory";

const SPENDING_STEP = "naming.n4.spending";
const SPENDING_DIR = "spending";
const DAY_FILE_RE = /^(?<day>\d{4}-\d{2}-\d{2})\.json$/u;
const JSON_INDENT = 2;
const V1_BASIS_MAP: Readonly<Record<string, string>> = {
  billed: "meteredUsageCost",
  equivalent: "estimatedListPriceCost",
};
const V2_BASES = new Set(["meteredUsageCost", "estimatedListPriceCost"]);
const utf8Fatal = new TextDecoder("utf-8", { fatal: true });

interface SpendingDayPlan {
  readonly canonicalJson: string;
  readonly mode: number;
  readonly name: string;
  readonly path: string;
  readonly rewritten: number;
  readonly transformedJson: string;
}

interface SpendingInspection {
  readonly format: NamingFormat;
  readonly plans?: readonly SpendingDayPlan[];
  readonly report: MigrationReport;
}

interface ProviderOutcome {
  readonly blockers: MigrationBlocker[];
  readonly hasV1: boolean;
  readonly hasV2: boolean;
  readonly isRewritten: boolean;
  readonly transformed: Record<string, unknown>;
}

const compareStrings = (left: string, right: string): number =>
  left.localeCompare(right);

const canonicalizeValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (!isObject(value)) {
    return value;
  }
  const entries = Object.keys(value)
    .toSorted(compareStrings)
    .map((key: string): [string, unknown] => [
      key,
      canonicalizeValue(value[key]),
    ]);
  return Object.fromEntries(entries);
};

const classifyBasis = (
  basis: unknown
): {
  readonly hasV1: boolean;
  readonly hasV2: boolean;
  readonly mapped: unknown;
} => {
  if (typeof basis === "string" && Object.hasOwn(V1_BASIS_MAP, basis)) {
    return { hasV1: true, hasV2: false, mapped: V1_BASIS_MAP[basis] };
  }
  return {
    hasV1: false,
    hasV2: typeof basis === "string" && V2_BASES.has(basis),
    mapped: basis,
  };
};

const classifyReported = (
  entry: Record<string, unknown>
): {
  readonly blockers: MigrationBlocker[];
  readonly hasV1: boolean;
  readonly hasV2: boolean;
} => {
  const hasOld = "reported" in entry;
  const hasNew = "hasCompleteCostData" in entry;
  if (hasOld && hasNew) {
    return {
      blockers: blockerOf(SPENDING_STEP, "spending_field_collision"),
      hasV1: true,
      hasV2: true,
    };
  }
  if (hasOld && typeof entry.reported !== "boolean") {
    return {
      blockers: blockerOf(SPENDING_STEP, "spending_malformed"),
      hasV1: true,
      hasV2: false,
    };
  }
  if (hasNew && typeof entry.hasCompleteCostData !== "boolean") {
    return {
      blockers: blockerOf(SPENDING_STEP, "spending_malformed"),
      hasV1: false,
      hasV2: true,
    };
  }
  return { blockers: [], hasV1: hasOld, hasV2: hasNew };
};

const transformProviderEntry = (entry: unknown): ProviderOutcome => {
  if (!isObject(entry)) {
    return {
      blockers: blockerOf(SPENDING_STEP, "spending_malformed"),
      hasV1: false,
      hasV2: false,
      isRewritten: false,
      transformed: {},
    };
  }
  const basisInfo = classifyBasis(entry.basis);
  if ("basis" in entry && !(basisInfo.hasV1 || basisInfo.hasV2)) {
    return {
      blockers: blockerOf(SPENDING_STEP, "unknown_spending_basis"),
      hasV1: false,
      hasV2: false,
      isRewritten: false,
      transformed: entry,
    };
  }
  return providerOf(entry, basisInfo);
};
const providerOf = (
  entry: Record<string, unknown>,
  basisInfo: ReturnType<typeof classifyBasis>
): ProviderOutcome => {
  const reportedInfo = classifyReported(entry);
  const hasV1 = basisInfo.hasV1 || reportedInfo.hasV1;
  const hasV2 = basisInfo.hasV2 || reportedInfo.hasV2;
  const mixed =
    hasV1 && hasV2 ? blockerOf(SPENDING_STEP, "mixed_spending_versions") : [];
  const mappedEntries = Object.entries(entry).map(
    ([key, val]): [string, unknown] => {
      if (key === "basis") {
        return ["basis", basisInfo.mapped];
      }
      return key === "reported" ? ["hasCompleteCostData", val] : [key, val];
    }
  );
  return {
    blockers: [...reportedInfo.blockers, ...mixed],
    hasV1,
    hasV2,
    isRewritten: hasV1,
    transformed: Object.fromEntries(mappedEntries),
  };
};

const isDayShapeValid = (
  raw: Record<string, unknown>,
  expectedDay: string
): boolean => {
  if ("day" in raw && raw.day !== expectedDay) {
    return false;
  }
  if (
    "unsettled" in raw &&
    (typeof raw.unsettled !== "number" || !Number.isFinite(raw.unsettled))
  ) {
    return false;
  }
  if ("byKind" in raw && !Array.isArray(raw.byKind)) {
    return false;
  }
  return !("byProvider" in raw) || Array.isArray(raw.byProvider);
};

interface DayFileOutcome {
  readonly blockers: MigrationBlocker[];
  readonly hasV1: boolean;
  readonly hasV2: boolean;
  readonly plan?: SpendingDayPlan;
}

const evaluateDayObject = (options: {
  readonly expectedDay: string;
  readonly mode: number;
  readonly name: string;
  readonly path: string;
  readonly raw: Record<string, unknown>;
}): DayFileOutcome => {
  if (!isDayShapeValid(options.raw, options.expectedDay)) {
    return {
      blockers: blockerOf(SPENDING_STEP, "spending_malformed"),
      hasV1: false,
      hasV2: false,
    };
  }
  const providers = Array.isArray(options.raw.byProvider)
    ? options.raw.byProvider.map(transformProviderEntry)
    : [];
  const hasV1 = providers.some((p: ProviderOutcome): boolean => p.hasV1);
  const hasV2 = providers.some((p: ProviderOutcome): boolean => p.hasV2);
  const mixed =
    hasV1 && hasV2 ? blockerOf(SPENDING_STEP, "mixed_spending_versions") : [];
  const transformed =
    "byProvider" in options.raw
      ? {
          ...options.raw,
          byProvider: providers.map((p: ProviderOutcome) => p.transformed),
        }
      : options.raw;
  return {
    blockers: [
      ...providers.flatMap((p: ProviderOutcome) => p.blockers),
      ...mixed,
    ],
    hasV1,
    hasV2,
    plan: {
      canonicalJson: JSON.stringify(canonicalizeValue(transformed)),
      mode: options.mode,
      name: options.name,
      path: options.path,
      rewritten: providers.filter(
        (p: ProviderOutcome): boolean => p.isRewritten
      ).length,
      transformedJson: `${JSON.stringify(transformed, undefined, JSON_INDENT)}\n`,
    },
  };
};

const parseDayJson = (
  bytes: Uint8Array
): {
  readonly blocker?: MigrationBlocker;
  readonly raw?: Record<string, unknown>;
} => {
  let text: string;
  try {
    text = utf8Fatal.decode(bytes);
  } catch {
    return { blocker: { code: "invalid_utf8", step: SPENDING_STEP } };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed)
      ? { raw: parsed }
      : { blocker: { code: "spending_malformed", step: SPENDING_STEP } };
  } catch {
    return { blocker: { code: "spending_malformed", step: SPENDING_STEP } };
  }
};

const inspectDayFile = async (
  dirPath: string,
  name: string,
  shouldCheckHardlinks: boolean
): Promise<DayFileOutcome> => {
  const path = join(dirPath, name);
  const file = await inspectRegularFile(
    path,
    SPENDING_STEP,
    shouldCheckHardlinks
  );
  if (file.blockers.length > ZERO_COUNT || file.stat === undefined) {
    return { blockers: file.blockers, hasV1: false, hasV2: false };
  }
  const expectedDay = DAY_FILE_RE.exec(name)?.groups?.day;
  if (expectedDay === undefined) {
    return {
      blockers: blockerOf(SPENDING_STEP, "unexpected_spending_entry"),
      hasV1: false,
      hasV2: false,
    };
  }
  const parsed = parseDayJson(await readFile(path));
  return parsed.raw === undefined
    ? {
        blockers: parsed.blocker === undefined ? [] : [parsed.blocker],
        hasV1: false,
        hasV2: false,
      }
    : evaluateDayObject({
        expectedDay,
        mode: modeBitsOf(file.stat.mode),
        name,
        path,
        raw: parsed.raw,
      });
};

const spendingFormatOf = (hasV1: boolean, hasV2: boolean): NamingFormat => {
  if (hasV1 && hasV2) {
    return "neutral";
  }
  if (hasV1) {
    return "v1";
  }
  return hasV2 ? "v2" : "neutral";
};

const summarizeSpendingOutcomes = (
  outcomes: readonly DayFileOutcome[]
): SpendingInspection => {
  const hasV1 = outcomes.some((o: DayFileOutcome): boolean => o.hasV1);
  const hasV2 = outcomes.some((o: DayFileOutcome): boolean => o.hasV2);
  const mixed =
    hasV1 && hasV2 ? blockerOf(SPENDING_STEP, "mixed_spending_versions") : [];
  const blockers = [...outcomes.flatMap((o) => o.blockers), ...mixed];
  const plans = outcomes
    .map((o) => o.plan)
    .filter((p): p is SpendingDayPlan => p !== undefined);
  const filesRewritten = plans.filter((p) => p.rewritten > ZERO_COUNT).length;
  const providersRewritten = plans.reduce(
    (sum: number, p: SpendingDayPlan): number => sum + p.rewritten,
    ZERO_COUNT
  );
  return {
    format: spendingFormatOf(hasV1, hasV2),
    plans: blockers.length === ZERO_COUNT ? plans : undefined,
    report: migrationReportOf(
      {
        "n4.spending.files_rewritten": filesRewritten,
        "n4.spending.providers_rewritten": providersRewritten,
      },
      blockers
    ),
  };
};

const inspectSpendingEntries = async (
  dirPath: string,
  shouldCheckHardlinks: boolean
): Promise<SpendingInspection> => {
  const names = (await readdir(dirPath)).toSorted(compareStrings);
  const outcomes = await Promise.all(
    names.map(
      async (name: string) =>
        await inspectDayFile(dirPath, name, shouldCheckHardlinks)
    )
  );
  return summarizeSpendingOutcomes(outcomes);
};

const inspectNamingSpending = async (
  roots: MigrationRoots,
  shouldCheckHardlinks: boolean
): Promise<SpendingInspection> => {
  const dirPath = join(roots.state, SPENDING_DIR);
  const dirStat = await readLstat(dirPath);
  if (dirStat === undefined) {
    return { format: "absent", report: migrationReportOf() };
  }
  if (dirStat.isSymbolicLink()) {
    return {
      format: "neutral",
      report: migrationReportOf(
        {},
        blockerOf(SPENDING_STEP, "symlink_not_allowed")
      ),
    };
  }
  return dirStat.isDirectory()
    ? await inspectSpendingEntries(dirPath, shouldCheckHardlinks)
    : {
        format: "neutral",
        report: migrationReportOf(
          {},
          blockerOf(SPENDING_STEP, "spending_not_directory")
        ),
      };
};

const stageNamingSpending = async (
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const inspected = await inspectNamingSpending(staging, true);
  if (inspected.plans === undefined) {
    return inspected.report;
  }
  const toWrite = inspected.plans.filter(
    (plan: SpendingDayPlan): boolean => plan.rewritten > ZERO_COUNT
  );
  await Promise.all(
    toWrite.map(
      async (plan: SpendingDayPlan): Promise<void> =>
        await writeFileAtomicWithMode(
          plan.path,
          plan.transformedJson,
          plan.mode
        )
    )
  );
  return inspected.report;
};

const verifyNamingSpending = async (
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const inspected = await inspectNamingSpending(staging, true);
  if (inspected.report.blockers.length > ZERO_COUNT) {
    return inspected.report;
  }
  return inspected.format === "v1"
    ? migrationReportOf({}, blockerOf(SPENDING_STEP, "retired_spending_fields"))
    : inspected.report;
};

const checkSpendingParity = (
  srcPlans: readonly SpendingDayPlan[] | undefined,
  stgPlans: readonly SpendingDayPlan[] | undefined
): MigrationBlocker[] => {
  if (srcPlans === undefined && stgPlans === undefined) {
    return [];
  }
  const isMatch =
    srcPlans !== undefined &&
    stgPlans !== undefined &&
    srcPlans.length === stgPlans.length &&
    srcPlans.every((src, idx): boolean => {
      const stg = stgPlans[idx];
      return (
        stg !== undefined &&
        src.name === stg.name &&
        src.mode === stg.mode &&
        src.canonicalJson === stg.canonicalJson
      );
    });
  return isMatch ? [] : blockerOf(SPENDING_STEP, "spending_parity_mismatch");
};

export type { SpendingDayPlan };
export {
  checkSpendingParity,
  inspectNamingSpending,
  stageNamingSpending,
  verifyNamingSpending,
};
