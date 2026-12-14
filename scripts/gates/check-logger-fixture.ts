import { describe, expect, it } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exec } from "@life/server/src/core/proc";
import { z } from "zod";

const check = join(import.meta.dir, "check.ts");
const fakeBun = `#!/bin/sh
case "$MODE:$*" in
  fast-fail:scripts/gates/scrub-check.ts*) echo fixture-output >&2; exit 7 ;;
  preflight:run" "check:biome*) exit 5 ;;
  multiword:test*what-leaves.test.ts*) exit 10 ;;
esac
`;

type Logger = "fixture" | "missing" | "broken";

interface Scenario {
  logger?: Logger;
  mode: string;
}

interface CheckResult {
  calls: string;
  exit: number;
  stderr: string;
  timings: string;
}

const SHA1_LENGTH = 40;
const tree = "c".repeat(SHA1_LENGTH);
const fakeGit = `#!/bin/sh
case "$3" in
  merge-base|rev-parse) echo '${tree}' ;;
  status) [ "$MODE" = fast-fail ] && echo ' M docs/fixture.md' ;;
  diff)
    case "$*" in
      *--diff-filter=*) ;;
      *)
        case "$MODE" in
          multiword) echo SECURITY.md ;;
          fast-fail|pass) echo docs/fixture.md ;;
          *) echo apps/server/src/fixture.ts ;;
        esac
        ;;
    esac
    ;;
esac
exit 0
`;

const initFixture = async (cwd: string): Promise<void> => {
  await Promise.all(
    [".claude/skills", "apps/server/src", "docs"].map(
      (dir): Promise<string | undefined> =>
        mkdir(join(cwd, dir), { recursive: true })
    )
  );
  await Promise.all([
    writeFile(join(cwd, ".env"), "PRIVATE_FIXTURE=dotenv-value\n"),
    writeFile(join(cwd, "apps/server/src/fixture.ts"), ""),
    writeFile(join(cwd, "docs/fixture.md"), ""),
  ]);
};

const installFixtureTools = async (
  root: string,
  logger: Logger
): Promise<void> => {
  const bin = join(root, "bin");
  const telemetry = join(
    root,
    "home/.local/share/agent-config/tracking/outbox/life"
  );
  await Promise.all([
    mkdir(bin),
    mkdir(join(telemetry, ".."), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(join(bin, "bun"), fakeBun, { mode: 0o700 }),
    writeFile(join(bin, "git"), fakeGit, { mode: 0o700 }),
    // Confirming a flake normally comments on GitHub. This fixture stays offline.
    writeFile(join(bin, "gh"), "#!/bin/sh\nexit 0\n", { mode: 0o700 }),
  ]);
  if (logger === "fixture") {
    await mkdir(telemetry, { mode: 0o700 });
  } else if (logger === "broken") {
    await writeFile(telemetry, "unavailable");
  }
};

const calls = async (home: string): Promise<string> => {
  const dir = join(home, ".local/share/agent-config/tracking/outbox/life");
  const names = await readdir(dir).catch((): string[] => []);
  return (
    await Promise.all(names.map((name) => readFile(join(dir, name), "utf8")))
  ).join("\n");
};

const runCheck = async (scenario: Scenario): Promise<CheckResult> => {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), "life-check-outcomes-"))
  );
  const cwd = join(root, "repo");
  const home = join(root, "home");
  try {
    await Promise.all([
      initFixture(cwd),
      installFixtureTools(root, scenario.logger ?? "fixture"),
    ]);
    const program = process.execPath;
    const { code: exit, stderr } = await exec(
      [program, "--no-env-file", check],
      {
        cwd,
        env: Object.fromEntries([
          ["HEAVY_HELD", "1"],
          ["HOME", home],
          ["MODE", scenario.mode],
          ["PATH", `${root}/bin:/usr/bin:/bin`],
          ["PRIVATE_FIXTURE", "parent-value"],
          ["T3CODE_THREAD_ID", "fixture-thread-id"],
        ]),
        timeout: 10_000,
      }
    );
    return {
      calls: await calls(home),
      exit,
      stderr,
      timings: await readFile(join(cwd, "derived/check/timings.jsonl"), "utf8"),
    };
  } finally {
    await rm(root, { force: true, recursive: true });
  }
};

const TEST_TIMEOUT_MS = 15_000;
const failures = [
  {
    code: 7,
    mode: "fast-fail",
    name: "scrub",
    stderr: "fixture-output",
  },
  {
    code: 5,
    mode: "preflight",
    name: "biome",
    stderr: "preflight biome failed",
  },
  {
    code: 10,
    gate: "what-leaves",
    mode: "multiword",
    name: "what leaves",
    stderr: "what leaves failed",
  },
];

export const testFailures = (
  selected: "fast-fail" | "preflight" | "multiword"
): void => {
  describe("gate failure events", (): void => {
    it.each(failures.filter(({ mode }): boolean => mode === selected))(
      "records only the decisive $mode failure",
      async (scenario): Promise<void> => {
        const { code, name, stderr } = scenario;
        const run = await runCheck(scenario);
        expect(run.exit).toBe(1);
        expect(run.stderr).toContain(stderr);
        const events = run.calls
          .trimEnd()
          .split("\n")
          .map((line) =>
            z.looseObject({ code: z.number() }).parse(JSON.parse(line))
          );
        expect(events.filter((event) => event.code !== 0)).toStrictEqual([
          {
            at: expect.any(String),
            code,
            id: expect.any(String),
            phases: { [name.replaceAll(" ", "-")]: expect.any(Number) },
            repo: "eric-edouard/life",
            revision: selected === "fast-fail" ? "dirty" : tree,
            source: "gate",
          },
        ]);
        expect(run.calls).not.toContain("fixture-thread-id");
        expect(run.calls).not.toContain("parent-value");
        expect(run.calls).not.toContain("dotenv-value");
        expect(
          run.timings
            .split("\n")
            .filter((line): boolean => line.includes(`"name":"${name}"`))
        ).toStrictEqual([
          expect.stringContaining(`"code":${code},"name":"${name}"`),
        ]);
      },
      TEST_TIMEOUT_MS
    );
  });
};
export { runCheck, TEST_TIMEOUT_MS };
