import { describe, expect, it } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { execSyncResult } from "../shared/script-cli";
import type { DoorMeasurement } from "./door-measure";
import {
  parseTarget,
  pruneStaleWorktreeRegistration,
  runDoorMeasure,
} from "./door-measure";
import {
  classifyCheckOutcomeOf,
  firstFailureLineOf,
  parseJunitFailures,
  selectGateTestPathsOf,
} from "./door-measure-checks";

const EXECUTABLE_MODE = 0o755;
const SAMPLE_PR_NUMBER = 3291;
const E2E_PR_NUMBER = 101;
const EXPECTED_LOG_LINES = 2;
const LOAD_AVG_LENGTH = 3;
const INITIAL_TICK = 100;
const TICK_STEP = 10;
const E2E_TIMEOUT_MS = 30_000;

const SYNTHETIC_GIT_ENV: Record<string, string> = Object.fromEntries([
  ["GIT_AUTHOR_EMAIL", "test@example.test"],
  ["GIT_AUTHOR_NAME", "Test"],
  ["GIT_COMMITTER_EMAIL", "test@example.test"],
  ["GIT_COMMITTER_NAME", "Test"],
  ["GIT_CONFIG_GLOBAL", "/dev/null"],
  ["GIT_CONFIG_NOSYSTEM", "1"],
]);

const LogLineSchema = z.object({
  loadAvg: z.array(z.number()),
  pr: z.union([z.number(), z.literal("direct")]),
  sha: z.string(),
});

const runGitIn = (cwd: string, args: string[]): string => {
  const res = execSyncResult(["git", "-C", cwd, ...args], {
    env: { ...Bun.env, ...SYNTHETIC_GIT_ENV },
  });
  if (res.code !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr.trim()}`);
  }
  return res.stdout.trim();
};

const writeExecutable = async (
  path: string,
  content: string
): Promise<void> => {
  await writeFile(path, content, "utf8");
  await chmod(path, EXECUTABLE_MODE);
};

const writeSyntheticScripts = async (root: string): Promise<void> => {
  await mkdir(join(root, "tools"), { recursive: true });
  await mkdir(join(root, "scripts/gates"), { recursive: true });
  const dupesCheck = [
    'const text = await Bun.file("dupes.txt").text();',
    'const marker = "FAIL";',
    "if (text.includes(marker)) {",
    '  console.error("dupes.txt:1: duplicate block");',
    "  process.exit(1);",
    "}",
  ].join(" ");
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({
      name: "synthetic-door-measure",
      scripts: { "check:dupes": `bun -e '${dupesCheck}'` },
    }),
    "utf8"
  );
  const namingScript = [
    "import json, pathlib, sys",
    'text = pathlib.Path("naming.txt").read_text()',
    'if "FAIL" in text:',
    '    payload = {"investigate": ["naming.txt:1: bad token"]}',
    "    print(json.dumps(payload))",
    "    sys.exit(1)",
    'print("{}")',
  ].join("\n");
  await writeFile(join(root, "tools/life-naming.py"), namingScript, "utf8");
  await writeFile(join(root, ".gitignore"), "node_modules/\n", "utf8");
  await writeFile(
    join(root, "scripts/gates/biome-baseline.json"),
    "{}\n",
    "utf8"
  );
};

const commitAll = (root: string, message: string): string => {
  runGitIn(root, ["add", "."]);
  runGitIn(root, ["commit", "-qm", message]);
  return runGitIn(root, ["rev-parse", "HEAD"]);
};

const createSyntheticRepo = async (
  root: string
): Promise<{
  badFirst: string;
  badSecond: string;
  cleanBase: string;
  commonDir: string;
}> => {
  runGitIn(root, ["init", "--template=", "-q", "-b", "main"]);
  await writeSyntheticScripts(root);
  await writeFile(join(root, "naming.txt"), "ok\n", "utf8");
  await writeFile(join(root, "dupes.txt"), "ok\n", "utf8");
  await writeFile(join(root, "doc.md"), "clean\n", "utf8");
  const cleanBase = commitAll(root, "base");

  await writeFile(join(root, "naming.txt"), "FAIL\n", "utf8");
  await writeFile(join(root, "dupes.txt"), "FAIL\n", "utf8");
  const badFirst = commitAll(root, "introduce failures");

  await writeFile(join(root, "doc.md"), "still red\n", "utf8");
  const badSecond = commitAll(root, "unrelated change");

  const commonDir = runGitIn(root, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  return { badFirst, badSecond, cleanBase, commonDir };
};

const writeStubBiome = async (worktree: string): Promise<void> => {
  const payload = JSON.stringify({
    command: "check",
    diagnostics: [],
    summary: {
      changed: 0,
      diagnosticsNotPrinted: 0,
      errors: 0,
      skipped: 0,
      unchanged: 1,
      warnings: 0,
    },
  });
  await mkdir(join(worktree, "node_modules/.bin"), { recursive: true });
  await writeExecutable(
    join(worktree, "node_modules/.bin/biome"),
    `#!/bin/sh\nprintf '%s\\n' '${payload}'\n`
  );
};

describe("door-measure classification", (): void => {
  it("classifies pass, new failure, inherited failure and root failure", (): void => {
    expect(
      classifyCheckOutcomeOf({
        hasParent: true,
        isFailedAtSha: false,
        wallMs: 12.4,
      })
    ).toStrictEqual({ result: "pass", wallMs: 12 });
    expect(
      classifyCheckOutcomeOf({
        firstFailureLine: "unexpected: reconnect_messaging_network",
        hasParent: true,
        isFailedAtSha: true,
        isParentPassed: true,
        wallMs: 44.8,
      })
    ).toStrictEqual({
      firstFailureLine: "unexpected: reconnect_messaging_network",
      origin: "new",
      result: "fail",
      wallMs: 45,
    });
    expect(
      classifyCheckOutcomeOf({
        firstFailureLine: "dupes.txt:1: duplicate block",
        hasParent: true,
        isFailedAtSha: true,
        isParentPassed: false,
        wallMs: 19.1,
      })
    ).toStrictEqual({
      firstFailureLine: "dupes.txt:1: duplicate block",
      origin: "inherited",
      result: "fail",
      wallMs: 19,
    });
    expect(
      classifyCheckOutcomeOf({
        firstFailureLine: "root error",
        hasParent: false,
        isFailedAtSha: true,
        wallMs: 5,
      })
    ).toStrictEqual({
      firstFailureLine: "root error",
      origin: "new",
      result: "fail",
      wallMs: 5,
    });
  });
});

describe("door-measure parsing", (): void => {
  it("summarizes structured JSON output and skips bun run echo lines", (): void => {
    const namingJson = JSON.stringify(
      { unexpected: ["reconnect_messaging_network"] },
      undefined,
      2
    );
    expect(firstFailureLineOf(namingJson, "")).toBe(
      "unexpected: reconnect_messaging_network"
    );
    expect(
      firstFailureLineOf(
        "",
        "$ bun scripts/gates/ts-static.ts dupes\nscripts/gates/fallow-dupes-baseline.json:1: ceiling exceeded\n"
      )
    ).toBe("scripts/gates/fallow-dupes-baseline.json:1: ceiling exceeded");
  });

  it("parses targets and JUnit failures", (): void => {
    expect(parseTarget(String(SAMPLE_PR_NUMBER))).toBe(SAMPLE_PR_NUMBER);
    expect(parseTarget("direct")).toBe("direct");
    expect((): "direct" | number => parseTarget("abc")).toThrow(
      "Invalid target"
    );

    const suiteName = "scripts/gen/prompts-doc.test.ts";
    const xml = [
      "<testsuites>",
      `<testsuite name="${suiteName}" failures="1">`,
      '<testcase name="prompts doc matches">',
      '<failure message="docs/prompts.md &amp; catalog differ">detail</failure>',
      "</testcase>",
      "</testsuite>",
      "</testsuites>",
    ].join("");
    expect(parseJunitFailures(xml)).toStrictEqual([
      {
        file: "scripts/gen/prompts-doc.test.ts",
        line: "scripts/gen/prompts-doc.test.ts: prompts doc matches: docs/prompts.md & catalog differ",
      },
    ]);
  });
});

describe("door-measure scope and prune", (): void => {
  it("selects fast repo gate tests matching changed paths", (): void => {
    const swiftOnly = selectGateTestPathsOf([
      "apps/ios/Kit/Sources/LifeReadState/PairingGeneration.swift",
    ]);
    expect(swiftOnly).toContain("./scripts/gates/swift-suppressions.test.ts");
    expect(swiftOnly).toContain("./scripts/gates/swift-enums.test.ts");
    expect(swiftOnly).toContain("./scripts/gates/wire-fixtures.test.ts");
    expect(swiftOnly).not.toContain("./apps/design/");
    expect(swiftOnly).not.toContain("./scripts/gen/prompts-doc.test.ts");

    const serverChange = selectGateTestPathsOf([
      "apps/server/src/host/http/tools/messaging-tools.ts",
    ]);
    expect(serverChange).toContain("./scripts/gates/write-list-doc.test.ts");
    expect(serverChange).toContain(
      "./scripts/gates/biome-suppressions.test.ts"
    );
    expect(serverChange).toContain("./scripts/gates/what-leaves.test.ts");
    expect(serverChange).toContain("./scripts/gates/wire-fixtures.test.ts");

    const docChange = selectGateTestPathsOf(["docs/prompts.md"]);
    expect(docChange).toContain("./scripts/gates/instructions-paths.test.ts");
    expect(docChange).toContain("./scripts/gen/prompts-doc.test.ts");
  });

  it("prunes only the stale door worktree registration and leaves siblings intact", async (): Promise<void> => {
    const dir = await mkdtemp(join(tmpdir(), "door-prune-"));
    try {
      const common = join(dir, "common");
      const doorWt = join(common, "life-door", "worktree");
      const siblingWt = join(dir, "other-worktree");
      await mkdir(join(common, "worktrees/door-stale"), { recursive: true });
      await mkdir(join(common, "worktrees/sibling"), { recursive: true });
      await writeFile(
        join(common, "worktrees/door-stale/gitdir"),
        `${join(doorWt, ".git")}\n`,
        "utf8"
      );
      await writeFile(
        join(common, "worktrees/sibling/gitdir"),
        `${join(siblingWt, ".git")}\n`,
        "utf8"
      );
      await pruneStaleWorktreeRegistration(common, doorWt);
      expect(
        await Bun.file(join(common, "worktrees/door-stale/gitdir")).exists()
      ).toBe(false);
      expect(
        await Bun.file(join(common, "worktrees/sibling/gitdir")).exists()
      ).toBe(true);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
});

const createCounterClock = (): (() => number) => {
  const state = { tick: INITIAL_TICK };
  return (): number => {
    state.tick += TICK_STEP;
    return state.tick;
  };
};

const runSyntheticMeasurePair = async (
  dir: string
): Promise<{
  badFirst: string;
  badSecond: string;
  first: DoorMeasurement;
  lines: z.infer<typeof LogLineSchema>[];
  second: DoorMeasurement;
}> => {
  const { badFirst, badSecond, cleanBase, commonDir } =
    await createSyntheticRepo(dir);
  const worktree = join(commonDir, "life-door/worktree");
  await mkdir(join(commonDir, "life-door"), { recursive: true });
  runGitIn(dir, [
    "worktree",
    "add",
    "--quiet",
    "--detach",
    worktree,
    cleanBase,
  ]);
  await writeStubBiome(worktree);
  const now = createCounterClock();
  const logPath = join(commonDir, "life-door/test-measure.jsonl");
  const first = await runDoorMeasure({
    commonDir,
    logPath,
    now,
    pr: E2E_PR_NUMBER,
    repoRoot: dir,
    sha: badFirst,
  });
  const second = await runDoorMeasure({
    commonDir,
    logPath,
    now,
    pr: "direct",
    repoRoot: dir,
    sha: badSecond,
  });
  const lines = (await readFile(logPath, "utf8"))
    .trim()
    .split("\n")
    .map((raw: string) => LogLineSchema.parse(JSON.parse(raw)));
  return { badFirst, badSecond, first, lines, second };
};

describe("door-measure end-to-end new vs inherited", (): void => {
  it(
    "marks newly introduced failures as new and carried-over failures as inherited",
    async (): Promise<void> => {
      const dir = await mkdtemp(join(tmpdir(), "door-e2e-"));
      try {
        const { badFirst, badSecond, first, lines, second } =
          await runSyntheticMeasurePair(dir);
        expect(first.pr).toBe(E2E_PR_NUMBER);
        expect(first.checks.naming.origin).toBe("new");
        expect(first.checks.naming.firstFailureLine).toContain("bad token");
        expect(first.checks.dupes.origin).toBe("new");
        expect(first.checks.dupes.firstFailureLine).toContain(
          "duplicate block"
        );
        expect(first.checks.biome.result).toBe("pass");
        expect(second.pr).toBe("direct");
        expect(second.checks.naming.origin).toBe("inherited");
        expect(second.checks.dupes.origin).toBe("inherited");
        expect(lines).toHaveLength(EXPECTED_LOG_LINES);
        expect(lines[0]?.sha).toBe(badFirst);
        expect(lines[1]?.sha).toBe(badSecond);
        expect(lines[0]?.loadAvg).toHaveLength(LOAD_AVG_LENGTH);
      } finally {
        await rm(dir, { force: true, recursive: true });
      }
    },
    E2E_TIMEOUT_MS
  );
});
