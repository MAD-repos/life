import { describe, expect, it } from "bun:test";
import { isScriptsIsolatedLanding } from "./check-scope";
import { hasPassedWhole, recordPassed } from "./check-trees";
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
  it("requires an exact base-matched pass for the allowlisted OTA server", async (): Promise<void> => {
    const f = commandFixture();
    try {
      const { tree } = commitOtaBranch(f);
      f.config.files = [OTA_FILE];

      recordPassed(f.dir, tree, { ...PASS, scriptsBase: OTHER_BASE });
      expect(hasPassedWhole(f.dir, tree, { scriptsBase: f.base })).toBe(false);

      recordPassed(f.dir, tree, { ...PASS, scriptsBase: f.base });
      expect((await f.run("merge-pr.ts", ["7", "--check-only"])).exitCode).toBe(
        0
      );
      expect(hasPassedWhole(f.dir, tree)).toBe(false);
    } finally {
      f.cleanup();
    }
  }, 30_000);

  it("signing and mixed gate changes always require a whole check", (): void => {
    expect(isScriptsIsolatedLanding(["scripts/release/ota-signing.ts"])).toBe(
      false
    );
    expect(isScriptsIsolatedLanding([OTA_FILE, "scripts/gates/check.ts"])).toBe(
      false
    );
  });
});
