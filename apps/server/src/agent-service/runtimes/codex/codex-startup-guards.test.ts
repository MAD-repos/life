import { describe, expect, it, spyOn } from "bun:test";
import {
  access,
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readlink,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CodexResolveResult } from "../../../models/providers/codex-binary";
import { CODEX_HOME } from "../../../models/runtime-auth";
import type { Agent } from "../contract";
import { sendRefusalOf } from "../send-guard";
import {
  approvalReplyOf,
  codexAppRuntime,
  codexServerSpecOf,
} from "./codex-app-runtime";
import {
  CODEX_GUARD_KEY,
  mainCodexHome,
  readCodexHooksTrust,
} from "./codex-sessions";
import {
  codexThreadParamsOf,
  MAIN_SESSION_CODEX,
  SECOND_LIFE_CODEX,
} from "./codex-thread-params";

const PRIVATE_DIR_MODE = 0o700;
const MIN_SPEC_ARGS = 4;
const SHA_LEN = 64;
const BIN_SIZE = 128;
const TIMEOUT_MS = 1000;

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

const isPresent = async (p: string): Promise<boolean> => {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
};

const makeEnv = (dir: string): Record<string, string> =>
  Object.fromEntries([
    ["CODEX_HOME", dir],
    ["HOME", dir],
    ["PATH", "/usr/bin:/bin"],
  ]);

const writeFakeHooksScript = async (
  filePath: string,
  jsonReply: string
): Promise<void> => {
  const script = [
    "#!/bin/sh",
    "read l1",
    "read l2",
    "read l3",
    `printf '%s\\n' '${jsonReply}'`,
    "exit 0",
    "",
  ].join("\n");
  await writeFile(filePath, script);
  await chmod(filePath, PRIVATE_DIR_MODE);
};

const makeSampleAgent = (dir: string, isMainSession: boolean): Agent => ({
  power: "full",
  agentToolConnection: { key: "k", url: "http://127.0.0.1:9999/mcp" },
  effort: "low",
  folder: dir,
  id: "agent_1",
  isMainSession,
  model: "gpt-6.1-sol",
  title: "Test Agent",
});

const inspectMainHomeLinks = async (
  dir: string
): Promise<{
  authLink: string;
  created: string;
  hasAgents: boolean;
  hasConfig: boolean;
  isAuthLink: boolean;
  isSessLink: boolean;
  mainHome: string;
  sourceHome: string;
}> => {
  const sourceHome = join(dir, "user-codex");
  const mainHome = join(dir, "main-codex");
  await mkdir(sourceHome, { mode: PRIVATE_DIR_MODE, recursive: true });
  await Promise.all([
    writeFile(join(sourceHome, "auth.json"), '{"ok":true}'),
    writeFile(join(sourceHome, "AGENTS.md"), "PERSONAL_RULES"),
    writeFile(join(sourceHome, "config.toml"), "model = 'custom'\n"),
  ]);
  const created = await mainCodexHome(sourceHome, mainHome);
  const [authStat, authLink, sessStat, hasAgents, hasConfig] =
    await Promise.all([
      lstat(join(mainHome, "auth.json")),
      readlink(join(mainHome, "auth.json")),
      lstat(join(mainHome, "sessions")),
      isPresent(join(mainHome, "AGENTS.md")),
      isPresent(join(mainHome, "config.toml")),
    ]);
  return {
    authLink,
    created,
    hasAgents,
    hasConfig,
    isAuthLink: authStat.isSymbolicLink(),
    isSessLink: sessStat.isSymbolicLink(),
    mainHome,
    sourceHome,
  };
};

describe("agent-service Codex compatibility: hooks trust and send guard", (): void => {
  it("refuses to start an agent when Codex omits CODEX_GUARD_KEY from hooks/list", async (): Promise<void> => {
    await withTempDir(
      "life-agent-nohook-",
      async (dir: string): Promise<void> => {
        const fakeNoHooks = join(dir, "codex-no-hooks.sh");
        await writeFakeHooksScript(
          fakeNoHooks,
          '{"id":2,"result":{"data":[{"hooks":[]}]}}'
        );
        await expect(
          readCodexHooksTrust(fakeNoHooks, makeEnv(dir))
        ).rejects.toThrow("no agent starts unguarded");
      }
    );
  });

  it("discovers CODEX_GUARD_KEY via hooks/list and injects trusted_hash into startup -c hooks=...", async (): Promise<void> => {
    await withTempDir(
      "life-agent-hook-",
      async (dir: string): Promise<void> => {
        const fakeHooks = join(dir, "codex-with-hooks.sh");
        await writeFakeHooksScript(
          fakeHooks,
          `{"id":2,"result":{"data":[{"hooks":[{"key":${JSON.stringify(CODEX_GUARD_KEY)},"currentHash":"abc123hash"}]}]}}`
        );
        const spec = await codexServerSpecOf(true, {
          readProgram: (): string => fakeHooks,
        });
        const [bin, sub, flag, configArg] = spec.command;
        expect(spec.command.length).toBeGreaterThanOrEqual(MIN_SPEC_ARGS);
        expect([bin, sub, flag]).toStrictEqual([fakeHooks, "app-server", "-c"]);
        expect(configArg).toContain("PreToolUse");
        expect(configArg).toContain(JSON.stringify(CODEX_GUARD_KEY));
        expect(configArg).toContain('trusted_hash="abc123hash"');
      }
    );
  });

  it("enforces PreToolUse send-guard denial on outbound commands while allowing read-only commands", (): void => {
    const facts = { ownAddresses: ["owner@example.com"] };
    const blockedInput = Object.fromEntries([
      [
        "tool_input",
        { command: "gog gmail send --to someone@example.com --body hi" },
      ],
      ["tool_name", "Bash"],
    ]);
    const allowedInput = Object.fromEntries([
      ["tool_input", { command: "git status --short" }],
      ["tool_name", "Bash"],
    ]);
    const blocked = sendRefusalOf(blockedInput, facts);
    expect(blocked).toBeDefined();
    expect(blocked).toContain("send guard");
    expect(sendRefusalOf(allowedInput, facts)).toBeUndefined();
  });
});

describe("agent-service Codex compatibility: main-session and second-Life isolation", (): void => {
  it("full main links native instructions alongside login and sessions while excluding the personal config file", async (): Promise<void> => {
    await withTempDir(
      "life-agent-home-",
      async (dir: string): Promise<void> => {
        const res = await inspectMainHomeLinks(dir);
        expect(res.created).toBe(res.mainHome);
        expect(res.isAuthLink).toBe(true);
        expect(res.authLink).toBe(join(res.sourceHome, "auth.json"));
        expect(res.isSessLink).toBe(true);
        expect([res.hasAgents, res.hasConfig]).toStrictEqual([true, false]);
      }
    );
  });

  it("keeps second-Life on Life CODEX_HOME with workspace-write and declined approvals", async (): Promise<void> => {
    await withTempDir("life-agent-2nd-", async (dir: string): Promise<void> => {
      const secondSpec = await codexServerSpecOf(false, {
        readProgram: (): string => "/verified/codex",
      });
      expect(secondSpec.env.CODEX_HOME).toBe(CODEX_HOME);
      expect(secondSpec.command).toStrictEqual([
        "/verified/codex",
        "app-server",
      ]);
      const secondParams = codexThreadParamsOf(
        makeSampleAgent(dir, false),
        false
      );
      expect(secondParams.approvalPolicy).toBe("on-request");
      expect(secondParams.sandbox).toBe("workspace-write");
      expect(secondParams.config).toMatchObject(SECOND_LIFE_CODEX);
      expect(
        JSON.stringify(
          approvalReplyOf("item/commandExecution/requestApproval", {}, false)
            .result
        )
      ).toContain('"decline"');
      const mainParams = codexThreadParamsOf(makeSampleAgent(dir, true), true);
      expect(mainParams.config).toMatchObject(MAIN_SESSION_CODEX);
    });
  });
});

describe("agent-service Codex compatibility: verified local binary injection", (): void => {
  it("uses injectable resolveBinary for staged launch, hooks trust, and typed failure blocks", async (): Promise<void> => {
    const trustedPaths: string[] = [];
    const stagedBin = {
      identity: {
        ctimeMs: 1,
        dev: 1,
        ino: 1,
        mtimeMs: 1,
        path: "/staged/codex",
        sha256: "a".repeat(SHA_LEN),
        size: BIN_SIZE,
      },
      sourcePath: "/src/codex",
      stagedPath: "/staged/codex",
    };
    const spec = await codexServerSpecOf(true, {
      readCodexHooksTrust: (program: string) => {
        trustedPaths.push(program);
        return Promise.resolve({
          [CODEX_GUARD_KEY]: Object.fromEntries([["trusted_hash", "h1"]]),
        });
      },
      resolveBinary: (): Promise<CodexResolveResult> =>
        Promise.resolve({ binary: stagedBin, ok: true, rejections: [] }),
    });
    expect([spec.command[0], trustedPaths]).toStrictEqual([
      "/staged/codex",
      ["/staged/codex"],
    ]);
    const untrustedResolve = (): Promise<CodexResolveResult> =>
      Promise.resolve({
        kind: "untrusted_cli",
        message: "bad signature",
        ok: false,
        rejections: [],
      });
    await expect(
      codexServerSpecOf(false, { resolveBinary: untrustedResolve })
    ).rejects.toMatchObject({ name: "untrusted_cli" });
    const rt = codexAppRuntime(false, TIMEOUT_MS, TIMEOUT_MS, {
      resolveBinary: untrustedResolve,
    });
    expect(await rt.block()).toContain("untrusted_cli");
  });
});

describe("agent-service Codex managed resolution", (): void => {
  it("defaults production resolution to resolveManagedCodex when no test binary is injected", async (): Promise<void> => {
    const runtimeAuth = await import("../../../models/runtime-auth");
    const spy = spyOn(runtimeAuth, "resolveManagedCodex").mockResolvedValue({
      kind: "missing_cli",
      message: "managed codex not installed",
      ok: false,
      rejections: [],
    });
    try {
      await expect(codexServerSpecOf(false)).rejects.toMatchObject({
        message: "managed codex not installed",
        name: "missing_cli",
      });
      const rt = codexAppRuntime(false, TIMEOUT_MS, TIMEOUT_MS);
      expect(await rt.block()).toBe("missing_cli: managed codex not installed");
      expect(spy).toHaveBeenCalledWith();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("agent-service Codex Windows confinement", (): void => {
  it("enforces Windows unelevated workspace confinement for non-owner agents only", async (): Promise<void> => {
    await withTempDir(
      "life-agent-win-sandbox-",
      async (dir: string): Promise<void> => {
        const nonOwnerSpec = await codexServerSpecOf(false, {
          readProgram: (): string => "/verified/codex.exe",
          windows: true,
        });
        expect(nonOwnerSpec.command).toStrictEqual([
          "/verified/codex.exe",
          "app-server",
          "-c",
          'windows.sandbox="unelevated"',
        ]);
        const nonOwnerParams = codexThreadParamsOf(
          makeSampleAgent(dir, false),
          false,
          true
        );
        expect(nonOwnerParams).toMatchObject({
          approvalPolicy: "on-request",
          config: { ...SECOND_LIFE_CODEX, windows: { sandbox: "unelevated" } },
          sandbox: "workspace-write",
        });
        const ownerSpec = await codexServerSpecOf(true, {
          readCodexHooksTrust: () =>
            Promise.resolve({
              [CODEX_GUARD_KEY]: Object.fromEntries([["trusted_hash", "h1"]]),
            }),
          readProgram: (): string => "/verified/codex.exe",
          windows: true,
        });
        expect(ownerSpec.command).not.toContain('windows.sandbox="unelevated"');
        const ownerParams = codexThreadParamsOf(
          makeSampleAgent(dir, false),
          true,
          true
        );
        expect(ownerParams).toMatchObject({
          approvalPolicy: "never",
          sandbox: "danger-full-access",
        });
        expect(ownerParams.config).not.toHaveProperty("windows");
      }
    );
  });
});
