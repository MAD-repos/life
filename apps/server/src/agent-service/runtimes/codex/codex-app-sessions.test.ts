import { describe, expect, test as it } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { RULES_HEADING } from "../../../core/life-names";
import { CODEX_HOME } from "../../../models/runtime-auth";
import {
  agent,
  fakeCodex,
  logFile,
} from "../../test-support/codex-app-fixture";
import { TEST_LAUNCH_WITHIN_MS } from "../../test-support/test-launch";
import { connectorReadsOf } from "../connector-reads";
import type { Agent, Update } from "../contract";
import { READS_SERVER } from "../contract";
import { agentToolConnectionOf } from "../session-tool-credentials";
import {
  approvalReplyOf,
  codexAppRuntime,
  codexHooksArgOf,
  codexServerSpecOf,
} from "./codex-app-runtime";
import { CODEX_GUARD_KEY } from "./codex-sessions";
import { codexThreadParamsOf, SECOND_LIFE_CODEX } from "./codex-thread-params";

it("codexHooksArgOf formats startup -c hooks=... matching CODEX_GUARD_KEY", () => {
  const arg = codexHooksArgOf({
    [CODEX_GUARD_KEY]: { trusted_hash: "sha256:abc" },
  });
  expect(arg).toContain("hooks={PreToolUse=[");
  expect(arg).toContain(JSON.stringify(CODEX_GUARD_KEY));
  expect(arg).toContain('trusted_hash="sha256:abc"');
});

it("the server's spec and a thread's params configure own Life vs second Life isolation, hooks, mcp_servers, developerInstructions and the thread's agent", async () => {
  const own = await codexServerSpecOf(true, {
    readCodexHooksTrust: async () => ({
      [CODEX_GUARD_KEY]: { trusted_hash: "sha256:abc" },
    }),
    readProgram: () => "/usr/local/bin/codex",
  });
  expect(own.command[0]).toBe("/usr/local/bin/codex");
  expect(own.command[1]).toBe("app-server");
  expect(own.command[2]).toBe("-c");
  expect(own.command[3]).toContain("hooks={PreToolUse=[");
  expect(own.env.NO_BROWSER).toBe("1");
  expect(own.env.CODEX_API_KEY).toBeUndefined();
  expect(own.env.OPENAI_API_KEY).toBeUndefined();
  expect(own.env.LIFE_SEND_GUARD).toBeTruthy();
  expect(own.env.LIFE_AGENT_SERVICE_AGENT).toBeUndefined();
  const ownThread = codexThreadParamsOf(agent, true);
  expect(
    (ownThread.config as { shell_environment_policy: object })
      .shell_environment_policy
  ).toEqual({
    ignore_default_excludes: true,
    inherit: "all",
    set: { LIFE_AGENT_SERVICE_AGENT: agent.id },
  });
  // An agent's thread compacts past 300k (`AGENT_CONTEXT_TOKENS`).
  expect(
    (ownThread.config as { model_auto_compact_token_limit: number })
      .model_auto_compact_token_limit
  ).toBe(300_000);
  expect(ownThread.approvalPolicy).toBe("never");
  expect(ownThread.sandbox).toBe("danger-full-access");
  expect(ownThread.developerInstructions).toBe(
    `${RULES_HEADING}\n\n${agent.rules}`
  );
  expect(
    (ownThread.config as { mcp_servers: Record<string, unknown> }).mcp_servers
      .agent_service
  ).toEqual({
    http_headers: { Authorization: `Bearer ${agent.agentToolConnection.key}` },
    url: agent.agentToolConnection.url,
  });

  // Second Life in a frozen copy: CODEX_HOME, SECOND_LIFE_CODEX, workspace-write + on-request, agent service + life_connector.
  const wasNow = process.env.LIFE_NOW;
  try {
    process.env.LIFE_NOW = "2026-11-10T09:00:00Z";
    const second = await codexServerSpecOf(false, {
      readProgram: () => "/usr/local/bin/codex",
    });
    const secondThread = codexThreadParamsOf(agent, false);
    expect(
      (secondThread.config as { shell_environment_policy: object })
        .shell_environment_policy
    ).toEqual({ set: { LIFE_AGENT_SERVICE_AGENT: agent.id } });
    expect(second.command).toEqual(["/usr/local/bin/codex", "app-server"]);
    expect(second.env.CODEX_HOME).toBe(CODEX_HOME);
    expect(second.env.LIFE_SEND_GUARD).toBeUndefined();
    expect(secondThread.approvalPolicy).toBe("on-request");
    expect(secondThread.sandbox).toBe("workspace-write");
    expect(secondThread.config).toMatchObject(SECOND_LIFE_CODEX);
    expect(
      (secondThread.config as { mcp_servers: Record<string, unknown> })
        .mcp_servers[READS_SERVER]
    ).toEqual({
      http_headers: {
        Authorization: `Bearer ${agent.agentToolConnection.key}`,
      },
      url: connectorReadsOf(agent).url,
    });
  } finally {
    if (wasNow === undefined) {
      delete process.env.LIFE_NOW;
    } else {
      process.env.LIFE_NOW = wasNow;
    }
  }
});

it("approvalReplyOf accepts for own Life and declines all approvals for second Life", () => {
  expect(
    approvalReplyOf("item/commandExecution/requestApproval", {}, true)
  ).toEqual({ result: { decision: "accept" } });
  expect(
    approvalReplyOf("item/commandExecution/requestApproval", {}, false)
  ).toEqual({ result: { decision: "decline" } });
  expect(approvalReplyOf("item/fileChange/requestApproval", {}, false)).toEqual(
    { result: { decision: "decline" } }
  );
  expect(
    approvalReplyOf(
      "item/permissions/requestApproval",
      { permissions: { fs: true } },
      false
    )
  ).toEqual({ result: { permissions: {}, scope: "turn" } });
});

it("codexAppRuntime runs start, thread/resume with mcp_servers, talk, usage, and LIFE_AGENT_SERVICE_AGENT against fake app-server", async () => {
  const rt = codexAppRuntime(false, TEST_LAUNCH_WITHIN_MS, 5000, {
    readProgram: () => fakeCodex,
  });

  // Start a new thread (tokensIn = inputTokens - cachedInputTokens = 50; tokensOut = outputTokens = 8, not double-counting reasoning).
  const s1 = await rt.start(agent, "hello");
  await s1.begun;
  const e1 = await s1.ended;
  expect(e1).toEqual({
    ok: true,
    usage: {
      contextFirst: 68,
      contextLast: 68,
      tokensCached: 10,
      tokensIn: 50,
      tokensOut: 8,
    },
  });

  // Talk resumes the thread (with mcp_servers + developerInstructions), subtracts cumulative thread totals per turn, and supports cancel().
  const updates: Update[] = [];
  const t1 = await rt.talk(agent, s1.ref, "follow up", (u) => updates.push(u));
  expect(await t1.ended).toEqual({
    ok: true,
    usage: {
      contextFirst: 68,
      contextLast: 68,
      tokensCached: 10,
      tokensIn: 50,
      tokensOut: 8,
    },
  });
  const t2 = await rt.talk(agent, s1.ref, "second turn", (u) =>
    updates.push(u)
  );
  // Cumulative thread total is now 2x, so per-turn delta must still be 1x (50 in, 10 cached, 8 out).
  expect(await t2.ended).toEqual({
    ok: true,
    usage: {
      contextFirst: 68,
      contextLast: 68,
      tokensCached: 10,
      tokensIn: 50,
      tokensOut: 8,
    },
  });
  const tHang = await rt.talk(agent, s1.ref, "[hang]", (u) => updates.push(u));
  await tHang.begun;
  await rt.cancel(s1.ref);
  expect(await tHang.ended).toEqual({ ok: false, why: "cancelled" });
  expect(t1.ref).toBe(s1.ref);
  expect(updates).toContainEqual({
    args: { query: "coffee" },
    id: "mcp_1",
    kind: "working",
    state: "in_progress",
    title: "mcp__life_connector__search",
  });
  expect(updates).toContainEqual({ kind: "words", text: "codex:follow up" });
  await rt.stop(t1.ref);

  // Stop racing an in-flight delayed `turn/start` (before `begun`) sends `turn/interrupt` once `turn.id` arrives and returns cancelled promptly.
  const slow = await rt.start(agent, "[slow-start]");
  await rt.stop(slow.ref);
  expect(await slow.ended).toEqual({ ok: false, why: "cancelled" });
  expect(rt.paused?.(agent.model)).toBeUndefined();

  // Stop on an active background turn returns cancelled and does not arm providerPause.
  const bg = await rt.start(agent, "[hang]");
  await bg.begun;
  await rt.stop(bg.ref);
  expect(await bg.ended).toEqual({ ok: false, why: "cancelled" });
  expect(rt.paused?.(agent.model)).toBeUndefined();

  // Verify RPC log: initialize had experimentalApi: true, thread/resume carried mcp_servers.agent_service + developerInstructions, and LIFE_AGENT_SERVICE_AGENT was set.
  const entries = readFileSync(logFile, "utf8")
    .trim()
    .split("\n")
    .map(
      (l) =>
        JSON.parse(l) as {
          agent?: string;
          msg: { method?: string; params?: Record<string, unknown> };
        }
    );
  // One server for every thread: spawned once, of no one agent; each thread names its agent for its tools.
  expect(entries.filter((e) => e.msg.method === "initialize")).toHaveLength(1);
  expect(entries.every((e) => e.agent === undefined)).toBe(true);
  expect(
    entries.some(
      (e) =>
        e.msg.method === "initialize" &&
        (
          e.msg.params?.capabilities as
            | { experimentalApi?: boolean }
            | undefined
        )?.experimentalApi === true
    )
  ).toBe(true);
  const resumed = entries.find((e) => e.msg.method === "thread/resume");
  expect(resumed?.msg.params?.threadId).toBe(s1.ref);
  expect(resumed?.msg.params?.developerInstructions).toBe(
    `${RULES_HEADING}\n\n${agent.rules}`
  );
  expect(
    (
      resumed?.msg.params?.config as
        | { mcp_servers?: Record<string, unknown> }
        | undefined
    )?.mcp_servers?.agent_service
  ).toBeDefined();
});

it("two agents' threads share one server, each hears only its own, and a closed one is unsubscribed while the other runs on", async () => {
  writeFileSync(logFile, "");
  const rt = codexAppRuntime(false, TEST_LAUNCH_WITHIN_MS, 5000, {
    readProgram: () => fakeCodex,
  });
  const other: Agent = {
    ...agent,
    agentToolConnection: agentToolConnectionOf("agt_ba9876543210"),
    id: "agt_ba9876543210",
  };
  const heardA: Update[] = [];
  const heardB: Update[] = [];
  const [a, b] = await Promise.all([
    rt.start(agent, "for A"),
    rt.start(other, "for B"),
  ]);
  await Promise.all([a.ended, b.ended]);
  expect(a.ref).not.toBe(b.ref);
  const ta = await rt.talk(agent, a.ref, "again A", (u) => heardA.push(u));
  const tb = await rt.talk(other, b.ref, "again B", (u) => heardB.push(u));
  await Promise.all([ta.ended, tb.ended]);
  expect(heardA).toContainEqual({ kind: "words", text: "codex:again A" });
  expect(heardA).not.toContainEqual({ kind: "words", text: "codex:again B" });
  expect(heardB).toContainEqual({ kind: "words", text: "codex:again B" });
  await rt.stop(a.ref);
  const tb2 = await rt.talk(other, b.ref, "still B", () => undefined);
  expect((await tb2.ended).ok).toBe(true);
  const methods = readFileSync(logFile, "utf8")
    .trim()
    .split("\n")
    .map(
      (l) =>
        (
          JSON.parse(l) as {
            msg: { method?: string; params?: { threadId?: string } };
          }
        ).msg
    );
  expect(methods.filter((m) => m.method === "initialize")).toHaveLength(1);
  // An earlier test's warm thread (each fake server counts its ids from 1) may let go into the same log; B running on
  // is its talk above.
  const unsubscribed = methods
    .filter((m) => m.method === "thread/unsubscribe")
    .map((m) => m.params?.threadId);
  expect(unsubscribed).toContain(a.ref);
  await rt.stop(b.ref);
});

describe("managed turn ownership", () => {
  it("presence and a racing ask share one server and resume only with the claimed key", async () => {
    await writeFile(logFile, "");
    const rt = codexAppRuntime(
      false,
      TEST_LAUNCH_WITHIN_MS,
      TEST_LAUNCH_WITHIN_MS,
      {
        readProgram: () => fakeCodex,
      }
    );
    const main = { ...agent, isMainSession: true };
    const ref = "existing_main";
    const ask = (key: string): ReturnType<typeof rt.talk> =>
      rt.talk(
        {
          ...main,
          agentToolConnection: { ...main.agentToolConnection, key },
        },
        ref,
        "Hello",
        () => undefined
      );
    const [, first] = await Promise.all([rt.keep(main, ref), ask("trn_first")]);
    await first.ended;
    await rt.keep(main, ref);
    const second = await ask("trn_second");
    await second.ended;
    await rt.stop(ref);
    const lines = (await readFile(logFile, "utf8")).trim().split("\n");
    const calls = (method: string): string[] =>
      lines.filter((line) => line.includes(JSON.stringify(method)));
    expect(calls("initialize")).toHaveLength(1);
    expect(calls("thread/start")).toHaveLength(0);
    const resumes = calls("thread/resume");
    expect(resumes).toHaveLength(2);
    expect(resumes[0]).toContain("Bearer trn_first");
    expect(resumes[1]).toContain("Bearer trn_second");
    expect(first.ref).toBe(ref);
    expect(second.ref).toBe(ref);
  });
});
