// Fixed static check evaluators for post-land door measurement: Biome (changed files + ceilings),
// repo gate test selection and JUnit failure parsing, and structured first-failure-line extraction.

import { access, readFile, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { sliceWellFormedOf } from "@life/server/src/core/clip-words";
import { z } from "zod";
import {
  DESIGN_TESTS,
  isDesignFile,
  isSwiftWire,
  NON_IMPORT_EDGES,
  PRODUCTION_STATIC_TESTS,
  SWIFT_DIR,
  WIRE_STATIC_TESTS,
} from "../gates/check-scope";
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
import { execSyncResult } from "../shared/script-cli";
import { mapPool } from "../shared/worker-pool";

type CheckName = "biome" | "dupes" | "gate-tests" | "naming";
type FailureOrigin = "inherited" | "new";
type CheckResult = "fail" | "pass";

interface CheckMeasurement {
  firstFailureLine?: string;
  origin?: FailureOrigin;
  result: CheckResult;
  wallMs: number;
}

interface CommandResult {
  code: number;
  stderr: string;
  stdout: string;
}

interface JunitFailure {
  file: string;
  line: string;
}

interface BiomeShaEval {
  baselineAtSha: Record<string, number>;
  ceilingProblemsAtSha: string[];
  findingsAtSha: GateFinding[];
  isGlobal: boolean;
  wallMs: number;
}

interface GateTestsRun {
  code: number;
  failures: JunitFailure[];
  stderr: string;
  stdout: string;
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

const ZERO_EXIT = 0;
const SINGLE_WORKER = 1;
const GATE_TEST_WORKERS = 4;
const MAX_LINE_LENGTH = 240;
const WHITESPACE = /\s+/gu;
const LINE_BREAK = /\r?\n/u;
const COMMAND_ECHO = /^\$\s+/u;
const BIOME_SUPPRESSION_EXT = /\.(?:tsx?|jsx?|mjs|cjs|css|jsonc?)$/u;
const SWIFT_EXT = /\.swift$/u;
const DOC_OR_RULE =
  /^(?:AGENTS\.md|CONTRIBUTING\.md|SECURITY\.md|\.claude\/rules\/|docs\/)/u;
const WHAT_LEAVES_PATH =
  /^(?:apps\/(?:server|voice-server|push-relay|web-relay|design)\/|packages\/|scripts\/|tools\/|SECURITY\.md$)/u;
const DESIGN_SYSTEM_PATH =
  /^(?:apps\/ios\/Life\/DesignSystem\/|apps\/design\/|docs\/design\/)/u;
const BASELINE_PATH = /^(?:scripts\/gates\/|.*baseline)/u;
const VOICE_PATH =
  /^(?:apps\/(?:voice-server|push-relay)|packages\/voice-db)\//u;
const SERVER_OR_PROMPTS =
  /^(?:apps\/(?:server|voice-server|push-relay|web-relay)\/|packages\/|prompts\/|patches\/|package\.json$|bun\.lock$|tsconfig\.json$|bunfig\.toml$)/u;
const WIRE_SERVER_PATH =
  /^apps\/server\/src\/(?:wire|host\/http|host\/settings)\//u;
const BIOME_GLOBAL_PATH =
  /^(?:biome\.json$|rules\/biome\/|scripts\/gates\/biome-baseline\.json$)/u;
const SCRIPT_PATH = /^(?:scripts\/|tools\/|\.githooks\/)/u;
const GATE_TEST_TIMEOUT_MS = "30000";
const JUNIT_SUITE =
  /<testsuite\b[^>]*\bname="(?<name>[^"]+)"[^>]*>[\s\S]*?<\/testsuite>/gu;
const JUNIT_FAILURE =
  /<testcase\b[^>]*\bname="(?<caseName>[^"]+)"[^>]*>[\s\S]*?<(?:failure|error)\b(?<attrs>[^>]*)>(?<body>[\s\S]*?)<\/(?:failure|error)>/gu;
const JUNIT_MESSAGE_ATTR = /\bmessage="(?<msg>[^"]*)"/u;
const XML_ENTITY = /&(?:amp|lt|gt|quot|apos|#10|#13|#39|#x27);/gu;
const XML_ENTITIES: Record<string, string> = {
  "&#10;": "\n",
  "&#13;": "\r",
  "&#39;": "'",
  "&#x27;": "'",
  "&amp;": "&",
  "&apos;": "'",
  "&gt;": ">",
  "&lt;": "<",
  "&quot;": '"',
};

const SCRIPT_STATIC_GATES = [
  "./scripts/gates/script-folders.test.ts",
  "./scripts/gates/script-helpers.test.ts",
  "./scripts/gates/imports.test.ts",
  "./scripts/gates/real-time-in-tests.test.ts",
  "./scripts/gates/test-spawns.test.ts",
  "./scripts/gates/retiring.test.ts",
  "./scripts/gates/exemptions.test.ts",
  "./scripts/gates/line-caps.test.ts",
];

const DESIGN_GATE_TESTS = DESIGN_TESTS.filter((path: string): boolean =>
  path.endsWith(".test.ts")
);

const isPresent = async (path: string): Promise<boolean> => {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
};

const decodeXmlOf = (text: string): string =>
  text.replace(
    XML_ENTITY,
    (entity: string): string => XML_ENTITIES[entity] ?? entity
  );

const clipLineOf = (line: string): string => {
  const flat = line.replace(WHITESPACE, " ").trim();
  return flat.length > MAX_LINE_LENGTH
    ? `${sliceWellFormedOf(flat, MAX_LINE_LENGTH - 1)}…`
    : flat;
};

const summarizeJsonItemOf = (value: unknown): string => {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.length > 0 ? summarizeJsonItemOf(value[0]) : "";
  }
  if (value !== null && typeof value === "object") {
    const [firstKey = "", firstVal] = Object.entries(value)[0] ?? [];
    if (!firstKey) {
      return "";
    }
    const nested = summarizeJsonItemOf(firstVal);
    return nested ? `${firstKey}: ${nested}` : firstKey;
  }
  return String(value);
};

/** First meaningful diagnostic line from a check's output; summarizes structured JSON (such as `life-naming.py`). */
const firstFailureLineOf = (stdout: string, stderr: string): string => {
  const trimmedOut = stdout.trim();
  if (trimmedOut.startsWith("{")) {
    try {
      const summary = summarizeJsonItemOf(JSON.parse(trimmedOut));
      if (summary.length > 0) {
        return clipLineOf(summary);
      }
    } catch {
      // Fall through to plain line scanning.
    }
  }
  for (const stream of [stderr, stdout]) {
    const found = stream
      .split(LINE_BREAK)
      .map((raw: string): string => raw.trim())
      .find(
        (line: string): boolean => line.length > 0 && !COMMAND_ECHO.test(line)
      );
    if (found !== undefined) {
      return clipLineOf(found);
    }
  }
  return "command exited non-zero without output";
};

/** Classifies a check outcome given its result at the landed commit and (when failed) at the first parent. Pure. */
const classifyCheckOutcomeOf = (input: {
  firstFailureLine?: string;
  hasParent: boolean;
  isFailedAtSha: boolean;
  isParentPassed?: boolean;
  wallMs: number;
}): CheckMeasurement => {
  if (!input.isFailedAtSha) {
    return { result: "pass", wallMs: Math.round(input.wallMs) };
  }
  const origin: FailureOrigin =
    !input.hasParent || input.isParentPassed === true ? "new" : "inherited";
  return {
    firstFailureLine: input.firstFailureLine ?? "failed without diagnostic",
    origin,
    result: "fail",
    wallMs: Math.round(input.wallMs),
  };
};

const addAll = (target: Set<string>, items: readonly string[]): void => {
  for (const item of items) {
    target.add(item);
  }
};

const addDocGatesFor = (selected: Set<string>, file: string): void => {
  selected.add("./scripts/gates/instructions-paths.test.ts");
  if (file === "docs/prompts.md") {
    selected.add("./scripts/gen/prompts-doc.test.ts");
  } else if (
    file === "docs/tasks.md" ||
    file === ".claude/rules/acts-and-sends.md"
  ) {
    selected.add("./scripts/gates/write-list-doc.test.ts");
  } else if (file === "docs/health/map.json") {
    selected.add("./scripts/gates/health-map.test.ts");
  }
};

const addGatesForPath = (selected: Set<string>, file: string): void => {
  addAll(selected, NON_IMPORT_EDGES[file] ?? []);
  if (BIOME_SUPPRESSION_EXT.test(file)) {
    selected.add("./scripts/gates/biome-suppressions.test.ts");
  }
  if (SWIFT_EXT.test(file)) {
    selected.add("./scripts/gates/swift-suppressions.test.ts");
  }
  if (WHAT_LEAVES_PATH.test(file)) {
    selected.add("./scripts/gates/what-leaves.test.ts");
  }
  if (SERVER_OR_PROMPTS.test(file)) {
    addAll(selected, PRODUCTION_STATIC_TESTS);
    if (VOICE_PATH.test(file)) {
      selected.add("./scripts/gates/voice-zones.test.ts");
      selected.add("./scripts/gates/voice-query-plans.test.ts");
    }
    if (WIRE_SERVER_PATH.test(file)) {
      addAll(selected, WIRE_STATIC_TESTS);
    }
  }
  if (SWIFT_DIR.test(file) || isSwiftWire(file)) {
    addAll(selected, WIRE_STATIC_TESTS);
    addAll(selected, DESIGN_GATE_TESTS);
    if (SWIFT_DIR.test(file)) {
      selected.add("./scripts/gates/phone-views-render.test.ts");
      selected.add("./scripts/gates/swift-enums.test.ts");
    }
  }
  if (isDesignFile(file) || DESIGN_SYSTEM_PATH.test(file)) {
    addAll(selected, DESIGN_GATE_TESTS);
    selected.add("./scripts/gates/design-system.test.ts");
  }
  if (SCRIPT_PATH.test(file)) {
    addAll(selected, SCRIPT_STATIC_GATES);
    if (BASELINE_PATH.test(file)) {
      selected.add("./scripts/gates/baselines.test.ts");
    }
  }
  if (DOC_OR_RULE.test(file)) {
    addDocGatesFor(selected, file);
  }
};

/**
 * Selects the repo gate tests that read `changed`. Builds on `check-scope.ts`'s `PRODUCTION_STATIC_TESTS`,
 * `WIRE_STATIC_TESTS`, `DESIGN_TESTS` and `NON_IMPORT_EDGES`, plus suppression and outbound-host gates outside
 * `static-tests.json`, excluding full app suites so every landing runs only fast static gates. Pure.
 */
const selectGateTestPathsOf = (changed: readonly string[]): string[] => {
  const selected = new Set<string>();
  for (const file of changed) {
    addGatesForPath(selected, file);
  }
  return [...selected].toSorted((a: string, b: string): number =>
    a.localeCompare(b)
  );
};

const firstSuiteFailureOf = (
  file: string,
  suiteXml: string
): string | undefined => {
  const [first] = [...suiteXml.matchAll(JUNIT_FAILURE)];
  if (first === undefined) {
    return undefined;
  }
  const caseName = decodeXmlOf(first.groups?.caseName ?? "").trim();
  const rawMsg = decodeXmlOf(
    JUNIT_MESSAGE_ATTR.exec(first.groups?.attrs ?? "")?.groups?.msg ?? ""
  ).trim();
  const bodyLine =
    decodeXmlOf(first.groups?.body ?? "")
      .split(LINE_BREAK)
      .map((line: string): string => line.trim())
      .find((line: string): boolean => line.length > 0) ?? "";
  const detail = rawMsg || bodyLine || caseName || "test failed";
  const prefix = caseName && !detail.includes(caseName) ? `${caseName}: ` : "";
  return clipLineOf(`${file}: ${prefix}${detail}`);
};

/** Parses Bun JUnit XML into failing test files with their first failing line. Pure. */
const parseJunitFailures = (xml: string): JunitFailure[] => {
  const byFile = new Map<string, string>();
  const suites = [...xml.matchAll(JUNIT_SUITE)];
  for (const suite of suites) {
    const file = decodeXmlOf(suite.groups?.name ?? "").trim();
    const line =
      file && !byFile.has(file)
        ? firstSuiteFailureOf(file, suite[0])
        : undefined;
    if (line !== undefined) {
      byFile.set(file, line);
    }
  }
  return [...byFile.entries()].map(
    ([file, line]: [string, string]): JunitFailure => ({ file, line })
  );
};

const checkEnvOf = (worktree: string): Record<string, string | undefined> => {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(Bun.env)) {
    if (
      !key.startsWith("LIFE_CHECK_") &&
      key !== "HEAVY_HELD" &&
      key !== "HEAVY_LANE" &&
      key !== "LIFE_PUBLICATION_RECORD"
    ) {
      env[key] = value;
    }
  }
  env.LIFE_CODE_DIR = worktree;
  return env;
};

const runCommandInWorktree = (
  worktree: string,
  command: string[],
  now: () => number
): { result: CommandResult; wallMs: number } => {
  const started = now();
  const result = execSyncResult(command, {
    cwd: worktree,
    env: checkEnvOf(worktree),
  });
  return { result, wallMs: now() - started };
};

const existingPathsIn = async (
  worktree: string,
  paths: readonly string[]
): Promise<string[]> =>
  (
    await mapPool(
      [...paths],
      SINGLE_WORKER,
      async (path: string): Promise<string | undefined> =>
        (await isPresent(join(worktree, path))) ? path : undefined
    )
  ).filter((path: string | undefined): path is string => path !== undefined);

const readBiomeFindingsIn = (
  worktree: string,
  paths: readonly string[]
): GateFinding[] => {
  const args = [
    join(worktree, "node_modules/.bin/biome"),
    "check",
    "--reporter=json",
    "--max-diagnostics=none",
    ...(paths.length > 0 ? ["--no-errors-on-unmatched", ...paths] : []),
  ];
  const res = execSyncResult(args, {
    cwd: worktree,
    env: checkEnvOf(worktree),
  });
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
  return findings;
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
  now: () => number
): Promise<BiomeShaEval> => {
  const started = now();
  const isGlobal = changed.some((file: string): boolean =>
    BIOME_GLOBAL_PATH.test(file)
  );
  const presentAtSha = await existingPathsIn(worktree, changed);
  const findingsAtSha =
    isGlobal || presentAtSha.length > 0
      ? readBiomeFindingsIn(worktree, isGlobal ? [] : presentAtSha)
      : [];
  const baselineAtSha = await readBiomeBaselineIn(worktree);
  const actualAtSha = findingCountsOf(findingsAtSha);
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
    findingsAtSha,
    isGlobal,
    wallMs: now() - started,
  };
};

const defaultBiomeOutcomeOf = (
  biomeAtSha: BiomeShaEval,
  hasParent: boolean
): CheckMeasurement =>
  biomeAtSha.ceilingProblemsAtSha.length > 0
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
  const findingsAtParent =
    shaEval.isGlobal || presentAtParent.length > 0
      ? readBiomeFindingsIn(worktree, shaEval.isGlobal ? [] : presentAtParent)
      : [];
  const totalWall = Math.round(shaEval.wallMs + (now() - started));
  const baselineAtParent = await readBiomeBaselineIn(worktree);
  if (!shaEval.isGlobal) {
    return finalizeScopedBiomeOf({
      baselineAtParent,
      findingsAtParent,
      shaEval,
      totalWall,
    });
  }
  if (shaEval.ceilingProblemsAtSha.length === 0) {
    return { result: "pass", wallMs: totalWall };
  }
  const actualAtSha = findingCountsOf(shaEval.findingsAtSha);
  const parentProblems = baselineProblemsOf(
    baselineAtParent,
    findingCountsOf(findingsAtParent)
  );
  return classifyCheckOutcomeOf({
    firstFailureLine: formatFirstBiomeFindingOf(
      shaEval.findingsAtSha,
      failingKeysOf(shaEval.baselineAtSha, actualAtSha),
      shaEval.ceilingProblemsAtSha[0] ?? "biome baseline exceeded"
    ),
    hasParent: true,
    isFailedAtSha: true,
    isParentPassed: parentProblems.length === 0,
    wallMs: totalWall,
  });
};

const runGateTestsAt = async (
  worktree: string,
  doorDir: string,
  testPaths: readonly string[],
  now: () => number,
  isIsolated = false
): Promise<GateTestsRun> => {
  const present = await existingPathsIn(worktree, testPaths);
  if (present.length === 0) {
    return { code: 0, failures: [], stderr: "", stdout: "", wallMs: 0 };
  }
  const junitPath = join(doorDir, `gate-tests-${crypto.randomUUID()}.xml`);
  const preload = (await isPresent(
    join(worktree, "scripts/gates/note-test-file.ts")
  ))
    ? ["--preload", "./scripts/gates/note-test-file.ts"]
    : [];
  const cmd = [
    "bun",
    "test",
    isIsolated ? "--isolate" : `--parallel=${GATE_TEST_WORKERS}`,
    "--timeout",
    GATE_TEST_TIMEOUT_MS,
    "--reporter=junit",
    `--reporter-outfile=${junitPath}`,
    ...preload,
    ...present,
  ];
  const { result, wallMs } = runCommandInWorktree(worktree, cmd, now);
  const xml = (await isPresent(junitPath))
    ? await readFile(junitPath, "utf8")
    : "";
  await rm(junitPath, { force: true });
  return {
    code: result.code,
    failures: xml ? parseJunitFailures(xml) : [],
    stderr: result.stderr,
    stdout: result.stdout,
    wallMs,
  };
};

const recheckGateTestsAtParent = async (
  worktree: string,
  doorDir: string,
  selectedGateTests: readonly string[],
  gateTestsAtSha: GateTestsRun,
  now: () => number
): Promise<CheckMeasurement> => {
  if (gateTestsAtSha.failures.length === 0) {
    const parentRun = await runGateTestsAt(
      worktree,
      doorDir,
      selectedGateTests,
      now
    );
    return classifyCheckOutcomeOf({
      firstFailureLine: firstFailureLineOf(
        gateTestsAtSha.stdout,
        gateTestsAtSha.stderr
      ),
      hasParent: true,
      isFailedAtSha: true,
      isParentPassed: parentRun.code === ZERO_EXIT,
      wallMs: gateTestsAtSha.wallMs,
    });
  }
  const perFile = await mapPool(
    gateTestsAtSha.failures,
    SINGLE_WORKER,
    async (
      failure: JunitFailure
    ): Promise<{ failure: JunitFailure; isParentPassed: boolean }> => {
      const relPath = failure.file.startsWith("./")
        ? failure.file
        : `./${failure.file}`;
      const parentRun = await runGateTestsAt(
        worktree,
        doorDir,
        [relPath],
        now,
        true
      );
      return { failure, isParentPassed: parentRun.code === ZERO_EXIT };
    }
  );
  const firstNew = perFile.find(
    (entry: { failure: JunitFailure; isParentPassed: boolean }): boolean =>
      entry.isParentPassed
  );
  return classifyCheckOutcomeOf({
    firstFailureLine:
      firstNew?.failure.line ?? gateTestsAtSha.failures[0]?.line,
    hasParent: true,
    isFailedAtSha: true,
    isParentPassed: firstNew !== undefined,
    wallMs: gateTestsAtSha.wallMs,
  });
};

export type {
  BiomeShaEval,
  CheckMeasurement,
  CheckName,
  CommandResult,
  FailureOrigin,
  GateTestsRun,
};
export {
  checkEnvOf,
  classifyCheckOutcomeOf,
  defaultBiomeOutcomeOf,
  evaluateBiomeAtSha,
  finalizeBiomeAtParent,
  firstFailureLineOf,
  isPresent,
  parseJunitFailures,
  recheckGateTestsAtParent,
  runCommandInWorktree,
  runGateTestsAt,
  selectGateTestPathsOf,
};
