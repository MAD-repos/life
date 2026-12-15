import { describe, expect, it, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { execSyncResult } from "../shared/script-cli";
import { testWorkspace } from "../shared/test-workspace";
import {
  baselineProblemsOf,
  findingCountsOf,
  risingFindingsOf,
} from "./findings-baseline";
import {
  assertCompleteBiomeReport,
  biomeFindingsOf,
  reductionsOf,
  scopedBiomeProblemsOf,
  TS_BASELINES,
} from "./ts-static";

describe("ts-static 1", () => {
  test("ts-gate-exact-baselines: additions and invalid counts fail while reductions within ceiling pass", (): void => {
    expect(baselineProblemsOf({ rule: 2 }, { rule: 2 })).toStrictEqual([]);
    expect(baselineProblemsOf({ rule: 2 }, { rule: 1 })).toStrictEqual([]);
    expect(baselineProblemsOf({ rule: 2 }, {})).toStrictEqual([]);
    expect(baselineProblemsOf({ rule: 2 }, { rule: 3 })).not.toStrictEqual([]);
    expect(baselineProblemsOf({}, { rule: 1 })).not.toStrictEqual([]);
    expect(baselineProblemsOf({ rule: -1 }, {})).not.toStrictEqual([]);
    const finding = biomeFindingsOf({
      diagnostics: [
        {
          category: "lint/style/useImportType",
          message: "type",
          severity: "error",
          location: { path: "a.ts", start: { line: 3 } },
        },
      ],
    });
    expect(findingCountsOf(finding)).toStrictEqual({
      "lint/style/useImportType": 1,
    });
    expect(finding[0]?.line).toBe(3);
  });
});

const fixtures = JSON.parse(
  readFileSync("rules/biome/fixtures.json", "utf8")
) as {
  rule: string;
  bad: string;
  good: string;
  path: string;
  message: string | null;
  plugin?: string;
  category?: string;
}[];
type Example = (typeof fixtures)[number];
interface Diagnostic {
  category: string;
  location: { path: string };
  message: string;
}
const results = new Map<Example, string[]>(fixtures.map((f) => [f, []]));
// Duplicate paths must run in separate invocations. Keep the exact path, category and config for every rule.
const writeExample = async (file: string, source: string): Promise<void> => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, source);
};
const runExamples = async (
  dir: string,
  examples: Map<string, Example>,
  kind: "good" | "bad",
  category: string
): Promise<void> => {
  await Promise.all(
    Array.from(examples, ([file, example]) => writeExample(file, example[kind]))
  );
  const result = execSyncResult(
    [
      resolve("node_modules/.bin/biome"),
      "lint",
      `--config-path=${dir}`,
      `--only=${category}`,
      "--reporter=json",
      "--max-diagnostics=none",
      ...examples.keys(),
    ],
    { cwd: dir }
  );
  if (!(result.stdout && [0, 1].includes(result.code))) {
    throw new Error(result.stderr);
  }
  const report: {
    diagnostics: Diagnostic[];
    summary: { unchanged: number; diagnosticsNotPrinted: number };
  } = JSON.parse(result.stdout);
  if (
    report.summary.unchanged !== examples.size ||
    report.summary.diagnosticsNotPrinted
  ) {
    throw new Error("Incomplete Biome fixture batch");
  }
  const matches = report.diagnostics.filter((row) => row.category === category);
  for (const diagnostic of matches) {
    const fixture = examples.get(resolve(dir, diagnostic.location.path));
    if (!fixture) {
      throw new Error(diagnostic.location.path);
    }
    results.get(fixture)?.push(`${kind}: ${diagnostic.message}`);
  }
};
const addExample = (
  groups: Map<string, Example>[],
  file: string,
  fixture: Example
): void => {
  const available = groups.find((group) => !group.has(file));
  if (available === undefined) {
    groups.push(new Map([[file, fixture]]));
  } else {
    available.set(file, fixture);
  }
};
const batchesOf = (dir: string): Map<string, Map<string, Example>[]> => {
  const batches = new Map<string, Map<string, Example>[]>();
  for (const fixture of fixtures) {
    const category = fixture.category ?? "plugin";
    const file = join(
      dir,
      fixture.path.endsWith(".ts")
        ? fixture.path
        : join(fixture.path, "fixture.ts")
    );
    const groups = batches.get(category) ?? [];
    addExample(groups, file, fixture);
    batches.set(category, groups);
  }
  return batches;
};
const checkExamples = async (): Promise<void> => {
  using ws = testWorkspace();
  await writeConfig(ws.path);
  for await (const [category, groups] of batchesOf(ws.path)) {
    for await (const group of groups) {
      await runExamples(ws.path, group, "bad", category);
      await runExamples(ws.path, group, "good", category);
    }
  }
};
const writeConfig = async (dir: string): Promise<void> => {
  const config = JSON.parse(readFileSync("biome.json", "utf8"));
  config.vcs = { enabled: false };
  config.extends = [
    resolve("node_modules/ultracite/config/biome/core/biome.jsonc"),
  ];
  for (const plugin of config.plugins) {
    plugin.path = resolve(plugin.path);
  }
  await writeFile(join(dir, "biome.json"), JSON.stringify(config));
};
let checked: Promise<void> | undefined;
describe("biome fixtures", () => {
  test.each(fixtures)(
    "ts-grit-rejections: $rule",
    async (fixture): Promise<void> => {
      checked ??= checkExamples();
      await checked;
      expect(results.get(fixture)).toStrictEqual(
        fixture.message === null ? [] : [`bad: ${fixture.message}`]
      );
    }
  );
});

test("ts-fallow-rejections: every policy rejects its bad file and permits read helpers and Hono queries", (): void => {
  const dir = mkdtempSync(join(tmpdir(), "life-fallow-"));
  try {
    const source = "apps/server/src/";
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "made-up-policy-fixture",
        private: true,
        type: "module",
      })
    );
    const pack = JSON.parse(readFileSync("rules/fallow/life.json", "utf8"));
    writeFileSync(join(dir, "policy.json"), JSON.stringify(pack));
    writeFileSync(
      join(dir, ".fallowrc.json"),
      JSON.stringify({
        entry: [`${source}**/*.ts`],
        rulePacks: ["policy.json"],
        boundaries: {
          // Every zone a rule names must exist, or Fallow refuses the pack.
          zones: [
            ...new Set<string>(
              pack.rules.flatMap((r: { zones?: string[] }) => r.zones ?? [])
            ),
          ].map((name): { name: string; patterns: string[] } => ({
            name,
            patterns: [`${source}${name.replace("-pure", "")}/**`],
          })),
          rules: [{ from: "core-pure", allow: [] }],
        },
      })
    );
    const files = {
      "core/effects-bad.ts":
        'import { readFileSync } from "node:fs"; readFileSync("made-up.txt"); fetch("https://example.test");',
      "core/storage-bad.ts":
        'Bun.write("made-up.txt", "fixture"); Bun.file("made-up.txt");',
      "host/http/hono-good.ts":
        'const c = { req: { query: () => "ok" } }; c.req.query();',
      "host/helpers/cli-bad.ts":
        'import { Command } from "commander"; new Command();',
      "host/http/tools/send-bad.ts":
        'import { sendOnAnswer } from "../../../memory/owner-requests/owner-request-send"; sendOnAnswer();',
      "memory/send-bad.ts":
        'import { sendOnAnswer } from "./owner-requests/owner-request-send"; sendOnAnswer();',
      "memory/matters/send-bad.ts":
        'import { sendOnAnswer } from "../owner-requests/owner-request-send"; sendOnAnswer();',
      "host/http/tools/send-good.ts":
        'import { sinceOf } from "../../../memory/owner-requests/owner-request-send"; console.log(sinceOf());',
      "memory/owner-requests/owner-request-send.ts":
        "export function sendOnAnswer() {} export function sinceOf() { return 0; }",
    };
    for (const [file, content] of Object.entries(files)) {
      const target = join(dir, source, file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    const result = execSyncResult([
      resolve("node_modules/.bin/fallow"),
      "dead-code",
      "--format",
      "json",
      "--root",
      dir,
    ]);
    const report = JSON.parse(result.stdout);
    if (report.error) {
      throw new Error(report.message);
    }
    for (const [rule, file] of [
      ["pure-filesystem", "core/effects-bad.ts"],
      ["pure-effects", "core/effects-bad.ts"],
      ["pure-bun-storage", "core/storage-bad.ts"],
      ["cli-isolation", "host/helpers/cli-bad.ts"],
      ["send-door", "host/http/tools/send-bad.ts"],
      ["send-door", "memory/send-bad.ts"],
      ["send-door", "memory/matters/send-bad.ts"],
    ]) {
      expect(
        report.policy_violations.some(
          (row: { rule_id: string; path: string }): boolean =>
            row.rule_id === rule && row.path === source + file
        )
      ).toBe(true);
    }
    expect(
      report.policy_violations.some((row: { path: string }): boolean =>
        row.path.endsWith("-good.ts")
      )
    ).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("hygiene regressions 2", (): void => {
  it("ts-gate-bounded-diagnostics: a growing rule reports changed files only, with a per-rule bound", (): void => {
    // regression case: ts-gate-bounded-diagnostics
    const finding = (
      path: string
    ): { path: string; key: string; line: number; message: string } => ({
      path,
      key: "lint/rule",
      line: 1,
      message: "rule",
    });
    const candidateLimit = 5;
    const old = Array.from(
      { length: 12_027 },
      (): { path: string; key: string; line: number; message: string } =>
        finding("old.ts")
    );
    const added = finding("changed.ts");
    expect(
      risingFindingsOf(
        [...old, added],
        { "lint/rule": old.length },
        new Set(["changed.ts"])
      )
    ).toStrictEqual([added]);
    expect(
      risingFindingsOf(
        [
          ...old,
          ...Array.from(
            { length: 8 },
            (): { path: string; key: string; line: number; message: string } =>
              added
          ),
        ],
        { "lint/rule": old.length },
        new Set(["changed.ts"])
      )
    ).toHaveLength(candidateLimit);
    expect(
      risingFindingsOf([added], { "lint/rule": 1 }, new Set(["changed.ts"]))
    ).toStrictEqual([]);
  });
});

describe("scoped-biome-keeps-local-allowances: global baselines cannot hide a new rule 3", (): void => {
  it("scoped-biome-keeps-local-allowances: global baselines cannot hide a new rule", (): void => {
    const finding = {
      key: "lint/rule",
      path: "made-up.ts",
      line: 1,
      message: "rule",
    };
    expect(scopedBiomeProblemsOf([finding], [finding])).toStrictEqual([]);
    expect(scopedBiomeProblemsOf([finding], [])).toStrictEqual([]);
    expect(reductionsOf([finding, finding], [finding])).toStrictEqual([
      "lint/rule (-1)",
    ]);
    expect(reductionsOf([finding], [])).toStrictEqual(["lint/rule (-1)"]);
    expect(reductionsOf([], [finding])).toStrictEqual([]);
    expect(reductionsOf([finding], [finding])).toStrictEqual([]);
    expect(scopedBiomeProblemsOf([], [finding])).toHaveLength(1);
    expect(scopedBiomeProblemsOf([finding], [finding, finding])).toHaveLength(
      1
    );
  });
});

type FixtureRun = (...args: string[]) => ReturnType<typeof execSyncResult>;
const scopedLintFixture = async (): Promise<
  ReturnType<typeof testWorkspace> & { run: FixtureRun }
> => {
  const ws = testWorkspace();
  await mkdir(join(ws.path, "node_modules/.bin"), { recursive: true });
  await Promise.all([
    writeFile(join(ws.path, "biome.json"), "{}"),
    writeFile(join(ws.path, "deleted.ts"), "export const removed = 1;"),
    writeFile(
      join(ws.path, "node_modules/.bin/biome"),
      '#!/bin/sh\nfor path in "$@"; do case "$path" in *.ts) [ -f "$path" ] || { echo "missing file" >&2; exit 2; } ;; esac; done\necho \'{"diagnostics":[]}\'\n',
      { mode: 0o755 }
    ),
  ]);
  const run: FixtureRun = (...args: string[]) =>
    execSyncResult(args, { cwd: ws.path });
  run("git", "init", "-q");
  run("git", "add", "biome.json", "deleted.ts");
  run(
    "git",
    "-c",
    "user.name=T",
    "-c",
    "user.email=t@example.invalid",
    "commit",
    "-qm",
    "base"
  );
  run("git", "update-ref", "refs/remotes/origin/main", "HEAD");
  await rm(join(ws.path, "deleted.ts"));
  return Object.assign(ws, { run });
};

const SHRINK_SCAN_JSON = JSON.stringify({
  command: "check",
  diagnostics: [{ category: "lint/new", message: "new", severity: "error" }],
  summary: {
    diagnosticsNotPrinted: 0,
    errors: 1,
    skipped: 0,
    unchanged: 1,
    warnings: 0,
  },
});

const setupShrinkPatchFixture = async (
  ws: ReturnType<typeof testWorkspace>
): Promise<{ file: string; run: FixtureRun }> => {
  const file = join(ws.path, TS_BASELINES.biome);
  await mkdir(join(ws.path, "node_modules/.bin"), { recursive: true });
  await mkdir(join(ws.path, "scripts/gates"), { recursive: true });
  await Promise.all([
    writeFile(
      join(ws.path, "node_modules/.bin/biome"),
      "#!/bin/sh\ncat scan.json\nexit 1\n",
      { mode: 0o755 }
    ),
    writeFile(file, '{"lint/old": 2}\n'),
    writeFile(join(ws.path, "scan.json"), SHRINK_SCAN_JSON),
  ]);
  const run: FixtureRun = (...args: string[]) =>
    execSyncResult(args, { cwd: ws.path });
  run("git", "init", "-q");
  run("git", "add", TS_BASELINES.biome);
  run(
    "git",
    "-c",
    "user.name=T",
    "-c",
    "user.email=t@example.invalid",
    "commit",
    "-qm",
    "base"
  );
  run("git", "update-ref", "refs/remotes/origin/main", "HEAD");
  return { file, run };
};

describe("ts-static 4", () => {
  test("scoped-biome-includes-deletions: deleting a script is checked against its base and a typo is rejected", async () => {
    using fixture = await scopedLintFixture();
    const { run } = fixture;
    const script = resolve("scripts/gates/ts-static.ts");
    expect(run("bun", script, "biome", "deleted.ts").code).toBe(0);
    const typo = run("bun", script, "biome", "never-existed.ts");
    expect(typo.code).toBe(1);
    expect(typo.stderr).toContain("exists in neither tree");
  });
});

describe("ts-static 5", () => {
  it("rejects incomplete Biome reports when shrinking or when fatal/skipped", () => {
    const valid = {
      command: "check",
      diagnostics: [{ category: "lint/a", message: "m", severity: "error" }],
      summary: {
        diagnosticsNotPrinted: 0,
        errors: 1,
        skipped: 0,
        unchanged: 1,
        warnings: 0,
      },
    };
    expect(() =>
      assertCompleteBiomeReport(valid, biomeFindingsOf(valid), true)
    ).not.toThrow();
    for (const bad of [
      { ...valid, summary: { ...valid.summary, skipped: 1 } },
      { ...valid, summary: { ...valid.summary, diagnosticsNotPrinted: 1 } },
      { ...valid, summary: { ...valid.summary, unchanged: 0 } },
      { ...valid, summary: { ...valid.summary, errors: 2 } },
      {
        ...valid,
        diagnostics: [{ category: "parse", message: "bad", severity: "error" }],
      },
    ]) {
      expect(() =>
        assertCompleteBiomeReport(bad, biomeFindingsOf(bad), true)
      ).toThrow();
    }
  });
});

describe("ts-static 6", () => {
  it("emits an idempotent downward-only diff from shrink-baselines --patch without mutating disk", async () => {
    using ws = testWorkspace();
    const { file, run } = await setupShrinkPatchFixture(ws);
    const shrink = resolve("scripts/gates/shrink-baselines.ts");
    const patch = run("bun", shrink, "--patch", "biome");
    expect(patch.code).toBe(0);
    expect(await readFile(file, "utf8")).toBe('{"lint/old": 2}\n');
    expect(
      execSyncResult(["git", "apply", "-"], {
        cwd: ws.path,
        stdin: patch.stdout,
      }).code
    ).toBe(0);
    expect(await readFile(file, "utf8")).toBe("{}\n");
    expect(run("bun", shrink, "--patch", "biome")).toMatchObject({
      code: 0,
      stdout: "",
    });
  });
});
