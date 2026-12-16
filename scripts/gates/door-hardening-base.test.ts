import { describe, expect, test as it } from "bun:test";
import { isDoorMerge, makeCommandHarness } from "./door-hardening-fixture.test";

const commandFixture = makeCommandHarness();
const DOOR_TEST_TIMEOUT_MS = 30_000;

// Regression case: door-base-in-head (allows unrelated clean main moves, refuses overlapping/conflicting moves)
const resetHarness = (
  f: ReturnType<typeof commandFixture>,
  base: string
): void => {
  f.git("checkout", "-qf", "main");
  f.git("update-ref", "refs/heads/main", base);
  f.config.baseOid = base;
  f.config.pr.headRefOid = f.head;
  f.cleanup();
};

const advanceMain = (
  f: ReturnType<typeof commandFixture>,
  path: string,
  content: string
): void => {
  f.git("checkout", "-q", "main");
  f.write(path, content);
  f.git("add", path);
  f.git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "c"
  );
  f.config.baseOid = f.git("rev-parse", "HEAD");
};

describe("door-base-in-head", () => {
  it(
    "allows unrelated clean main advances",
    async () => {
      const f = commandFixture();
      const base = f.git("rev-parse", "main");
      try {
        advanceMain(f, "apps/b.ts", "moved\n");
        expect(
          (await f.run("merge-pr.ts", ["7", "--check-only"])).exitCode
        ).toBe(0);
      } finally {
        resetHarness(f, base);
      }
    },
    DOOR_TEST_TIMEOUT_MS
  );

  it(
    "refuses overlapping main advances unless --ignore-base",
    async () => {
      const f = commandFixture();
      const base = f.git("rev-parse", "main");
      const merged = (): boolean => f.calls().some(isDoorMerge);
      try {
        advanceMain(f, "apps/a.ts", "head\n");
        const checkOnly = await f.run("merge-pr.ts", ["7", "--check-only"]);
        const ignoreBase = await f.run("merge-pr.ts", [
          "7",
          "--check-only",
          "--ignore-base",
        ]);
        const merge = await f.run("merge-pr.ts", ["7"]);
        for (const result of [checkOnly, merge]) {
          expect(result.exitCode).toBe(1);
          expect(result.stderr).toContain("lacks main");
        }
        expect(ignoreBase.exitCode).toBe(0);
        expect(merged()).toBe(false);
      } finally {
        resetHarness(f, base);
      }
    },
    DOOR_TEST_TIMEOUT_MS
  );
});
