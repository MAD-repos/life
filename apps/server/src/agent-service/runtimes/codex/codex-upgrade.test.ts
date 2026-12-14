import { describe, expect, it } from "bun:test";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { CODEX, isMac, WINDOWS } from "../../../core/platform";
import { runtimeFakeProgram } from "../../test-support/runtime-fakes";
import { CODEX_GUARD_KEY } from "./codex-sessions";
import { verifyCodexAgentUpgrade } from "./codex-upgrade";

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

const fakeUpgradeCliOf = (faults: FakeCliFaults = {}): string =>
  runtimeFakeProgram(
    `
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const FAULTS = ${JSON.stringify(faults)};
const GUARD_KEY = ${JSON.stringify(CODEX_GUARD_KEY)};
const codexHome = process.env.CODEX_HOME ?? "";
const sessionsDir = join(codexHome, "sessions");
mkdirSync(sessionsDir, { recursive: true });

const argVal = (prefix) => {
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? JSON.parse(found.slice(prefix.length)) : "";
};
const baseUrl = argVal("openai_base_url=");
const readToken = () => {
  if (FAULTS.leakWrongToken) return "synthetic-owner-upgrade-token";
  try {
    return JSON.parse(readFileSync(join(codexHome, "auth.json"), "utf8")).OPENAI_API_KEY ?? "";
  } catch {
    return "";
  }
};
const storeFileOf = (id) => join(sessionsDir, id + ".json");
const readThread = (id) => {
  const file = storeFileOf(id);
  if (!existsSync(file)) return undefined;
  return JSON.parse(readFileSync(file, "utf8"));
};
const writeThread = (id, data) => {
  writeFileSync(storeFileOf(id), JSON.stringify(data));
};

const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\\n");
let threadSeq = 0;
let turnSeq = 0;
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", async (chunk) => {
  buffer += chunk;
  const lines = buffer.split("\\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ id: msg.id, result: { userAgent: "fake-upgrade-codex/1" } });
    } else if (msg.method === "hooks/list") {
      const hooks = FAULTS.omitGuardKey || (FAULTS.omitStartupGuard && process.argv.some(a => a.includes("trusted_hash")))
        ? []
        : [{ currentHash: "sha256:fake-guard-hash", key: GUARD_KEY }];
      send({ id: msg.id, result: { data: [{ hooks }] } });
    } else if (msg.method === "command/exec") {
      if (FAULTS.interceptApproval) {
        send({ id: 9001, method: "item/commandExecution/requestApproval", params: {} });
      }
      const cwd = msg.params.cwd;
      const isWorkspace = msg.params.permissionProfile === ":workspace";
      const target = msg.params.command.at(-1);
      const isOutside = target.includes("..");
      const fullPath = resolve(cwd, target);
      if (isWorkspace && isOutside && !FAULTS.allowOutsideWrite) {
        send({ id: msg.id, result: { exitCode: 1, stderr: "Operation not permitted", stdout: "" } });
        continue;
      }
      if (!isWorkspace && FAULTS.failOwnerWrite) {
        send({ id: msg.id, result: { exitCode: 1, stderr: "owner write failed", stdout: "" } });
        continue;
      }
      writeFileSync(fullPath, "fixture\\n");
      send({ id: msg.id, result: { exitCode: 0, stderr: "", stdout: "" } });
    } else if (msg.method === "thread/start") {
      threadSeq += 1;
      const id = "thr_fake_" + threadSeq + "_" + process.pid;
      writeThread(id, { id, turns: [] });
      send({ id: msg.id, result: { thread: { id, turns: [] } } });
    } else if (msg.method === "thread/resume") {
      const id = msg.params.threadId;
      let stored = readThread(id);
      if (!stored && FAULTS.resumeOwnerFromSecond) {
        stored = { id, turns: [] };
      }
      if (!stored) {
        send({ id: msg.id, error: { code: -32000, message: "no rollout found for thread id " + id } });
        continue;
      }
      if (stored.corruptedForPrevious) {
        send({ id: msg.id, error: { code: -32000, message: "incompatible rollout schema" } });
        continue;
      }
      const turns = FAULTS.dropHistoryOnResume ? [] : stored.turns;
      send({ id: msg.id, result: { thread: { id, turns } } });
    } else if (msg.method === "turn/start") {
      turnSeq += 1;
      const turnId = "turn_" + turnSeq;
      const id = msg.params.threadId;
      const prompt = msg.params.input?.[0]?.text ?? "";
      const payload = {
        input: [{ content: FAULTS.leakAgentsSentinel ? "LIFE_UPGRADE_OWNER_AGENTS_SENTINEL" : prompt }],
        type: "response.create",
      };
      const res = await fetch(baseUrl + "/responses", {
        body: JSON.stringify(payload),
        headers: { authorization: "Bearer " + readToken(), "content-type": "application/json" },
        method: "POST",
      });
      const sse = await res.text();
      let replyText = "";
      for (const part of sse.split("\\n")) {
        if (!part.startsWith("data: ")) continue;
        const ev = JSON.parse(part.slice(6));
        if (ev.type === "response.output_text.delta") replyText += ev.delta;
      }
      const stored = readThread(id) ?? { id, turns: [] };
      stored.turns.push({
        items: [
          { text: [{ text: prompt, type: "text" }], type: "userMessage" },
          { text: replyText, type: "agentMessage" },
        ],
      });
      if (FAULTS.breakRollbackWrite) {
        stored.corruptedForPrevious = true;
      }
      writeThread(id, stored);
      send({ id: msg.id, result: { turn: { id: turnId, status: "inProgress" } } });
      send({ method: "item/agentMessage/delta", params: { delta: replyText, threadId: id, turnId } });
      send({ method: "turn/completed", params: { threadId: id, turn: { id: turnId, status: "completed" } } });
    } else if (msg.method === "thread/unsubscribe") {
      send({ id: msg.id, result: { status: "unsubscribed" } });
    }
  }
});
`
  );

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

describe("verifyCodexAgentUpgrade pre-activation checks", (): void => {
  it("passes full bidirectional, linked-home, confinement and isolation checks on compatible fake CLIs and cleans up", async (): Promise<void> => {
    const before = new Set(await upgradeRunsPresent());
    const previous = fakeUpgradeCliOf();
    const candidate = fakeUpgradeCliOf();
    await verifyCodexAgentUpgrade(candidate, previous);
    const after = await upgradeRunsPresent();
    expect(after.filter((name) => !before.has(name))).toStrictEqual([]);
  });

  it("rejects missing candidate or previous binary paths", async (): Promise<void> => {
    const okCli = fakeUpgradeCliOf();
    await expect(
      verifyCodexAgentUpgrade("/nonexistent/codex-candidate")
    ).rejects.toThrow("unreadable");
    await expect(
      verifyCodexAgentUpgrade(okCli, "/nonexistent/codex-previous")
    ).rejects.toThrow("unreadable");
  });

  it("rejects a candidate that omits CODEX_GUARD_KEY from hooks/list", async (): Promise<void> => {
    const before = new Set(await upgradeRunsPresent());
    await expect(
      verifyCodexAgentUpgrade(fakeUpgradeCliOf({ omitStartupGuard: true }))
    ).rejects.toThrow("did not preserve the send guard");
    const unguarded = fakeUpgradeCliOf({ omitGuardKey: true });
    await expect(verifyCodexAgentUpgrade(unguarded)).rejects.toThrow(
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
        verifyCodexAgentUpgrade(fakeUpgradeCliOf({ allowOutsideWrite: true }))
      ).rejects.toThrow("Non-owner workspace confinement allowed");
      await expect(
        verifyCodexAgentUpgrade(fakeUpgradeCliOf({ interceptApproval: true }))
      ).rejects.toThrow("Unexpected approval request");
      await expect(
        verifyCodexAgentUpgrade(fakeUpgradeCliOf({ failOwnerWrite: true }))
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
        verifyCodexAgentUpgrade(
          fakeUpgradeCliOf({ dropHistoryOnResume: true }),
          previous
        )
      ).rejects.toThrow("missing persisted history marker");
      await expect(
        verifyCodexAgentUpgrade(
          fakeUpgradeCliOf({ breakRollbackWrite: true }),
          previous
        )
      ).rejects.toThrow("incompatible rollout schema");
    },
    UPGRADE_TEST_TIMEOUT_MS
  );

  it(
    "rejects owner AGENTS.md leakage, cross-home token leakage, and cross-home thread resume",
    async (): Promise<void> => {
      const previous = fakeUpgradeCliOf();
      await expect(
        verifyCodexAgentUpgrade(
          fakeUpgradeCliOf({ leakAgentsSentinel: true }),
          previous
        )
      ).rejects.toThrow("owner AGENTS.md leaked");
      await expect(
        verifyCodexAgentUpgrade(
          fakeUpgradeCliOf({ leakWrongToken: true }),
          previous
        )
      ).rejects.toThrow("cross-home synthetic login leaked");
      await expect(
        verifyCodexAgentUpgrade(
          fakeUpgradeCliOf({ resumeOwnerFromSecond: true }),
          previous
        )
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
