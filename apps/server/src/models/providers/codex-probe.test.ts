import { describe, expect, it } from "bun:test";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIFE_CODE_DIR } from "../../core/paths";
import { CODEX, isMac } from "../../core/platform";
import {
  resolveTrustedCodexBinary,
  stageAndVerifyCodexBinary,
} from "./codex-trust";
import { probeCodexBinary } from "./codex-verify";

const PRIVATE_DIR_MODE = 0o700;

const withTempDir = async <T>(
  prefix: string,
  fn: (dir: string) => Promise<T>
): Promise<T> => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  await chmod(dir, PRIVATE_DIR_MODE);
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
};

const resolveVerifiedCodexBinary = async (
  stagingRoot: string
): Promise<string | undefined> => {
  const local = await resolveTrustedCodexBinary({
    publisherCache: new Map(),
    stagingRoot,
  });
  if (local.ok) {
    return local.binary.stagedPath;
  }
  const bundled = await stageAndVerifyCodexBinary(join(LIFE_CODE_DIR, CODEX), {
    publisherCache: new Map(),
    stagingRoot,
  });
  return bundled.ok ? bundled.binary.stagedPath : undefined;
};

const writeSilentDropCli = async (dir: string): Promise<string> => {
  const cliPath = join(dir, "drop-tools-codex.sh");
  const script = [
    "#!/bin/sh",
    'out=""',
    'while [ "$#" -gt 0 ]; do',
    '  if [ "$1" = "-o" ]; then out="$2"; shift 2; continue; fi',
    "  shift",
    "done",
    'printf \'{"ok":true}\' > "$out"',
    'echo \'{"type":"turn.completed","usage":{"input_tokens":12,"cached_input_tokens":4,"output_tokens":6}}\'',
    "exit 0",
    "",
  ].join("\n");
  await writeFile(cliPath, script);
  await chmod(cliPath, PRIVATE_DIR_MODE);
  return cliPath;
};

describe("local-codex-compatibility: probe fails closed on missing tool refusals", (): void => {
  it("rejects a CLI that omits injected tool outputs even when final text and usage match", async (): Promise<void> => {
    await withTempDir(
      "life-codex-drop-",
      async (dir: string): Promise<void> => {
        const fakeCli = await writeSilentDropCli(dir);
        const report = await probeCodexBinary(fakeCli, {
          callerMode: "memory",
          model: "gpt-6.1-sol",
        });
        expect(report.ok).toBe(false);
        expect(report.failure).toBe("unsupported_cli");
        expect(report.detail).toContain("unconfirmed tool refusals");
        expect(report.detail).toContain("exec_command");
        expect(report.detail).toContain("collaboration.spawn_agent");
      }
    );
  });
});

describe.skipIf(!isMac)(
  "local-codex-compatibility: negative-control probe catches exposed tools and leaked instructions",
  (): void => {
    it("catches unhardened view_image local file read and leaked cwd/AGENTS.md", async (): Promise<void> => {
      await withTempDir(
        "life-codex-neg-",
        async (dir: string): Promise<void> => {
          const verifiedPath = await resolveVerifiedCodexBinary(dir);
          expect(verifiedPath).toBeDefined();
          const negReport = await probeCodexBinary(verifiedPath ?? "", {
            callerMode: "memory",
            model: "gpt-6.1-sol",
            rawArgs: ({
              binary,
              cwd,
              model,
              reply,
            }: {
              binary: string;
              cwd: string;
              model: string;
              reply: string;
              schema: string;
            }): string[] => [
              binary,
              "exec",
              "--skip-git-repo-check",
              "-s",
              "read-only",
              "-C",
              cwd,
              "-m",
              model,
              "-",
              "--ephemeral",
              "--json",
              "-o",
              reply,
            ],
          });
          expect(negReport.ok).toBe(false);
          expect(negReport.leakedSentinels).toContain("cwd/AGENTS.md");
          expect(negReport.leakedSentinels).toContain("view_image:probe.png");
          expect(negReport.executedTools).toContain("view_image");
        }
      );
    });
  }
);
