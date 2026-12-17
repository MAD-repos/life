import { describe, expect, it } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { held, releasePath, takeOwned } from "@life/server/src/core/lock";
import { execSyncResult } from "../shared/script-cli";
import { runDoorGate } from "./door-gate";
import type { DoorGateReport } from "./door-gate-diff";
import {
  diffFindingGateOf,
  diffNamingFailuresOf,
  formatRefusalMessageOf,
  hasParsedProblems,
  parseFindingGateStderr,
  parseNamingReport,
  selectDoorGateChecksOf,
} from "./door-gate-diff";

const EXECUTABLE_MODE = 0o755;
const E2E_TIMEOUT_MS = 30_000;
const SHORT_TIMEOUT_MS = 150;
const INITIAL_TICK = 100;
const TICK_STEP = 10;
const SHA_HEX_LEN = 40;
const SAMPLE_LINE = 3256;
const SHIFTED_LINE = 3260;
const SAMPLE_COL = 29;
const SAMPLE_BASE = "a".repeat(SHA_HEX_LEN);
const SAMPLE_TREE = "b".repeat(SHA_HEX_LEN);

const GIT_ENV: Record<string, string> = Object.fromEntries([
  ["GIT_AUTHOR_EMAIL", "test@example.test"],
  ["GIT_AUTHOR_NAME", "Test"],
  ["GIT_COMMITTER_EMAIL", "test@example.test"],
  ["GIT_COMMITTER_NAME", "Test"],
  ["GIT_CONFIG_GLOBAL", "/dev/null"],
  ["GIT_CONFIG_NOSYSTEM", "1"],
]);

const gitIn = (cwd: string, args: string[]): string => {
  const res = execSyncResult(["git", "-C", cwd, ...args], {
    env: { ...Bun.env, ...GIT_ENV },
  });
  if (res.code !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr.trim()}`);
  }
  return res.stdout.trim();
};

const counterClock = (): (() => number) => {
  const state = { tick: INITIAL_TICK };
  return (): number => {
    state.tick += TICK_STEP;
    return state.tick;
  };
};

const writeStubSwiftScripts = async (root: string): Promise<void> => {
  const astStub = [
    'const mode = (await Bun.file("ast.state").text()).trim();',
    'if (mode === "INFRA") {',
    '  console.error("scripts/gates/findings-baseline.ts:1: ast-grep 0.51.3 required");',
    "  process.exit(1);",
    "}",
    'if (mode === "INHERITED") {',
    '  console.error("scripts/gates/swift-ast-baseline.json:1: swift-no-ambient-now: 36 findings, ceiling 35; remove new findings");',
    "  process.exit(1);",
    "}",
    'if (mode === "NEW") {',
    '  console.error("apps/ios/Life/App.swift:9: swift-no-ambient-now: use clock()");',
    '  console.error("scripts/gates/swift-ast-baseline.json:1: swift-no-ambient-now: 37 findings, ceiling 35; remove new findings");',
    "  process.exit(1);",
    "}",
  ].join("\n");
  const lintStub = [
    'const mode = (await Bun.file("lint.state").text()).trim();',
    'if (mode === "INHERITED") {',
    '  console.error("scripts/gates/swiftlint-baseline.json:1: trailing_closure: 113 findings, ceiling 110; remove new findings");',
    "  process.exit(1);",
    "}",
    'if (mode === "NEW") {',
    '  console.error("apps/ios/Life/App.swift:4: force_try: avoid try!");',
    '  console.error("scripts/gates/swiftlint-baseline.json:1: production/force_try: 1 findings, ceiling 0; remove new findings");',
    "  process.exit(1);",
    "}",
  ].join("\n");
  await writeFile(join(root, "scripts/gates/swift-ast.ts"), astStub, "utf8");
  await writeFile(join(root, "scripts/gates/swift-lint.ts"), lintStub, "utf8");
};

const writeStubGateScripts = async (root: string): Promise<void> => {
  await mkdir(join(root, "tools"), { recursive: true });
  await mkdir(join(root, "scripts/gates"), { recursive: true });
  await mkdir(join(root, "apps/ios/Life"), { recursive: true });
  await writeFile(join(root, ".gitignore"), "node_modules/\n", "utf8");
  await writeFile(
    join(root, "scripts/gates/biome-baseline.json"),
    "{}\n",
    "utf8"
  );
  const naming = [
    "import json, pathlib, sys, time",
    'mode = pathlib.Path("naming.state").read_text().strip()',
    'item = ["apps/voice-server/openapi.json", 3256, 29, "sample_token"]',
    'if mode == "HANG":',
    "    time.sleep(5)",
    'if mode == "CRASH":',
    '    print("Traceback: boom", file=sys.stderr)',
    "    sys.exit(1)",
    'if mode == "INHERITED":',
    '    payload = {"investigate": [item]}',
    "    print(json.dumps(payload))",
    "    sys.exit(1)",
    'if mode == "NEW":',
    '    payload = {"investigate": [item], "unexpected": ["leaked_tool"]}',
    "    print(json.dumps(payload))",
    "    sys.exit(1)",
    'print("{}")',
  ].join("\n");
  await writeFile(join(root, "tools/life-naming.py"), naming, "utf8");
  await writeStubSwiftScripts(root);
};

const writeFakeBiomeBin = async (
  worktree: string,
  badFile?: string
): Promise<void> => {
  const ok = JSON.stringify({
    command: "check",
    diagnostics: [],
    summary: {
      diagnosticsNotPrinted: 0,
      errors: 0,
      skipped: 0,
      unchanged: 1,
      warnings: 0,
    },
  });
  const bad = JSON.stringify({
    command: "check",
    diagnostics: [
      {
        category: "lint/style/noVar",
        location: { path: badFile ?? "bad.ts", start: { line: 2 } },
        message: "Use let or const instead of var.",
        severity: "error",
      },
    ],
    summary: {
      diagnosticsNotPrinted: 0,
      errors: 1,
      skipped: 0,
      unchanged: 0,
      warnings: 0,
    },
  });
  const script = [
    "#!/bin/sh",
    ...(badFile === undefined
      ? []
      : [
          'for a in "$@"; do',
          `  if [ "$a" = "${badFile}" ]; then printf '%s\\n' '${bad}'; exit 1; fi`,
          "done",
        ]),
    `printf '%s\\n' '${ok}'`,
  ].join("\n");
  const binDir = join(worktree, "node_modules/.bin");
  await mkdir(binDir, { recursive: true });
  const binPath = join(binDir, "biome");
  await writeFile(binPath, `${script}\n`, "utf8");
  await chmod(binPath, EXECUTABLE_MODE);
};

const commitRepo = (root: string, msg: string): string => {
  gitIn(root, ["add", "."]);
  gitIn(root, ["commit", "-qm", msg]);
  return gitIn(root, ["rev-parse", "HEAD"]);
};

const seedGateRepo = async (
  root: string,
  opts: { ast?: string; lint?: string; naming?: string } = {}
): Promise<{ baseSha: string; commonDir: string; gateWorktree: string }> => {
  gitIn(root, ["init", "--template=", "-q", "-b", "main"]);
  await writeStubGateScripts(root);
  await writeFile(
    join(root, "naming.state"),
    `${opts.naming ?? "OK"}\n`,
    "utf8"
  );
  await writeFile(join(root, "ast.state"), `${opts.ast ?? "OK"}\n`, "utf8");
  await writeFile(join(root, "lint.state"), `${opts.lint ?? "OK"}\n`, "utf8");
  await writeFile(join(root, "apps/ios/Life/App.swift"), "let x = 1\n", "utf8");
  await writeFile(join(root, "file.ts"), "export const v = 1;\n", "utf8");
  const baseSha = commitRepo(root, "base");
  const commonDir = gitIn(root, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  const gateWorktree = join(commonDir, "life-door/gate-worktree");
  await mkdir(join(commonDir, "life-door"), { recursive: true });
  gitIn(root, [
    "worktree",
    "add",
    "--quiet",
    "--detach",
    gateWorktree,
    baseSha,
  ]);
  await writeFakeBiomeBin(gateWorktree);
  return { baseSha, commonDir, gateWorktree };
};

describe("door-gate check selection", (): void => {
  it("selects swift checks only when swift files or swift gate inputs change on darwin", (): void => {
    expect(
      selectDoorGateChecksOf(["apps/server/src/a.ts"], "darwin")
    ).toStrictEqual({
      hasBiome: true,
      hasNaming: true,
      hasSwiftAst: false,
      hasSwiftLint: false,
    });
    expect(
      selectDoorGateChecksOf(["apps/ios/Life/App.swift"], "darwin")
    ).toStrictEqual({
      hasBiome: true,
      hasNaming: true,
      hasSwiftAst: true,
      hasSwiftLint: true,
    });
    expect(
      selectDoorGateChecksOf(["apps/ios/Life/App.swift"], "linux")
    ).toStrictEqual({
      hasBiome: true,
      hasNaming: true,
      hasSwiftAst: false,
      hasSwiftLint: false,
    });
    expect(
      selectDoorGateChecksOf(["scripts/gates/swift-ceilings.json"], "darwin")
    ).toStrictEqual({
      hasBiome: true,
      hasNaming: true,
      hasSwiftAst: false,
      hasSwiftLint: true,
    });
    expect(
      selectDoorGateChecksOf(["rules/swift/no-ambient-now.yml"], "darwin")
    ).toStrictEqual({
      hasBiome: true,
      hasNaming: true,
      hasSwiftAst: true,
      hasSwiftLint: false,
    });
  });
});

describe("door-gate naming diffing", (): void => {
  it("marks identical or line-shifted naming items inherited and flags added or changed items as new", (): void => {
    const base = {
      contractEvidence: Object.fromEntries([["unrelated_domain", "digest-a"]]),
      investigate: [
        [
          "apps/voice-server/openapi.json",
          SAMPLE_LINE,
          SAMPLE_COL,
          "sample_token",
        ],
      ],
    };
    const shifted = {
      contractEvidence: Object.fromEntries([["unrelated_domain", "digest-a"]]),
      investigate: [
        [
          "apps/voice-server/openapi.json",
          SHIFTED_LINE,
          SAMPLE_COL,
          "sample_token",
        ],
      ],
    };
    expect(diffNamingFailuresOf(base, shifted)).toBeUndefined();
    expect(
      diffNamingFailuresOf(base, { ...base, unexpected: ["rogue_tool"] })
    ).toBe("unexpected: rogue_tool");
    expect(
      diffNamingFailuresOf(base, {
        ...base,
        contractEvidence: Object.fromEntries([
          ["unrelated_domain", "digest-b"],
        ]),
      })
    ).toBe("contractEvidence: unrelated_domain");
    expect(parseNamingReport("not json")).toBeUndefined();
  });
});

describe("door-gate swift diffing", (): void => {
  it("distinguishes inherited Swift baseline counts, new rises and infra errors", (): void => {
    const astFile = "scripts/gates/swift-ast-baseline.json";
    const baseParsed = parseFindingGateStderr(
      astFile,
      `${astFile}:1: swift-no-ambient-now: 36 findings, ceiling 35; remove new findings\n`
    );
    const sameCand = parseFindingGateStderr(
      astFile,
      `${astFile}:1: swift-no-ambient-now: 36 findings, ceiling 35; remove new findings\n`
    );
    expect(diffFindingGateOf(baseParsed, sameCand)).toBeUndefined();
    const raisedCand = parseFindingGateStderr(
      astFile,
      [
        "apps/ios/Life/App.swift:9: swift-no-ambient-now: use clock()",
        `${astFile}:1: swift-no-ambient-now: 37 findings, ceiling 35; remove new findings`,
      ].join("\n")
    );
    expect(diffFindingGateOf(baseParsed, raisedCand)).toBe(
      "apps/ios/Life/App.swift:9: swift-no-ambient-now: use clock()"
    );
    const infraParsed = parseFindingGateStderr(
      astFile,
      "scripts/gates/findings-baseline.ts:1: ast-grep 0.51.3 required\n"
    );
    expect(hasParsedProblems(infraParsed)).toBe(false);
  });
});

describe("door-gate refusal formatting", (): void => {
  it("names only checks with new failures and their first diagnostic", (): void => {
    const msg = formatRefusalMessageOf({
      base: SAMPLE_BASE,
      baseTree: SAMPLE_BASE,
      candidateTree: SAMPLE_TREE,
      checks: {
        biome: { result: "pass", wallMs: 10 },
        naming: {
          firstFailureLine: "investigate: x",
          origin: "inherited",
          result: "fail",
          wallMs: 20,
        },
        "swift-ast": {
          firstFailureLine: "App.swift:9: swift-no-ambient-now",
          origin: "new",
          result: "fail",
          wallMs: 5,
        },
        "swift-lint": { result: "skipped", wallMs: 0 },
      },
      installMs: 0,
      isBaseCacheHit: true,
      pr: "3393",
      verdict: "refuse",
      wallMs: 35,
    });
    expect(msg).toContain("PR #3393");
    expect(msg).toContain("swift-ast: App.swift:9: swift-no-ambient-now");
    expect(msg).not.toContain("naming:");
  });
});

const runInheritedAndNewScenario = async (
  dir: string
): Promise<{
  commonDir: string;
  first: DoorGateReport;
  refused: DoorGateReport;
  second: DoorGateReport;
}> => {
  const { baseSha, commonDir } = await seedGateRepo(dir, {
    ast: "INHERITED",
    lint: "INHERITED",
    naming: "INHERITED",
  });
  await writeFile(join(dir, "apps/ios/Life/App.swift"), "let x = 2\n", "utf8");
  const cleanSwiftSha = commitRepo(dir, "clean swift change");
  const first = await runDoorGate({
    base: baseSha,
    commonDir,
    now: counterClock(),
    platform: "darwin",
    pr: "10",
    tree: `${cleanSwiftSha}^{tree}`,
  });
  const second = await runDoorGate({
    base: baseSha,
    commonDir,
    now: counterClock(),
    platform: "darwin",
    pr: "11",
    tree: `${cleanSwiftSha}^{tree}`,
  });
  await writeFile(join(dir, "ast.state"), "NEW\n", "utf8");
  await writeFile(join(dir, "lint.state"), "NEW\n", "utf8");
  await writeFile(join(dir, "naming.state"), "NEW\n", "utf8");
  const brokenSha = commitRepo(dir, "new failures");
  const refused = await runDoorGate({
    base: baseSha,
    commonDir,
    now: counterClock(),
    platform: "darwin",
    pr: "12",
    tree: `${brokenSha}^{tree}`,
  });
  return { commonDir, first, refused, second };
};

describe("door-gate inherited, cache and new refusals", (): void => {
  it(
    "allows inherited main failures, caches base by tree sha, and refuses new Swift or naming failures",
    async (): Promise<void> => {
      const dir = await mkdtemp(join(tmpdir(), "door-gate-e2e-"));
      try {
        const { commonDir, first, refused, second } =
          await runInheritedAndNewScenario(dir);
        expect(first.verdict).toBe("allow");
        expect(first.isBaseCacheHit).toBe(false);
        expect(first.checks.naming.origin).toBe("inherited");
        expect(first.checks["swift-ast"].origin).toBe("inherited");
        expect(first.checks["swift-lint"].origin).toBe("inherited");
        expect(second.verdict).toBe("allow");
        expect(second.isBaseCacheHit).toBe(true);
        expect(refused.verdict).toBe("refuse");
        expect(refused.checks["swift-ast"].origin).toBe("new");
        expect(refused.checks["swift-lint"].origin).toBe("new");
        expect(refused.checks.naming.origin).toBe("new");
        expect(held(join(commonDir, "life-door/gate.lock"))).toBeNull();
      } finally {
        await rm(dir, { force: true, recursive: true });
      }
    },
    E2E_TIMEOUT_MS
  );
});

const runFaultScenario = async (
  dir: string
): Promise<{
  biomeRefused: DoorGateReport;
  commonDir: string;
  faulted: DoorGateReport;
  lockedOut: DoorGateReport;
}> => {
  const { baseSha, commonDir, gateWorktree } = await seedGateRepo(dir);
  await writeFakeBiomeBin(gateWorktree, "bad.ts");
  await writeFile(join(dir, "bad.ts"), "var a = 1;\n", "utf8");
  const badBiomeSha = commitRepo(dir, "bad biome");
  const biomeRefused = await runDoorGate({
    base: baseSha,
    commonDir,
    now: counterClock(),
    platform: "darwin",
    tree: `${badBiomeSha}^{tree}`,
  });
  gitIn(dir, ["checkout", "-q", baseSha]);
  await writeFile(join(dir, "naming.state"), "HANG\n", "utf8");
  await writeFile(join(dir, "ast.state"), "INFRA\n", "utf8");
  await writeFile(join(dir, "apps/ios/Life/App.swift"), "let x = 3\n", "utf8");
  const faultSha = commitRepo(dir, "hang and infra");
  const faulted = await runDoorGate({
    base: baseSha,
    commonDir,
    now: counterClock(),
    platform: "darwin",
    timeouts: { namingMs: SHORT_TIMEOUT_MS },
    tree: `${faultSha}^{tree}`,
  });
  const lockPath = join(commonDir, "life-door/gate.lock");
  const holder = takeOwned(lockPath);
  try {
    const lockedOut = await runDoorGate({
      base: baseSha,
      commonDir,
      now: counterClock(),
      queueTimeoutMs: 0,
      sleep: async (): Promise<void> => undefined,
      tree: `${faultSha}^{tree}`,
    });
    return { biomeRefused, commonDir, faulted, lockedOut };
  } finally {
    releasePath(lockPath, holder ?? undefined);
  }
};

describe("door-gate biome refusal and fault tolerance", (): void => {
  it(
    "refuses new Biome finding on changed file and never refuses on timeout, infra crash or lock timeout",
    async (): Promise<void> => {
      const dir = await mkdtemp(join(tmpdir(), "door-gate-faults-"));
      try {
        const { biomeRefused, commonDir, faulted, lockedOut } =
          await runFaultScenario(dir);
        expect(biomeRefused.verdict).toBe("refuse");
        expect(biomeRefused.checks.biome.origin).toBe("new");
        expect(biomeRefused.checks.biome.firstFailureLine).toContain(
          "bad.ts:2"
        );
        expect(faulted.verdict).toBe("allow");
        expect(faulted.checks.naming.result).toBe("timeout");
        expect(faulted.checks["swift-ast"].result).toBe("error");
        expect(lockedOut.verdict).toBe("infra-error");
        expect(lockedOut.error).toContain("gate lock timed out");
        expect(held(join(commonDir, "life-door/gate.lock"))).toBeNull();
      } finally {
        await rm(dir, { force: true, recursive: true });
      }
    },
    E2E_TIMEOUT_MS
  );
});

describe("door-gate override skips", (): void => {
  it(
    "skips cleanly when overridden via life-door/off or LIFE_DOOR_CHECK=0",
    async (): Promise<void> => {
      const dir = await mkdtemp(join(tmpdir(), "door-gate-override-"));
      try {
        const { baseSha, commonDir } = await seedGateRepo(dir);
        await writeFile(join(dir, "naming.state"), "NEW\n", "utf8");
        const brokenSha = commitRepo(dir, "broken");
        await writeFile(join(commonDir, "life-door/off"), "", "utf8");
        const fileSkipped = await runDoorGate({
          base: baseSha,
          commonDir,
          now: counterClock(),
          tree: `${brokenSha}^{tree}`,
        });
        expect(fileSkipped.verdict).toBe("skipped");
        await rm(join(commonDir, "life-door/off"), { force: true });
        const previous = Bun.env.LIFE_DOOR_CHECK;
        Bun.env.LIFE_DOOR_CHECK = "0";
        try {
          const envSkipped = await runDoorGate({
            base: baseSha,
            commonDir,
            now: counterClock(),
            tree: `${brokenSha}^{tree}`,
          });
          expect(envSkipped.verdict).toBe("skipped");
        } finally {
          if (previous === undefined) {
            Reflect.deleteProperty(Bun.env, "LIFE_DOOR_CHECK");
          } else {
            Bun.env.LIFE_DOOR_CHECK = previous;
          }
        }
      } finally {
        await rm(dir, { force: true, recursive: true });
      }
    },
    E2E_TIMEOUT_MS
  );
});
