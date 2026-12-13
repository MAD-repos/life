import { describe, expect, it } from "bun:test";
import { recordPassed } from "./check-trees";
import {
  BUILDER_SESSION,
  focusedReviewOf,
  makeCommandHarness,
} from "./door-hardening-fixture.test";

const commandFixture = makeCommandHarness();
const OTHER_BASE = "1111111111111111111111111111111111111111";

const commitOtaBranch = (
  f: ReturnType<typeof commandFixture>
): { head: string; tree: string } => {
  f.git("checkout", "-q", "topic");
  f.write("scripts/release/ota-server.ts", "export const page = 1;\n");
  f.git("add", "scripts/release/ota-server.ts");
  f.git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    `ota\n\nAgent-Model: example/model\nAgent-Thread: ${BUILDER_SESSION}\nAgent-Step: build`
  );
  const head = f.git("rev-parse", "HEAD");
  const tree = f.git("rev-parse", "HEAD^{tree}");
  f.git("update-ref", "refs/pull/7/head", head);
  f.config.pr.headRefOid = head;
  f.config.pr.body = focusedReviewOf({ base: f.base, head, mergeBase: f.base });
  return { head, tree };
};

const checkWithFiles = (
  f: ReturnType<typeof commandFixture>,
  files: string[]
): Promise<number> => {
  f.config.files = files;
  return f
    .run("merge-pr.ts", ["7", "--check-only"])
    .then((res: { exitCode: number }): number => res.exitCode);
};

const runCheckCodes = async (
  f: ReturnType<typeof commandFixture>,
  tree: string
): Promise<number[]> => {
  recordPassed(f.dir, tree, {
    full: false,
    platform: process.platform,
    scriptsBase: OTHER_BASE,
    swift: false,
  });
  const wrongBase = await checkWithFiles(f, ["scripts/release/ota-server.ts"]);
  recordPassed(f.dir, tree, {
    full: false,
    platform: process.platform,
    scriptsBase: f.base,
    swift: false,
  });
  const exactBase = await checkWithFiles(f, ["scripts/release/ota-server.ts"]);
  const signing = await checkWithFiles(f, ["scripts/release/ota-signing.ts"]);
  const mixed = await checkWithFiles(f, [
    "scripts/release/ota-server.ts",
    "scripts/gates/check.ts",
  ]);
  return [wrongBase, exactBase, signing, mixed];
};

describe("merge-door-scripts-isolated", (): void => {
  it("accepts exact base-matched scripts pass only for allowlisted ota-server PRs", async (): Promise<void> => {
    const f = commandFixture();
    try {
      const { tree } = commitOtaBranch(f);
      expect(await runCheckCodes(f, tree)).toStrictEqual([1, 0, 1, 1]);
    } finally {
      f.cleanup();
    }
  }, 30_000);
});
