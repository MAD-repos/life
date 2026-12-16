// Read-only, synthetic diagnostics. Deliberately no check-trees writer or local gate bypass.
import { mkdir } from "node:fs/promises";
import { git } from "@life/server/src/core/git";
import { parseScriptArgs, startScriptProcess } from "../shared/script-cli";
import { mapPool } from "../shared/worker-pool";
import { checkCommands, TEST_ROOTS } from "./check-commands";
import {
  DESIGN_TESTS,
  SWIFT_DIR,
  scopedSteps,
  scopeOf,
  testRootsOf,
  WIRE_STATIC_TESTS,
} from "./check-scope";
import { SWIFT_SERIAL, swiftTargetsOf } from "./check-swift-targets";
import { prepareTestTimings } from "./slow-tests";
import { swiftGateStepsOf } from "./swift-check-steps";

const STATIC_CONCURRENCY = 4;
// Serialize SwiftPM/Xcode builds to avoid shared `life-spm` cache contention and oversubscribing 3-4 core Mac runners,
// while still overlapping all read-only Swift linters in parallel with the build queue.
const APPLE_BUILD_CONCURRENCY = 1;
const MS_PER_SECOND = 1000;
const APPLE_LINT_STEPS = new Set([
  "swift format",
  "swiftlint",
  "swift ast",
  "swift ast fixtures",
]);
const APPLE_INDEX_STEPS = new Set(["periphery"]);
const SWIFT_CONTRACT_TESTS: string[] = [
  ...new Set([
    ...WIRE_STATIC_TESTS,
    ...DESIGN_TESTS,
    "./scripts/gates/phone-views-render.test.ts",
    "./scripts/gates/swift-enums.test.ts",
  ]),
];

const hostedGroups = {
  application: ["test"],
  apple: [
    "swift format",
    "swiftlint",
    "swift ast",
    "swift ast fixtures",
    "swift test",
    "swift test mac",
    "swift test life",
    "xcodebuild",
    "periphery",
  ],
  static: [
    "biome",
    "types",
    "design types",
    "fallow",
    "dupes",
    "identity test",
    "naming retirement",
    "openapi",
    "py compile",
    "what leaves",
  ],
  voice: ["voice test"],
};

interface HostedStep {
  command: string[];
  name: string;
}

const hostedSteps = (
  group: string,
  platform = process.platform
): HostedStep[] => {
  const names = Object.entries(hostedGroups).find(
    ([key]) => key === group
  )?.[1];
  if (!names) {
    throw new Error("Unknown hosted check group");
  }
  const { steps, macSteps } = checkCommands(false);
  const available: Record<string, string[]> = {
    ...steps,
    ...macSteps,
    ...swiftGateStepsOf([], true, platform),
  };
  return names.map((name: string) => {
    const command = available[name];
    if (!command) {
      throw new Error(`Missing hosted command: ${name}`);
    }
    if (group === "apple" && name === "periphery") {
      return { command: [...command, "--reuse-indexes"], name };
    }
    return { command, name };
  });
};

const scopeAppleSteps = (
  baseSteps: HostedStep[],
  changed: string[]
): HostedStep[] => {
  const { targets } = swiftTargetsOf();
  return baseSteps.filter((step: HostedStep): boolean => {
    const targetName = SWIFT_SERIAL.find(
      (name: (typeof SWIFT_SERIAL)[number]): boolean => name === step.name
    );
    return targetName === undefined ? true : changed.some(targets[targetName]);
  });
};

const scopeApplicationSteps = async (
  baseSteps: HostedStep[],
  base: string,
  changed: string[],
  scope: NonNullable<ReturnType<typeof scopeOf>>
): Promise<HostedStep[]> => {
  const { steps, testStep, voiceTestStep } = checkCommands(false);
  const testRoots = await testRootsOf(TEST_ROOTS, changed);
  const scoped = scopedSteps(steps, changed, scope, {
    baseRef: base,
    live: [],
    testRoots,
    testStep,
    voiceTestStep,
  });
  const out: HostedStep[] = [];
  if (scoped.test) {
    out.push({ command: scoped.test, name: "test" });
  }
  if (scoped["static tests"]) {
    out.push({ command: scoped["static tests"], name: "static tests" });
  }
  return out.length > 0 ? out : baseSteps;
};

/** Scopes hosted steps to a PR diff using the same rules as `check.ts`; falls back to full on global changes. */
const scopedHostedSteps = async (
  group: string,
  base: string,
  changed: string[],
  platform = process.platform
): Promise<HostedStep[]> => {
  const baseSteps = hostedSteps(group, platform);
  if (!(base && changed.length > 0)) {
    return baseSteps;
  }
  const { testStep, voiceTestStep } = checkCommands(false);
  if (group === "static") {
    const hasSwift = changed.some((file: string): boolean =>
      SWIFT_DIR.test(file)
    );
    return hasSwift
      ? [
          ...baseSteps,
          {
            command: testStep(SWIFT_CONTRACT_TESTS, "static"),
            name: "swift contract tests",
          },
        ]
      : baseSteps;
  }
  const scope = scopeOf(changed);
  if (!scope) {
    return baseSteps;
  }
  if (group === "apple") {
    return scopeAppleSteps(baseSteps, changed);
  }
  if (group === "voice") {
    const canScopeVoice =
      scope.voice &&
      scope.changed &&
      !scope.extra.includes("./apps/voice-server/");
    return canScopeVoice
      ? [{ command: voiceTestStep([`--changed=${base}`]), name: "voice test" }]
      : baseSteps;
  }
  if (group === "application") {
    return await scopeApplicationSteps(baseSteps, base, changed, scope);
  }
  return baseSteps;
};

const formatStepOutcome = (
  name: string,
  elapsed: string,
  code: number
): string => {
  const status = code === 0 ? "passed" : `failed (${code})`;
  return `[${elapsed}s] ${name} ${status}\n::endgroup::\n`;
};

const runHostedStep = async (
  { command, name }: HostedStep,
  isParallel: boolean
): Promise<number> => {
  const startedAt = performance.now();
  if (!isParallel) {
    process.stdout.write(`::group::${name}\n`);
    const child = startScriptProcess(command, {
      stderr: "inherit",
      stdout: "inherit",
    });
    const code = await child.exited;
    const elapsed = ((performance.now() - startedAt) / MS_PER_SECOND).toFixed(
      1
    );
    process.stdout.write(formatStepOutcome(name, elapsed, code));
    return code;
  }
  const child = startScriptProcess(command, {
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  const elapsed = ((performance.now() - startedAt) / MS_PER_SECOND).toFixed(1);
  process.stdout.write(`::group::${name} (${elapsed}s)\n`);
  if (stdout) {
    process.stdout.write(stdout);
  }
  if (stderr) {
    process.stdout.write(stderr);
  }
  process.stdout.write(formatStepOutcome(name, elapsed, code));
  return code;
};

interface AppleStepPhases {
  builds: HostedStep[];
  indexScans: HostedStep[];
  linters: HostedStep[];
}

/** Splits Apple steps into fast read-only linters, bounded-parallel build/test targets, and post-build index scans. */
const partitionAppleSteps = (steps: readonly HostedStep[]): AppleStepPhases => {
  const linters: HostedStep[] = [];
  const builds: HostedStep[] = [];
  const indexScans: HostedStep[] = [];
  for (const step of steps) {
    if (APPLE_LINT_STEPS.has(step.name)) {
      linters.push(step);
    } else if (APPLE_INDEX_STEPS.has(step.name)) {
      indexScans.push(step);
    } else {
      builds.push(step);
    }
  }
  return { builds, indexScans, linters };
};

const runApplePhases = async (
  steps: readonly HostedStep[],
  failed: string[]
): Promise<void> => {
  const { linters, builds, indexScans } = partitionAppleSteps(steps);
  const buildFailed: string[] = [];
  const runBuffered = async (
    step: HostedStep,
    bucket: string[]
  ): Promise<void> => {
    const code = await runHostedStep(step, true);
    if (code !== 0) {
      bucket.push(step.name);
      failed.push(step.name);
    }
  };
  await Promise.all([
    Promise.all(
      linters.map((step: HostedStep): Promise<void> => runBuffered(step, []))
    ),
    mapPool(
      builds,
      APPLE_BUILD_CONCURRENCY,
      (step: HostedStep): Promise<void> => runBuffered(step, buildFailed)
    ),
  ]);
  if (buildFailed.length === 0) {
    await mapPool(indexScans, 1, async (step): Promise<void> => {
      const code = await runHostedStep(step, false);
      if (code !== 0) {
        failed.push(step.name);
      }
    });
  }
};

const readDiffFiles = (base: string): string[] | undefined => {
  if (!base) {
    return undefined;
  }
  const diff = git(".", ["diff", "--name-only", `${base}...HEAD`]);
  if (diff.exitCode !== 0) {
    return undefined;
  }
  return diff.stdout
    .toString()
    .split("\n")
    .map((line: string): string => line.trim())
    .filter(Boolean);
};

const selectSteps = async (
  group: string,
  filter: string,
  base: string
): Promise<HostedStep[]> => {
  if (filter) {
    return group === "application" || group === "voice"
      ? [
          {
            command: ["bun", "test", "--isolate", "--timeout", "30000", filter],
            name: `filtered (${filter})`,
          },
        ]
      : [];
  }
  const changed = readDiffFiles(base);
  if (changed && changed.length > 0) {
    return await scopedHostedSteps(group, base, changed);
  }
  return hostedSteps(group);
};

if (import.meta.main) {
  const {
    positionals: [group],
    values,
  } = parseScriptArgs({
    allowPositionals: true,
    options: {
      base: { type: "string" },
      filter: { type: "string" },
    },
  });
  const filter = values.filter?.trim() ?? "";
  if (filter.startsWith("-")) {
    throw new Error("Hosted test filter must be a test path, not a flag");
  }
  const base = values.base?.trim() ?? "";
  const selected = await selectSteps(group ?? "", filter, base);
  await mkdir(".build", { recursive: true });
  await prepareTestTimings();
  const failed: string[] = [];
  if (group === "apple" && !filter) {
    await runApplePhases(selected, failed);
  } else {
    const concurrency = group === "static" && !filter ? STATIC_CONCURRENCY : 1;
    const isParallel = concurrency > 1;
    await mapPool(selected, concurrency, async (step): Promise<void> => {
      const code = await runHostedStep(step, isParallel);
      if (code !== 0) {
        failed.push(step.name);
      }
    });
  }
  if (failed.length > 0) {
    throw new Error(`Failed hosted checks: ${failed.join(", ")}`);
  }
}

export { hostedGroups, hostedSteps, partitionAppleSteps, scopedHostedSteps };
