// `biome-ignore` comments per rule: exact, shrink-only (baselines.ts reads CAPS at the base and the head), so a
// suppression can't slip past `preset: "all"`. Risk-rule suppressions block; style-rule suppressions are listed.
import { describe, expect, it, test } from "bun:test";
import { git } from "@life/server/src/core/git";
import { LIFE_CODE_DIR } from "@life/server/src/core/paths";
import { classOf } from "./finding-classes";

const listedTest = test.skipIf(!process.env.LIFE_LISTED);

const CAPS: Record<string, number> = {
  "lint/complexity/noExcessiveCognitiveComplexity": 1,
  "lint/correctness/useExhaustiveDependencies": 1,
  "lint/nursery/noUnsafeTypeAssertion": 1,
  "lint/nursery/useAtomicUpdates": 1,
  "lint/performance/noAwaitInLoops": 355,
  "lint/performance/noBarrelFile": 19,
  "lint/performance/noNamespaceImport": 170,
  "lint/security/noSecrets": 1,
  "lint/style/noNonNullAssertion": 3,
  "lint/style/useErrorCause": 1,
  "lint/suspicious/noAlert": 3,
  "lint/suspicious/noArrayIndexKey": 2,
  "lint/suspicious/noBitwiseOperators": 4,
  "lint/suspicious/noConfusingVoidType": 1,
  "lint/suspicious/noControlCharactersInRegex": 1,
  "lint/suspicious/noExplicitAny": 2,
  "lint/suspicious/noTemplateCurlyInString": 2,
  "lint/suspicious/useAwait": 6,
};

const COMMENT =
  /(?:\/\/|\/\*)\s*biome-ignore(?:-all|-start)?\s+(?<rule>[\w/]+)/gu;

const readSuppressionCounts = async (): Promise<Record<string, number>> => {
  const files = git(LIFE_CODE_DIR, [
    "grep",
    "-l",
    "--untracked",
    "biome-ignore",
    "--",
    "*.ts",
    "*.tsx",
    "*.js",
    "*.mjs",
    "*.css",
    "*.json",
    "*.jsonc",
  ])
    .stdout.toString()
    .split("\n")
    .filter(Boolean);
  const texts = await Promise.all(
    files.map((file) => Bun.file(`${LIFE_CODE_DIR}/${file}`).text())
  );
  const counts: Record<string, number> = {};
  for (const text of texts) {
    for (const match of text.matchAll(COMMENT)) {
      const rule = match.groups?.rule ?? "";
      counts[rule] = (counts[rule] ?? 0) + 1;
    }
  }
  return counts;
};

const filterByClass = (
  counts: Record<string, number>,
  want: "blocks" | "listed"
): Record<string, number> =>
  Object.fromEntries(
    Object.entries(counts).filter(
      ([rule]: [string, number]): boolean => classOf("biome", rule) === want
    )
  );

describe("biome suppressions", () => {
  it("holds no risk-rule biome-ignore beyond the shrinking caps", async () => {
    const counts = await readSuppressionCounts();
    expect(filterByClass(counts, "blocks")).toStrictEqual(
      filterByClass(CAPS, "blocks")
    );
  });

  listedTest(
    "holds no style-rule biome-ignore beyond the shrinking caps",
    async () => {
      const counts = await readSuppressionCounts();
      expect(filterByClass(counts, "listed")).toStrictEqual(
        filterByClass(CAPS, "listed")
      );
    }
  );
});
