// Biome evaluation for post-land door measurement: changed files (YAML/Markdown included) plus ceilings.

import { readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { z } from "zod";
import type { GateFinding } from "../gates/findings-baseline";
import {
  baselineProblemsOf,
  findingCountsOf,
} from "../gates/findings-baseline";
import {
  assertCompleteBiomeReport,
  scopedBiomeProblemsOf,
  TS_BASELINES,
} from "../gates/ts-static";
import type { CheckMeasurement } from "./door-measure-checks";
import {
  classifyCheckOutcomeOf,
  clipLineOf,
  existingPathsIn,
  firstFailureLineOf,
  isPresent,
  runCommandInWorktree,
  timeoutOutcomeOf,
} from "./door-measure-checks";

interface BiomeShaEval {
  baselineAtSha: Record<string, number>;
  ceilingProblemsAtSha: string[];
  findingsAtSha: GateFinding[];
  isGlobal: boolean;
  isTimedOut: boolean;
  timeoutMs: number;
  wallMs: number;
}

const OptionalCount = z.number().optional();
const BiomeSummarySchema = z.object({
  diagnosticsNotPrinted: OptionalCount,
  errors: OptionalCount,
  skipped: OptionalCount,
  unchanged: OptionalCount,
  warnings: OptionalCount,
});

const BiomeReportSchema = z.object({
  command: z.string().optional(),
  diagnostics: z.array(
    z.object({
      category: z.string(),
      location: z
        .object({
          path: z.string().optional(),
          start: z.object({ line: z.number() }).optional(),
        })
        .optional(),
      message: z.string(),
      severity: z.string(),
    })
  ),
  error: z.boolean().optional(),
  message: z.string().optional(),
  summary: BiomeSummarySchema.optional(),
});

const BaselineSchema = z.record(z.string(), z.number());
const BIOME_GLOBAL_PATH =
  /^(?:biome\.json$|rules\/biome\/|scripts\/gates\/biome-baseline\.json$)/u;

const readBiomeFindingsIn = (
  worktree: string,
  paths: readonly string[],
  now: () => number,
  timeoutMs: number
): { findings: GateFinding[]; isTimedOut: boolean } => {
  const args = [
    join(worktree, "node_modules/.bin/biome"),
    "check",
    "--reporter=json",
    "--max-diagnostics=none",
    ...(paths.length > 0 ? ["--no-errors-on-unmatched", ...paths] : []),
  ];
  const { isTimedOut, result: res } = runCommandInWorktree(
    worktree,
    args,
    now,
    timeoutMs
  );
  if (isTimedOut) {
    return { findings: [], isTimedOut: true };
  }
  if (res.code !== 0 && res.code !== 1) {
    throw new Error(
      `biome exited ${res.code}: ${firstFailureLineOf(res.stdout, res.stderr)}`
    );
  }
  const report = BiomeReportSchema.parse(JSON.parse(res.stdout));
  if (report.error === true) {
    throw new Error(report.message ?? "Biome returned an error report");
  }
  const findings: GateFinding[] = report.diagnostics
    .filter((d): boolean => ["error", "fatal", "warning"].includes(d.severity))
    .map((d): GateFinding => {
      const rawPath = d.location?.path ?? "biome.json";
      const normalized = rawPath.startsWith("/")
        ? relative(worktree, rawPath)
        : rawPath;
      return {
        key:
          d.category === "plugin" ? `${normalized}:${d.message}` : d.category,
        line: Math.max(1, d.location?.start?.line ?? 1),
        message: `${d.category}: ${d.message}`,
        path: normalized,
      };
    });
  assertCompleteBiomeReport(report, findings, false);
  return { findings, isTimedOut: false };
};

const readBiomeBaselineIn = async (
  worktree: string
): Promise<Record<string, number>> => {
  const file = join(worktree, TS_BASELINES.biome);
  if (!(await isPresent(file))) {
    return {};
  }
  return BaselineSchema.parse(JSON.parse(await readFile(file, "utf8")));
};

const formatFirstBiomeFindingOf = (
  findings: readonly GateFinding[],
  failingKeys: ReadonlySet<string>,
  fallback: string
): string => {
  const hit = findings.find((f: GateFinding): boolean =>
    failingKeys.has(f.key)
  );
  return hit
    ? clipLineOf(`${hit.path}:${hit.line}: ${hit.message}`)
    : clipLineOf(fallback);
};

const failingKeysOf = (
  baseline: Record<string, number>,
  actual: Record<string, number>
): Set<string> =>
  new Set(
    Object.entries(actual)
      .filter(
        ([key, count]: [string, number]): boolean =>
          count > (baseline[key] ?? 0)
      )
      .map(([key]: [string, number]): string => key)
  );

const risingKeysOf = (
  before: readonly GateFinding[],
  after: readonly GateFinding[]
): Set<string> =>
  failingKeysOf(findingCountsOf([...before]), findingCountsOf([...after]));

const evaluateBiomeAtSha = async (
  worktree: string,
  changed: readonly string[],
  now: () => number,
  timeoutMs: number
): Promise<BiomeShaEval> => {
  const started = now();
  const isGlobal = changed.some((file: string): boolean =>
    BIOME_GLOBAL_PATH.test(file)
  );
  const presentAtSha = await existingPathsIn(worktree, changed);
  const scan =
    isGlobal || presentAtSha.length > 0
      ? readBiomeFindingsIn(
          worktree,
          isGlobal ? [] : presentAtSha,
          now,
          timeoutMs
        )
      : { findings: [], isTimedOut: false };
  const baselineAtSha = await readBiomeBaselineIn(worktree);
  const actualAtSha = findingCountsOf(scan.findings);
  const ceilingProblemsAtSha = isGlobal
    ? baselineProblemsOf(baselineAtSha, actualAtSha)
    : Object.entries(actualAtSha).flatMap(
        ([key, count]: [string, number]): string[] =>
          count > (baselineAtSha[key] ?? 0)
            ? [
                `${key}: ${count} findings, ceiling ${baselineAtSha[key] ?? 0}; remove new findings`,
              ]
            : []
      );
  return {
    baselineAtSha,
    ceilingProblemsAtSha,
    findingsAtSha: scan.findings,
    isGlobal,
    isTimedOut: scan.isTimedOut,
    timeoutMs,
    wallMs: now() - started,
  };
};

const defaultBiomeOutcomeOf = (
  biomeAtSha: BiomeShaEval,
  hasParent: boolean
): CheckMeasurement => {
  if (biomeAtSha.isTimedOut) {
    return timeoutOutcomeOf(biomeAtSha.timeoutMs, biomeAtSha.wallMs);
  }
  return biomeAtSha.ceilingProblemsAtSha.length > 0
    ? classifyCheckOutcomeOf({
        firstFailureLine: formatFirstBiomeFindingOf(
          biomeAtSha.findingsAtSha,
          failingKeysOf(
            biomeAtSha.baselineAtSha,
            findingCountsOf(biomeAtSha.findingsAtSha)
          ),
          biomeAtSha.ceilingProblemsAtSha[0] ?? "biome ceiling exceeded"
        ),
        hasParent,
        isFailedAtSha: true,
        wallMs: biomeAtSha.wallMs,
      })
    : { result: "pass", wallMs: Math.round(biomeAtSha.wallMs) };
};

const finalizeScopedBiomeOf = (input: {
  baselineAtParent: Record<string, number>;
  findingsAtParent: GateFinding[];
  shaEval: BiomeShaEval;
  totalWall: number;
}): CheckMeasurement => {
  const { baselineAtParent, findingsAtParent, shaEval, totalWall } = input;
  const deltaProblems = scopedBiomeProblemsOf(
    findingsAtParent,
    shaEval.findingsAtSha
  );
  if (deltaProblems.length > 0) {
    const rising = risingKeysOf(findingsAtParent, shaEval.findingsAtSha);
    const ceilingBreaking = failingKeysOf(
      shaEval.baselineAtSha,
      findingCountsOf(shaEval.findingsAtSha)
    );
    const priority = new Set(
      [...rising].filter((key: string): boolean => ceilingBreaking.has(key))
    );
    return {
      firstFailureLine: formatFirstBiomeFindingOf(
        shaEval.findingsAtSha,
        priority.size > 0 ? priority : rising,
        deltaProblems[0] ?? "new biome finding"
      ),
      origin: "new",
      result: "fail",
      wallMs: totalWall,
    };
  }
  if (shaEval.ceilingProblemsAtSha.length === 0) {
    return { result: "pass", wallMs: totalWall };
  }
  const actualAtSha = findingCountsOf(shaEval.findingsAtSha);
  const hasParentCeilingFailure =
    failingKeysOf(baselineAtParent, findingCountsOf(findingsAtParent)).size > 0;
  return classifyCheckOutcomeOf({
    firstFailureLine: formatFirstBiomeFindingOf(
      shaEval.findingsAtSha,
      failingKeysOf(shaEval.baselineAtSha, actualAtSha),
      shaEval.ceilingProblemsAtSha[0] ?? "biome ceiling exceeded"
    ),
    hasParent: true,
    isFailedAtSha: true,
    isParentPassed: !hasParentCeilingFailure,
    wallMs: totalWall,
  });
};

const finalizeBiomeAtParent = async (
  worktree: string,
  changed: readonly string[],
  shaEval: BiomeShaEval,
  now: () => number
): Promise<CheckMeasurement> => {
  const started = now();
  const presentAtParent = await existingPathsIn(worktree, changed);
  const scan =
    shaEval.isGlobal || presentAtParent.length > 0
      ? readBiomeFindingsIn(
          worktree,
          shaEval.isGlobal ? [] : presentAtParent,
          now,
          shaEval.timeoutMs
        )
      : { findings: [], isTimedOut: false };
  const totalWall = Math.round(shaEval.wallMs + (now() - started));
  if (scan.isTimedOut) {
    return timeoutOutcomeOf(shaEval.timeoutMs, totalWall);
  }
  const baselineAtParent = await readBiomeBaselineIn(worktree);
  if (!shaEval.isGlobal) {
    return finalizeScopedBiomeOf({
      baselineAtParent,
      findingsAtParent: scan.findings,
      shaEval,
      totalWall,
    });
  }
  if (shaEval.ceilingProblemsAtSha.length === 0) {
    return { result: "pass", wallMs: totalWall };
  }
  const actualAtSha = findingCountsOf(shaEval.findingsAtSha);
  const actualAtParent = findingCountsOf(scan.findings);
  const failingAtSha = failingKeysOf(shaEval.baselineAtSha, actualAtSha);
  const failingAtParent = failingKeysOf(baselineAtParent, actualAtParent);
  const newGlobalKeys = new Set(
    [...failingAtSha].filter(
      (key: string): boolean =>
        !failingAtParent.has(key) ||
        (actualAtSha[key] ?? 0) > (actualAtParent[key] ?? 0)
    )
  );
  const isNewGlobalFailure =
    newGlobalKeys.size > 0 ||
    baselineProblemsOf(baselineAtParent, actualAtParent).length === 0;
  return classifyCheckOutcomeOf({
    firstFailureLine: formatFirstBiomeFindingOf(
      shaEval.findingsAtSha,
      newGlobalKeys.size > 0 ? newGlobalKeys : failingAtSha,
      shaEval.ceilingProblemsAtSha[0] ?? "biome baseline exceeded"
    ),
    hasParent: true,
    isFailedAtSha: true,
    isParentPassed: isNewGlobalFailure,
    wallMs: totalWall,
  });
};

export type { BiomeShaEval };
export { defaultBiomeOutcomeOf, evaluateBiomeAtSha, finalizeBiomeAtParent };
