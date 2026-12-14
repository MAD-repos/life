import { describe, expect, it, onTestFinished } from "bun:test";
import { recordPassed } from "./check-trees";
import {
  BUILDER_SESSION,
  focusedReviewOf,
  makeCommandHarness,
} from "./door-hardening-fixture.test";

const commandFixture = makeCommandHarness();
const OTA_FILE = "scripts/release/ota-server.ts";
const PASS: { full: boolean; platform: NodeJS.Platform; swift: boolean } = {
  full: false,
  platform: process.platform,
  swift: false,
};
const OTHER_BASE = "1111111111111111111111111111111111111111";

const commitOtaBranch = (
  f: ReturnType<typeof commandFixture>
): { head: string; tree: string } => {
  f.git("checkout", "-q", "topic");
  f.write(OTA_FILE, "export const page = 1;\n");
  f.git("add", OTA_FILE);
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

describe("merge-door-scripts-isolated", (): void => {
  it("requires an exact base and refuses signing and mixed changes at the merge command", async (): Promise<void> => {
    const f = commandFixture();
    const expectRefusal = async (files: string[]): Promise<void> => {
      f.config.files = files;
      const refusal = await f.run("merge-pr.ts", ["7", "--check-only"]);
      expect(refusal.exitCode).toBe(1);
      expect(refusal.stderr).toContain("never passed the whole check");
    };

    onTestFinished(() => f.cleanup());
    const { tree } = commitOtaBranch(f);
    recordPassed(f.dir, tree, { ...PASS, scriptsBase: OTHER_BASE });
    await expectRefusal([OTA_FILE]);
    recordPassed(f.dir, tree, { ...PASS, scriptsBase: f.base });
    expect((await f.run("merge-pr.ts", ["7", "--check-only"])).exitCode).toBe(
      0
    );
    await expectRefusal(["scripts/release/ota-signing.ts"]);
    await expectRefusal([OTA_FILE, "scripts/gates/check.ts"]);
  }, 30_000);
});
