// Pure selection, output parsing, evaluation, new-vs-inherited diffing and refusal formatting for the pre-land door static gate.

import { swiftGateStepsOf } from "../gates/swift-check-steps";
import type { CommandRun, FailureOrigin } from "./door-measure-checks";
import { clipLineOf, firstFailureLineOf } from "./door-measure-checks";
import { ZERO_EXIT } from "./door-worktree";

type GateCheckName = "biome" | "naming" | "swift-ast" | "swift-lint";
type GateCheckResult = "error" | "fail" | "pass" | "skipped" | "timeout";

interface GateCheckOutcome {
  firstFailureLine?: string;
  origin?: FailureOrigin;
  result: GateCheckResult;
  wallMs: number;
}

interface DoorGateSelection {
  hasBiome: boolean;
  hasNaming: boolean;
  hasSwiftAst: boolean;
  hasSwiftLint: boolean;
}

interface FindingCeilingEntry {
  ceiling: number;
  count: number;
  line: string;
}

interface ParsedFindingGate {
  counts: Record<string, FindingCeilingEntry>;
  diagnostics: string[];
  otherProblems: string[];
}

interface CachedNamingResult {
  failures: Record<string, unknown>;
  isPassed: boolean;
}

interface CachedFindingResult {
  isPassed: boolean;
  parsed: ParsedFindingGate;
}

type ParsedNamingEval =
  | { kind: "error"; line: string; wallMs: number }
  | {
      failures: Record<string, unknown>;
      kind: "fail";
      line: string;
      wallMs: number;
    }
  | { kind: "pass"; wallMs: number }
  | { kind: "timeout"; line: string; wallMs: number };

type ParsedSwiftEval =
  | { kind: "error"; line: string; wallMs: number }
  | { kind: "fail"; line: string; parsed: ParsedFindingGate; wallMs: number }
  | { kind: "pass"; wallMs: number }
  | { kind: "timeout"; line: string; wallMs: number };

interface DoorGateReport {
  base: string;
  baseTree: string;
  candidateTree: string;
  checks: Record<GateCheckName, GateCheckOutcome>;
  error?: string;
  installMs: number;
  isBaseCacheHit: boolean;
  pr?: string;
  verdict: "allow" | "infra-error" | "refuse" | "skipped";
  wallMs: number;
}

const FINDING_COUNT_LINE =
  /^(?<key>.+):\s+(?<count>\d+)\s+findings,\s+ceiling\s+(?<ceiling>\d+);/u;
const FILE_DIAGNOSTIC_LINE =
  /^(?<path>[^:\s][^:]*):(?<line>\d+):\s+(?<msg>.+)$/u;
const LINE_BREAK = /\r?\n/u;
const SHORT_SHA_LEN = 12;
const NAMING_ITEM_PATH_IDX = 0;
const NAMING_ITEM_LINE_IDX = 1;
const NAMING_ITEM_TOKEN_IDX = 3;
const FINDING_GATE_RUNNER_FILE = "scripts/gates/findings-baseline.ts";

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Chooses the fast pre-land static checks for `changed`. Reuses `swiftGateStepsOf` for Swift rules. Pure. */
const selectDoorGateChecksOf = (
  changed: readonly string[],
  platform: NodeJS.Platform = process.platform
): DoorGateSelection => {
  const swiftSteps = swiftGateStepsOf([...changed], false, platform);
  return {
    hasBiome: true,
    hasNaming: true,
    hasSwiftAst: "swift ast" in swiftSteps,
    hasSwiftLint: "swiftlint" in swiftSteps,
  };
};

/** Parses `tools/life-naming.py --check-all` stdout JSON; returns `undefined` on non-JSON or crash output. Pure. */
const parseNamingReport = (
  stdout: string
): Record<string, unknown> | undefined => {
  const trimmed = stdout.trim();
  if (!trimmed.startsWith("{")) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isPlainRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const normalizeNamingArrayItemOf = (item: unknown): string => {
  if (typeof item === "string") {
    return item;
  }
  if (
    Array.isArray(item) &&
    typeof item[NAMING_ITEM_PATH_IDX] === "string" &&
    typeof item[NAMING_ITEM_LINE_IDX] === "number"
  ) {
    // Drop line/column offsets so line shifts in an unchanged file stay inherited while added hits still raise counts.
    return JSON.stringify([
      item[NAMING_ITEM_PATH_IDX],
      ...item.slice(NAMING_ITEM_TOKEN_IDX),
    ]);
  }
  return JSON.stringify(item);
};

const formatNamingArrayItemOf = (item: unknown): string => {
  if (typeof item === "string") {
    return item;
  }
  if (
    Array.isArray(item) &&
    typeof item[NAMING_ITEM_PATH_IDX] === "string" &&
    typeof item[NAMING_ITEM_LINE_IDX] === "number"
  ) {
    const token = item[NAMING_ITEM_TOKEN_IDX];
    const suffix = typeof token === "string" ? `: ${token}` : "";
    return `${item[NAMING_ITEM_PATH_IDX]}:${item[NAMING_ITEM_LINE_IDX]}${suffix}`;
  }
  return JSON.stringify(item);
};

const countNormalizedItemsOf = (
  items: readonly unknown[]
): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = normalizeNamingArrayItemOf(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
};

const diffNamingArraySectionOf = (
  section: string,
  baseVal: unknown,
  candItems: readonly unknown[]
): string | undefined => {
  const baseCounts = Array.isArray(baseVal)
    ? countNormalizedItemsOf(baseVal)
    : new Map<string, number>();
  const seen = new Map<string, number>();
  for (const item of candItems) {
    const key = normalizeNamingArrayItemOf(item);
    const next = (seen.get(key) ?? 0) + 1;
    seen.set(key, next);
    if (next > (baseCounts.get(key) ?? 0)) {
      return clipLineOf(`${section}: ${formatNamingArrayItemOf(item)}`);
    }
  }
  return undefined;
};

const diffNamingObjectSectionOf = (
  section: string,
  baseVal: unknown,
  candObj: Record<string, unknown>
): string | undefined => {
  const baseObj = isPlainRecord(baseVal) ? baseVal : {};
  for (const [bucket, digest] of Object.entries(candObj)) {
    if (baseObj[bucket] !== digest) {
      return clipLineOf(`${section}: ${bucket}`);
    }
  }
  return undefined;
};

/**
 * Compares candidate naming failures against main's tip. Returns the first NEW diagnostic if candidate
 * introduces or raises any failure not present on main, or `undefined` when all failures are inherited. Pure.
 */
const diffNamingFailuresOf = (
  baseFailures: Record<string, unknown>,
  candFailures: Record<string, unknown>
): string | undefined => {
  for (const [section, candVal] of Object.entries(candFailures)) {
    const baseVal = baseFailures[section];
    if (Array.isArray(candVal)) {
      const hit = diffNamingArraySectionOf(section, baseVal, candVal);
      if (hit !== undefined) {
        return hit;
      }
    } else if (isPlainRecord(candVal)) {
      const hit = diffNamingObjectSectionOf(section, baseVal, candVal);
      if (hit !== undefined) {
        return hit;
      }
    } else if (JSON.stringify(baseVal) !== JSON.stringify(candVal)) {
      return clipLineOf(`${section}: ${String(candVal)}`);
    }
  }
  return undefined;
};

const classifyFindingLine = (
  line: string,
  prefix: string,
  baselineFile: string,
  out: ParsedFindingGate
): void => {
  if (line.startsWith(prefix)) {
    const detail = line.slice(prefix.length).trim();
    const match = FINDING_COUNT_LINE.exec(detail);
    if (match?.groups?.key) {
      out.counts[match.groups.key] = {
        ceiling: Number(match.groups.ceiling),
        count: Number(match.groups.count),
        line: detail,
      };
    } else if (detail) {
      out.otherProblems.push(detail);
    }
    return;
  }
  const diag = FILE_DIAGNOSTIC_LINE.exec(line);
  if (
    diag?.groups?.path &&
    diag.groups.path !== baselineFile &&
    diag.groups.path !== FINDING_GATE_RUNNER_FILE
  ) {
    out.diagnostics.push(line);
  }
};

/** Parses `checkFindingBaseline` stderr for `swift-ast.ts` or `swift-lint.ts`. Pure. */
const parseFindingGateStderr = (
  baselineFile: string,
  stderr: string
): ParsedFindingGate => {
  const prefix = `${baselineFile}:1: `;
  const parsed: ParsedFindingGate = {
    counts: {},
    diagnostics: [],
    otherProblems: [],
  };
  for (const raw of stderr.split(LINE_BREAK)) {
    const line = raw.trim();
    if (line.length > 0) {
      classifyFindingLine(line, prefix, baselineFile, parsed);
    }
  }
  return parsed;
};

const hasParsedProblems = (parsed: ParsedFindingGate): boolean =>
  Object.keys(parsed.counts).length > 0 || parsed.otherProblems.length > 0;

const matchingDiagnosticForKeyOf = (
  key: string,
  diagnostics: readonly string[]
): string | undefined => {
  const ruleToken = key.includes("/") ? (key.split("/").at(-1) ?? key) : key;
  const baseRule = ruleToken.includes(":")
    ? (ruleToken.split(":")[0] ?? ruleToken)
    : ruleToken;
  return diagnostics.find((line: string): boolean => line.includes(baseRule));
};

/**
 * Compares candidate Swift AST / SwiftLint baseline problems against main's tip. Returns the first NEW
 * diagnostic (when a rule newly exceeds ceiling, its count rises above main, or a new baseline problem appears),
 * or `undefined` when every problem is inherited. Pure.
 */
const diffFindingGateOf = (
  baseParsed: ParsedFindingGate,
  candParsed: ParsedFindingGate
): string | undefined => {
  for (const [key, cand] of Object.entries(candParsed.counts)) {
    const baseEntry = baseParsed.counts[key];
    if (baseEntry === undefined || cand.count > baseEntry.count) {
      const fileHit = matchingDiagnosticForKeyOf(key, candParsed.diagnostics);
      if (fileHit !== undefined) {
        return clipLineOf(fileHit);
      }
      const delta =
        baseEntry === undefined ? "" : ` (was ${baseEntry.count} on main)`;
      return clipLineOf(`${cand.line}${delta}`);
    }
  }
  const baseOther = new Set(baseParsed.otherProblems);
  for (const problem of candParsed.otherProblems) {
    if (!baseOther.has(problem)) {
      return clipLineOf(problem);
    }
  }
  return undefined;
};

const firstParsedProblemLineOf = (parsed: ParsedFindingGate): string => {
  const firstCount = Object.values(parsed.counts)[0]?.line;
  return clipLineOf(
    firstCount ?? parsed.otherProblems[0] ?? "finding baseline exceeded"
  );
};

const evaluateNamingRunOf = (run: CommandRun): ParsedNamingEval => {
  const wallMs = Math.round(run.wallMs);
  if (run.isTimedOut) {
    return {
      kind: "timeout",
      line: `timed out after ${run.timeoutMs}ms`,
      wallMs,
    };
  }
  if (run.result.code === ZERO_EXIT) {
    return { kind: "pass", wallMs };
  }
  const parsed = parseNamingReport(run.result.stdout);
  if (parsed === undefined || Object.keys(parsed).length === 0) {
    return {
      kind: "error",
      line: firstFailureLineOf(run.result.stdout, run.result.stderr),
      wallMs,
    };
  }
  return {
    failures: parsed,
    kind: "fail",
    line: firstFailureLineOf(run.result.stdout, run.result.stderr),
    wallMs,
  };
};

const evaluateSwiftRunOf = (
  baselineFile: string,
  run: CommandRun
): ParsedSwiftEval => {
  const wallMs = Math.round(run.wallMs);
  if (run.isTimedOut) {
    return {
      kind: "timeout",
      line: `timed out after ${run.timeoutMs}ms`,
      wallMs,
    };
  }
  if (run.result.code === ZERO_EXIT) {
    return { kind: "pass", wallMs };
  }
  const parsed = parseFindingGateStderr(baselineFile, run.result.stderr);
  if (!hasParsedProblems(parsed)) {
    return {
      kind: "error",
      line: firstFailureLineOf(run.result.stdout, run.result.stderr),
      wallMs,
    };
  }
  return {
    kind: "fail",
    line: firstParsedProblemLineOf(parsed),
    parsed,
    wallMs,
  };
};

const EMPTY_FINDING_GATE: ParsedFindingGate = {
  counts: {},
  diagnostics: [],
  otherProblems: [],
};

const baseNamingFailuresOf = (
  base: CachedNamingResult | ParsedNamingEval
): Record<string, unknown> => {
  if ("kind" in base) {
    return base.kind === "fail" ? base.failures : {};
  }
  return base.isPassed ? {} : base.failures;
};

const baseSwiftParsedOf = (
  base: CachedFindingResult | ParsedSwiftEval
): ParsedFindingGate => {
  if ("kind" in base) {
    return base.kind === "fail" ? base.parsed : EMPTY_FINDING_GATE;
  }
  return base.isPassed ? EMPTY_FINDING_GATE : base.parsed;
};

const resolveNamingWithBase = (
  cand: ParsedNamingEval,
  base: CachedNamingResult | ParsedNamingEval | undefined
): GateCheckOutcome => {
  if (cand.kind === "pass") {
    return { result: "pass", wallMs: cand.wallMs };
  }
  if (cand.kind === "timeout" || cand.kind === "error") {
    return {
      firstFailureLine: cand.line,
      result: cand.kind,
      wallMs: cand.wallMs,
    };
  }
  if (base === undefined) {
    return {
      firstFailureLine: "base naming check unavailable",
      result: "error",
      wallMs: cand.wallMs,
    };
  }
  if ("kind" in base && (base.kind === "timeout" || base.kind === "error")) {
    return {
      firstFailureLine: `base ${base.line}`,
      result: base.kind,
      wallMs: cand.wallMs,
    };
  }
  const newLine = diffNamingFailuresOf(
    baseNamingFailuresOf(base),
    cand.failures
  );
  return {
    firstFailureLine: newLine ?? cand.line,
    origin: newLine === undefined ? "inherited" : "new",
    result: "fail",
    wallMs: cand.wallMs,
  };
};

const resolveSwiftWithBase = (
  cand: ParsedSwiftEval | undefined,
  base: CachedFindingResult | ParsedSwiftEval | undefined
): GateCheckOutcome => {
  if (cand === undefined) {
    return { result: "skipped", wallMs: 0 };
  }
  if (cand.kind === "pass") {
    return { result: "pass", wallMs: cand.wallMs };
  }
  if (cand.kind === "timeout" || cand.kind === "error") {
    return {
      firstFailureLine: cand.line,
      result: cand.kind,
      wallMs: cand.wallMs,
    };
  }
  if (base === undefined) {
    return {
      firstFailureLine: "base check unavailable",
      result: "error",
      wallMs: cand.wallMs,
    };
  }
  if ("kind" in base && (base.kind === "timeout" || base.kind === "error")) {
    return {
      firstFailureLine: `base ${base.line}`,
      result: base.kind,
      wallMs: cand.wallMs,
    };
  }
  const newLine = diffFindingGateOf(baseSwiftParsedOf(base), cand.parsed);
  return {
    firstFailureLine: newLine ?? cand.line,
    origin: newLine === undefined ? "inherited" : "new",
    result: "fail",
    wallMs: cand.wallMs,
  };
};

/** Formats the refusal message naming every check with a new failure and its first diagnostic. Pure. */
const formatRefusalMessageOf = (report: DoorGateReport): string => {
  const target =
    report.pr !== undefined && report.pr.length > 0
      ? `PR #${report.pr}`
      : "merge";
  const treeShort = report.candidateTree.slice(0, SHORT_SHA_LEN);
  const lines = Object.entries(report.checks)
    .filter(
      ([, outcome]: [string, GateCheckOutcome]): boolean =>
        outcome.result === "fail" && outcome.origin === "new"
    )
    .map(
      ([name, outcome]: [string, GateCheckOutcome]): string =>
        `  - ${name}: ${outcome.firstFailureLine ?? "failed"}`
    );
  return [
    `Refusing to merge ${target} into main: new static check failure(s) on merged tree ${treeShort}:`,
    ...lines,
  ].join("\n");
};

export type {
  CachedFindingResult,
  CachedNamingResult,
  DoorGateReport,
  DoorGateSelection,
  FindingCeilingEntry,
  GateCheckName,
  GateCheckOutcome,
  GateCheckResult,
  ParsedFindingGate,
  ParsedNamingEval,
  ParsedSwiftEval,
};
export {
  diffFindingGateOf,
  diffNamingFailuresOf,
  evaluateNamingRunOf,
  evaluateSwiftRunOf,
  firstParsedProblemLineOf,
  formatRefusalMessageOf,
  hasParsedProblems,
  parseFindingGateStderr,
  parseNamingReport,
  resolveNamingWithBase,
  resolveSwiftWithBase,
  selectDoorGateChecksOf,
};
