import { describe, expect, it } from "bun:test";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Fixture } from "./check-runner-fixture";
import {
  check,
  fixtureEnv,
  hasPath,
  setupFixture,
  TIMEOUT_MS,
  tree,
} from "./check-runner-fixture";

const LIVE_STEP_MARKERS = [
  "scripts/gates/baselines.ts",
  "scripts/gates/cases-check.ts",
  "scripts/gates/scrub-check.ts",
  "apps/voice-server/scripts/eval-voices.ts",
] as const;

const readRecordedSteps = async (marker: string): Promise<string[][]> =>
  (await readFile(join(marker, "steps.log"), "utf8"))
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"));

const runPortableCheck = async (
  f: Fixture,
  preload?: string
): Promise<{ code: number; stderr: string; stepLines: string[][] }> => {
  const args =
    preload === undefined
      ? [process.execPath, "--no-env-file", check]
      : [process.execPath, "--no-env-file", "--preload", preload, check];
  const proc = Bun.spawn(args, {
    cwd: f.cwd,
    env: fixtureEnv(f, "portable-pass", [["HEAVY_HELD", ""]]),
    stderr: "pipe",
    stdout: "ignore",
    timeout: TIMEOUT_MS,
  });
  const [code, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stderr).text(),
  ]);
  return { code, stderr, stepLines: await readRecordedSteps(f.marker) };
};

const hasAllLiveSteps = (stepLines: string[][]): boolean => {
  const commands = stepLines.map(([cmd]) => cmd ?? "");
  return LIVE_STEP_MARKERS.every((marker) =>
    commands.some((cmd) => cmd.includes(marker))
  );
};

const runLinuxPortableScenario = async (
  f: Fixture
): Promise<{
  code: number;
  passed: string;
  stateEntries: string[];
  stderr: string;
  stepLines: string[][];
  tmpEntries: string[];
}> => {
  const preload = join(f.root, "linux-platform.ts");
  await writeFile(
    preload,
    'Object.defineProperty(process, "platform", { value: "linux" });\n'
  );
  const { code, stderr, stepLines } = await runPortableCheck(f, preload);
  const [stateEntries, tmpEntries, passed] = await Promise.all([
    readdir(f.state),
    readdir(f.tmp),
    readFile(join(f.gitCommon, "life-check-passed"), "utf8"),
  ]);
  return {
    code,
    passed: passed.trim(),
    stateEntries,
    stderr,
    stepLines,
    tmpEntries,
  };
};

describe("check runner portability off Darwin", () => {
  it(
    "skips Mac heavy scheduler off Darwin, uses OS TMPDIR, keeps live steps intact, and records platform=linux",
    async () => {
      const f = await setupFixture();
      try {
        const res = await runLinuxPortableScenario(f);
        expect(res.code, res.stderr).toBe(0);
        expect({
          hasLiveSteps: hasAllLiveSteps(res.stepLines),
          passed: res.passed,
          stateEntries: res.stateEntries,
          tmpEntries: res.tmpEntries,
          usesOsTmpWithoutHeavy:
            res.stepLines.length > 0 &&
            res.stepLines.every(
              ([, stepTmp, heavyHeld]) =>
                stepTmp?.startsWith(join(f.tmp, "life-check-")) &&
                heavyHeld === ""
            ),
        }).toStrictEqual({
          hasLiveSteps: true,
          passed: `${tree} full=0 platform=linux swift=0`,
          stateEntries: [],
          tmpEntries: [],
          usesOsTmpWithoutHeavy: true,
        });
      } finally {
        await rm(f.root, { force: true, recursive: true });
      }
    },
    TIMEOUT_MS
  );
});

describe("check runner Mac heavy scheduler policy", () => {
  it(
    "preserves Mac heavy scheduler queueing on Darwin when HEAVY_HELD is unset",
    async () => {
      const f = await setupFixture();
      try {
        const { code, stderr, stepLines } = await runPortableCheck(f);
        const isDarwin = process.platform === "darwin";
        expect(code, stderr).toBe(0);
        expect(await hasPath(join(f.state, "queue"))).toBe(isDarwin);
        expect(await readdir(f.tmp)).toStrictEqual([]);
        const liveStep = stepLines.find(([cmd]) =>
          (cmd ?? "").includes("scripts/gates/baselines.ts")
        );
        expect(liveStep?.[2]).toBe(isDarwin ? "1" : "");
      } finally {
        await rm(f.root, { force: true, recursive: true });
      }
    },
    TIMEOUT_MS
  );
});
