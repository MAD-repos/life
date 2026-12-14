import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isMac } from "../../../core/platform";
import { discoverCodexCandidates } from "../../../models/providers/codex-binary";
import { stageAndVerifyCodexBinary } from "../../../models/providers/codex-trust";
import { CODEX_GUARD_KEY, readCodexHooksTrust } from "./codex-sessions";

const PRIVATE_DIR_MODE = 0o700;
describe.skipIf(!isMac)(
  "agent-service Codex compatibility: live local app-server hooks/list",
  (): void => {
    it("real staged local Codex app-server returns a valid CODEX_GUARD_KEY trust hash", async (): Promise<void> => {
      const [realLocal] = (await discoverCodexCandidates()).candidates;
      const dir = await mkdtemp(join(tmpdir(), "life-agent-real-"));
      try {
        const home = join(dir, "home");
        await mkdir(home, { mode: PRIVATE_DIR_MODE, recursive: true });
        const staged =
          realLocal === undefined
            ? undefined
            : await stageAndVerifyCodexBinary(realLocal, {
                publisherCache: new Map(),
                stagingRoot: join(dir, "stage"),
              });
        const trust =
          staged?.ok === true
            ? await readCodexHooksTrust(
                staged.binary.stagedPath,
                Object.fromEntries([
                  ["CODEX_HOME", home],
                  ["HOME", home],
                  ["PATH", "/usr/bin:/bin"],
                ])
              )
            : {};
        const hash = trust[CODEX_GUARD_KEY]?.trusted_hash;
        expect(
          realLocal === undefined ||
            (staged?.ok === true && typeof hash === "string" && hash.length > 0)
        ).toBe(true);
      } finally {
        await rm(dir, { force: true, recursive: true });
      }
    });
  }
);
