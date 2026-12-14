import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { LIFE_CODE_DIR } from "../../core/paths";
import { CODEX, isMac } from "../../core/platform";
import { probeCodexBinary } from "./codex-verify";

describe.skipIf(!isMac)(
  "local-codex-compatibility: bundled binary loopback isolation",
  (): void => {
    it("codex-zero-tools: bundled Sol must refuse every tool in memory and voice", async (): Promise<void> => {
      const binPath = join(LIFE_CODE_DIR, CODEX);
      const reports = await Promise.all([
        probeCodexBinary(binPath, {
          callerMode: "memory",
          effort: "low",
          model: "gpt-6.1-sol",
        }),
        probeCodexBinary(binPath, {
          callerMode: "voice",
          effort: "low",
          model: "gpt-6.1-sol",
        }),
      ]);
      for (const report of reports) {
        expect(report.ok, report.detail).toBe(true);
      }
    });
  }
);
