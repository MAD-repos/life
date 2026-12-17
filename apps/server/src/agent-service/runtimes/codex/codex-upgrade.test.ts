import { describe, expect, it, spyOn } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { isThere, readJson, writeJson } from "../../../core/files";
import { isMac, WINDOWS } from "../../../core/platform";
import { CODEX } from "../../../test-data/codex-fixture";
import { runtimeFakeShell } from "../../test-support/runtime-fakes";
import type { CodexServer, ThreadEar } from "./codex-server";

import { CODEX_GUARD_KEY } from "./codex-sessions";
import { verifyCodexAgentUpgrade } from "./codex-upgrade";

const servers: typeof import("./codex-server") = await import("./codex-server");
const UPGRADE_TEST_TIMEOUT_MS = 60_000;

interface FakeCliFaults {
  allowOutsideWrite?: boolean;
  breakRollbackWrite?: boolean;
  dropHistoryOnResume?: boolean;
  failOwnerWrite?: boolean;
  interceptApproval?: boolean;
  leakAgentsSentinel?: boolean;
  leakWrongToken?: boolean;
  omitGuardKey?: boolean;
  omitStartupGuard?: boolean;
  resumeOwnerFromSecond?: boolean;
}

const faultsByPath = new Map<string, FakeCliFaults>();
const fakeUpgradeCliOf = (faults: FakeCliFaults = {}): string => {
  const hooks =
    faults.omitGuardKey === true
      ? []
      : [{ key: CODEX_GUARD_KEY, currentHash: "synthetic" }];
  const path = runtimeFakeShell(`# ${JSON.stringify(faults)}
while IFS= read -r l; do
  case "$l" in
    *'"id":2'*) printf '%s\\n' '${JSON.stringify({ id: 2, result: { data: [{ hooks }] } })}' ;;
  esac
done`);
  faultsByPath.set(path, faults);
  return path;
};

const workspaceResult = async (
  params: Record<string, unknown>,
  faults: FakeCliFaults
): Promise<{ exitCode: number; stderr?: string }> => {
  const command = z.array(z.string()).parse(params.command);
  const target = (command.at(-1) ?? "").replace("echo.fixture>", "");
  if (params.permissionProfile === ":workspace") {
    if (target.includes("..") && faults.allowOutsideWrite !== true) {
      return { exitCode: 1, stderr: "Operation not permitted" };
    }
  } else if (faults.failOwnerWrite === true) {
    return { exitCode: 1, stderr: "owner write failed" };
  }
  await writeFile(resolve(String(params.cwd), target), "fixture");
  return { exitCode: 0 };
};

interface Rollout {
  broken?: boolean;
  id: string;
  turns: string[];
}

interface TurnInput {
  ear: ThreadEar | undefined;
  faults: FakeCliFaults;
  home: string;
  params: Record<string, unknown>;
  url: string;
}
const readReply = async (
  { home, url, faults }: TurnInput,
  prompt: string
): Promise<string> => {
  const auth = readJson<Record<string, string>>(join(home, "auth.json"));
  const token =
    faults.leakWrongToken === true
      ? "synthetic-owner-upgrade-token"
      : auth?.OPENAI_API_KEY;
  const res = await fetch(`${url}/responses`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({
      input:
        faults.leakAgentsSentinel === true || isThere(join(home, "AGENTS.md"))
          ? "LIFE_UPGRADE_OWNER_AGENTS_SENTINEL"
          : prompt,
    }),
  });
  const sse = await res.text();
  const line = sse
    .split("\n")
    .find(
      (value) =>
        value.startsWith("data: ") &&
        value.includes("response.output_text.delta")
    );
  return z
    .object({ delta: z.string() })
    .parse(JSON.parse(line?.slice("data: ".length) ?? "{}")).delta;
};
const readRollout = (path: string): Rollout => {
  const thread = readJson<Rollout>(path);
  if (!thread || thread.broken === true) {
    throw new Error("incompatible rollout schema");
  }
  return thread;
};
const fakeTurn = async (input: TurnInput): Promise<void> => {
  const { home, params, faults, ear } = input;
  const prompt =
    z.array(z.object({ text: z.string() })).parse(params.input)[0]?.text ?? "";
  const reply = await readReply(input, prompt);
  const path = join(home, "sessions", String(params.threadId));
  const rollout = readRollout(path);
  rollout.turns.push(prompt, reply);
  rollout.broken = faults.breakRollbackWrite;
  writeJson(path, rollout);
  ear?.onNotice("item/agentMessage/delta", { delta: reply });
  ear?.onNotice("turn/completed", { turn: { status: "completed" } });
};

const resumeThread = (
  path: string,
  faults: FakeCliFaults
): { thread: Rollout } => {
  if (!isThere(path) && faults.resumeOwnerFromSecond === true) {
    return { thread: { id: "cross-home", turns: [] } };
  }
  const thread = readRollout(path);
  if (faults.dropHistoryOnResume === true) {
    thread.turns = [];
  }
  return { thread };
};
// Stand in at the RPC boundary for fault injection. The pinned CLI below exercises the real transport.
const startThread = (home: string): { thread: Rollout } => {
  const thread: Rollout = { id: randomUUID(), turns: [] };
  writeJson(join(home, "sessions", thread.id), thread);
  return { thread };
};
const handleThread = (
  method: string,
  home: string,
  params: Record<string, unknown>,
  faults: FakeCliFaults
): { thread: Rollout } => {
  if (method === "thread/start") {
    return startThread(home);
  }
  if (method === "thread/resume") {
    return resumeThread(
      join(home, "sessions", String(params.threadId)),
      faults
    );
  }
  throw new Error(method);
};
const fakeFactory: typeof servers.codexServerOf =
  (
    spec: Parameters<typeof servers.codexServerOf>[0],
    answer: Parameters<typeof servers.codexServerOf>[1]
  ): (() => Promise<CodexServer>) =>
  async (): Promise<CodexServer> => {
    const { command, env } = await spec();
    const home = String(env.CODEX_HOME);
    const faults = faultsByPath.get(command[0] ?? "") ?? {};
    const url = z
      .string()
      .parse(
        JSON.parse(
          command
            .find((a) => a.startsWith("openai_base_url="))
            ?.slice("openai_base_url=".length) ?? '""'
        )
      );
    await mkdir(join(home, "sessions"), { recursive: true });
    let ear: ThreadEar | undefined;
    return {
      close: () => Promise.resolve(),
      subscribe(_id: string, listener: ThreadEar): void {
        ear = listener;
      },
      release(): void {
        ear = undefined;
      },
      async request(
        method: string,
        params: Record<string, unknown> = {}
      ): Promise<Record<string, unknown>> {
        if (method === "hooks/list") {
          return {
            data: [
              {
                hooks:
                  faults.omitStartupGuard === true
                    ? []
                    : [{ key: CODEX_GUARD_KEY, currentHash: "synthetic" }],
              },
            ],
          };
        }
        if (method === "command/exec") {
          if (faults.interceptApproval === true) {
            answer("item/commandExecution/requestApproval", {});
          }
          return workspaceResult(params, faults);
        }
        if (method !== "turn/start") {
          return handleThread(method, home, params, faults);
        }
        await fakeTurn({ home, url, params, faults, ear });
        return {};
      },
    };
  };

const upgradeRunsPresent = async (): Promise<string[]> => {
  const dir = WINDOWS
    ? join(homedir(), "AppData", "Local", "LifeCodexUpgrade")
    : join(homedir(), "Library", "Caches", "LifeCodexUpgrade");
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
};

const verifyFake = async (
  candidate: string,
  previous?: string
): Promise<void> => {
  const transport = spyOn(servers, "codexServerOf").mockImplementation(
    fakeFactory
  );
  try {
    await verifyCodexAgentUpgrade(candidate, previous);
  } finally {
    transport.mockRestore();
  }
};
describe("verifyCodexAgentUpgrade pre-activation checks", (): void => {
  it("passes full bidirectional, linked-home, confinement and isolation checks on compatible fake CLIs and cleans up", async (): Promise<void> => {
    const before = new Set(await upgradeRunsPresent());
    const previous = fakeUpgradeCliOf();
    const candidate = fakeUpgradeCliOf();
    await verifyFake(candidate, previous);
    const after = await upgradeRunsPresent();
    expect(after.filter((name) => !before.has(name))).toStrictEqual([]);
  });

  it("rejects missing candidate or previous binary paths", async (): Promise<void> => {
    const okCli = fakeUpgradeCliOf();
    await expect(verifyFake("/nonexistent/codex-candidate")).rejects.toThrow(
      "unreadable"
    );
    await expect(
      verifyFake(okCli, "/nonexistent/codex-previous")
    ).rejects.toThrow("unreadable");
  });

  it("rejects a candidate that omits CODEX_GUARD_KEY from hooks/list", async (): Promise<void> => {
    const before = new Set(await upgradeRunsPresent());
    await expect(
      verifyFake(fakeUpgradeCliOf({ omitStartupGuard: true }))
    ).rejects.toThrow("did not preserve the send guard");
    const unguarded = fakeUpgradeCliOf({ omitGuardKey: true });
    await expect(verifyFake(unguarded)).rejects.toThrow(
      "no agent starts unguarded"
    );
    const after = await upgradeRunsPresent();
    expect(after.filter((name) => !before.has(name))).toStrictEqual([]);
  });
});

describe("verifyCodexAgentUpgrade confinement rejections", (): void => {
  it(
    "rejects workspace confinement escapes, unexpected approvals, and broken owner writes",
    async (): Promise<void> => {
      await expect(
        verifyFake(fakeUpgradeCliOf({ allowOutsideWrite: true }))
      ).rejects.toThrow("Non-owner workspace confinement allowed");
      await expect(
        verifyFake(fakeUpgradeCliOf({ interceptApproval: true }))
      ).rejects.toThrow("Unexpected approval request");
      await expect(
        verifyFake(fakeUpgradeCliOf({ failOwnerWrite: true }))
      ).rejects.toThrow("Expected dangerFullAccess write failed");
    },
    UPGRADE_TEST_TIMEOUT_MS
  );
});

describe("verifyCodexAgentUpgrade rollback and isolation rejections", (): void => {
  it(
    "rejects dropped forward history and incompatible rollback rollouts",
    async (): Promise<void> => {
      const previous = fakeUpgradeCliOf();
      await expect(
        verifyFake(fakeUpgradeCliOf({ dropHistoryOnResume: true }), previous)
      ).rejects.toThrow("missing persisted history marker");
      await expect(
        verifyFake(fakeUpgradeCliOf({ breakRollbackWrite: true }), previous)
      ).rejects.toThrow("incompatible rollout schema");
    },
    UPGRADE_TEST_TIMEOUT_MS
  );

  it(
    "rejects owner AGENTS.md leakage, cross-home token leakage, and cross-home thread resume",
    async (): Promise<void> => {
      const previous = fakeUpgradeCliOf();
      await expect(
        verifyFake(fakeUpgradeCliOf({ leakAgentsSentinel: true }), previous)
      ).rejects.toThrow("owner AGENTS.md leaked");
      await expect(
        verifyFake(fakeUpgradeCliOf({ leakWrongToken: true }), previous)
      ).rejects.toThrow("cross-home synthetic login leaked");
      await expect(
        verifyFake(fakeUpgradeCliOf({ resumeOwnerFromSecond: true }), previous)
      ).rejects.toThrow("unexpectedly resumed an owner thread");
    },
    UPGRADE_TEST_TIMEOUT_MS
  );
});
describe.skipIf(!isMac)(
  "verifyCodexAgentUpgrade real Codex CLI end-to-end",
  (): void => {
    it(
      "verifies the real Codex CLI binary with disposable isolated homes and zero live state",
      async (): Promise<void> => {
        const realCodex = resolve(CODEX);
        const before = new Set(await upgradeRunsPresent());
        await verifyCodexAgentUpgrade(realCodex, realCodex);
        const after = await upgradeRunsPresent();
        expect(after.filter((name) => !before.has(name))).toStrictEqual([]);
      },
      UPGRADE_TEST_TIMEOUT_MS
    );
  }
);
