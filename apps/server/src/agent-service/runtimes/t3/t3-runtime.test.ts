import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  actTurnsOf,
  unnotedSessionsOf,
} from "../../../agent-service-reads/agent-reads";
import { SCHEMA } from "../../../agent-service-reads/agent-service-schema";
import { listUsdOf } from "../../../core/prices";
import { dayNow } from "../../../memory/time/zone-store";
import { piRouteOf } from "../../../models/runtime-auth";
import {
  holdTurnSession,
  recordNativeSessions,
} from "../../store/agent-session-writes";
import type { Agent, RunEnd, Update } from "../contract";
import { PrePromptCancelled, SessionLive } from "../contract";
import { CALLS_PAST_STOP, runningUsdOf } from "../spending-in-turn";
import type { T3Client, T3Instructions } from "./t3-client";
import { T3CallFailed, t3ClientOf } from "./t3-client";
import type { T3Prepared, T3RuntimeDeps } from "./t3-runtime";
import {
  instructionsOf,
  lifeTitleOf,
  prepareT3Providers,
  REAL_T3_RUNTIME_DEPS,
  t3RuntimeOf,
  t3RuntimesOf,
  toolBridgesOf,
} from "./t3-runtime";
import { EMBEDDED_T3_BASE } from "./t3-server";
import { claimT3Tools, disarmT3Tools, t3BridgeSecret } from "./t3-tool-claims";
import type { T3Run, T3StreamItem } from "./t3-wire";
import { T3TurnItem } from "./t3-wire";

// The `codex` and `claude` runtimes over a scripted T3 (no server, no Codex): what it dispatches, what it hears, and what it does at
// a run's end, a stop, a steer, a spending stop and a lost server. Made-up agents and threads.

type Heard = T3StreamItem | { kind: "ended"; why: string };

/** A scripted T3: every call recorded, each followed thread's listener kept to play its stream. */
function fakeT3(
  o: {
    blocked?: T3Prepared["blocked"];
    unnoted?: string[];
    launchDelayMs?: number;
    /** The launch reaches T3 but its reply is lost (a crash or a disconnect). */
    isLaunchLost?: boolean;
    /** The native session id T3 holds for a thread; one for every thread by default. */
    nativeIdOf?: (threadId: string) => string;
    /** Why T3 fails a thread's projection, if it does. */
    projectionFailure?: (threadId: string) => Error | undefined;
    refuseDispatch?: (c: Record<string, unknown>) => boolean;
    /** T3 refuses the turn's instructions (a later revision held, or no host channel). */
    refuseInstructions?: boolean;
  } = {}
) {
  const calls: { kind: string; value: Record<string, unknown> }[] = [];
  const instructionsSet: T3Instructions[] = [];
  const nativeNoted: { nativeIds: readonly string[]; threadId: string }[] = [];
  const listeners = new Map<string, (item: Heard) => void>();
  const exited = Promise.withResolvers<number | null>();
  const client: T3Client = {
    close: () => undefined,
    config: () => Promise.resolve({ providers: [] }),
    createProject: (projectId, title, workspaceRoot) => {
      calls.push({
        kind: "project",
        value: { projectId, title, workspaceRoot },
      });
      return Promise.resolve();
    },
    dispatch: (command) => {
      calls.push({ kind: "dispatch", value: command });
      if (o.refuseDispatch?.(command) === true) {
        return Promise.reject(new T3CallFailed("refused", "refused"));
      }
      return Promise.resolve({});
    },
    follow: (threadId, hear) => {
      listeners.set(threadId, hear);
      return () => listeners.delete(threadId);
    },
    launch: async (input) => {
      calls.push({ kind: "launch", value: input });
      await Bun.sleep(o.launchDelayMs ?? 0);
      if (o.isLaunchLost === true) {
        throw new T3CallFailed("the connection closed");
      }
      return { threadId: String(input.threadId) };
    },
    pairingCredential: (scopes, label) => {
      calls.push({ kind: "pairingCredential", value: { label, scopes } });
      return Promise.resolve({ credential: "c", expiresAt: "e" });
    },
    setInstructions: (instructions) => {
      calls.push({ kind: "instructions", value: { ...instructions } });
      if (o.refuseInstructions === true) {
        return Promise.reject(
          new T3CallFailed("HostThreadInstructionsError", "refused")
        );
      }
      instructionsSet.push(instructions);
      return Promise.resolve();
    },
    projection: (threadId) => {
      const failure = o.projectionFailure?.(threadId);
      return failure
        ? Promise.reject(failure)
        : Promise.resolve({
            messages: [],
            providerThreads: [
              {
                appThreadId: "x",
                id: "pt_1",
                nativeThreadRef: {
                  driver: "claudeAgent",
                  nativeId: o.nativeIdOf?.(threadId) ?? "native-session-1",
                  strength: "strong",
                },
                providerSessionId: "provider-session:shared",
                status: "idle",
              },
            ],
            providerTurns: [],
            runs: [],
            turnItems: [],
          });
    },
  };
  let n = 0;
  const deps: T3RuntimeDeps = {
    clientOf: () => client,
    defaultModel: () => "test-model",
    holdTurnSession: () => true,
    newId: () => `id_${++n}`,
    noteNativeSessions: (threadId, nativeIds) => {
      nativeNoted.push({ nativeIds, threadId });
      return [];
    },
    prepare: () =>
      Promise.resolve({
        blocked: o.blocked ?? {},
        mcpServers: {},
        providerInstances: {
          ...(o.blocked?.claude ? {} : { claudeAgent: {} }),
          ...(o.blocked?.codex ? {} : { codex: {} }),
        },
      }),
    spendingStop: REAL_T3_RUNTIME_DEPS.spendingStop,
    unnotedSessions: () => o.unnoted ?? [],
    start: () =>
      Promise.resolve({
        bootstrapSecret: "s",
        exited: exited.promise,
        stop: () => Promise.resolve(),
        url: "http://t3.test",
      }),
    usdOf: (_, __, u) => u.tokensIn / 1000,
  };
  const play = (threadId: string, item: Heard) =>
    listeners.get(threadId)?.(item);
  const run = (
    threadId: string,
    messageId: string,
    status: T3Run["status"],
    ordinal = 1
  ) =>
    play(threadId, {
      event: {
        payload: {
          activeAttemptId: "att_1",
          id: `run_${ordinal}`,
          ordinal,
          startedAt: null,
          status,
          threadId,
          userMessageId: messageId,
        },
        type: "run.updated",
      },
      kind: "event",
      sequence: 1,
    });
  const item = (threadId: string, value: Record<string, unknown>) =>
    play(threadId, {
      event: {
        payload: T3TurnItem.parse({
          providerTurnId: "pturn_1",
          runId: "run_1",
          status: "completed",
          ...value,
        }),
        type: "turn-item.updated",
      },
      kind: "event",
      sequence: 2,
    });
  const usage = (
    threadId: string,
    inputTokens: number,
    other?: number,
    cachedInputTokens = 0
  ) =>
    play(threadId, {
      event: {
        payload: {
          id: "pturn_1",
          providerThreadId: "pt_1",
          runAttemptId: "att_1",
          status: "completed",
          turnTokenUsage: {
            cachedInputTokens,
            inputTokens,
            outputTokens: 10,
            ...(other === undefined
              ? {}
              : { otherUsage: { inputTokens: other, outputTokens: 0 } }),
          },
        },
        type: "provider-turn.updated",
      },
      kind: "event",
      sequence: 3,
    });
  /** One model response's running report (Codex's `last`, Pi's current message), heard at `at`. */
  const live = (
    threadId: string,
    r: { at: string; cached?: number; input: number; output: number }
  ) =>
    play(threadId, {
      event: {
        payload: {
          id: "pturn_1",
          providerThreadId: "pt_1",
          runAttemptId: "att_1",
          status: "running",
          tokenUsage: {
            cachedInputTokens: r.cached ?? 0,
            inputTokens: r.input,
            outputTokens: r.output,
            updatedAt: r.at,
            usedTokens: r.input + r.output,
          },
        },
        type: "provider-turn.updated",
      },
      kind: "event",
      sequence: 3,
    });
  return {
    calls,
    deps,
    exited,
    item,
    live,
    nativeNoted,
    play,
    instructionsSet,
    run,
    usage,
  };
}

const agent = (over: Partial<Agent> = {}): Agent => ({
  agentToolConnection: {
    key: "trn_test_a",
    url: "http://127.0.0.1:1/mcp/agt_test",
  },
  effort: "medium",
  folder: "/tmp/life-test-folder",
  id: "agt_test",
  isMainSession: true,
  model: "gpt-test",
  power: "full",
  rules: "Test rules.",
  selection: {
    instanceId: "codex",
    model: "gpt-test",
    options: [{ id: "reasoningEffort", value: "medium" }],
  },
  title: "Life",
  ...over,
});

const dispatched = (f: ReturnType<typeof fakeT3>, type: string) =>
  f.calls
    .filter((c) => c.kind === "dispatch" && c.value.type === type)
    .map((c) => c.value);

test("a new session launches a thread at his model and effort, arms the turn's credential, and maps the run to the contract", async () => {
  const f = fakeT3();
  const rt = t3RuntimeOf(f.deps);
  const updates: Update[] = [];
  const r = await rt.talk(agent(), null, "Who is my landlord?", (u) => {
    updates.push(u);
  });
  expect(r.ref).toBe("id_1");
  expect(r.link).toBe("t3-thread:id_1");
  const launch = f.calls.find((c) => c.kind === "launch")?.value;
  expect(launch).toMatchObject({
    initialMessage: { messageId: "id_2", text: "Who is my landlord?" },
    modelSelection: {
      instanceId: "codex",
      model: "gpt-test",
      options: [{ id: "reasoningEffort", value: "medium" }],
    },
    runtimeMode: "full-access",
    threadId: "id_1",
  });
  expect(claimT3Tools("id_1", "mcp", t3BridgeSecret())?.key).toBe("trn_test_a");
  f.run("id_1", "id_2", "running");
  f.item("id_1", {
    id: "i1",
    input: { cmd: "ls" },
    status: "running",
    type: "command_execution",
  });
  f.item("id_1", {
    id: "i2",
    status: "running",
    toolName: "agent_service.create_matter",
    type: "dynamic_tool",
  });
  f.item("id_1", {
    id: "i3",
    messageId: "m1",
    text: "Jean Dupont.",
    type: "assistant_message",
  });
  await r.begun;
  f.usage("id_1", 100, 50);
  f.run("id_1", "id_2", "completed");
  const end = await r.ended;
  expect(end).toMatchObject({
    ok: true,
    usage: { tokensIn: 150, tokensOut: 10 },
  });
  expect(updates).toEqual([
    {
      args: { cmd: "ls" },
      id: "i1",
      kind: "working",
      state: "in_progress",
      title: "shell",
    },
    {
      id: "i2",
      kind: "working",
      state: "in_progress",
      title: "mcp__agent_service__create_matter",
    },
    { kind: "words", text: "Jean Dupont." },
  ]);
  // The run's end disarms the thread and unloads its Codex, so the next turn's load starts a fresh bridge.
  expect(claimT3Tools("id_1", "reads", t3BridgeSecret())).toBeUndefined();
  await rt.stop("id_1");
  expect(dispatched(f, "provider-session.detach")).toEqual([
    expect.objectContaining({
      providerSessionId: "provider-session:shared",
      threadId: "id_1",
    }),
  ]);
});

test("acts-keep-their-turn: a run notes its thread's native session id as the model answers and at its unload, so the action log finds its hooks' acts", async () => {
  const f = fakeT3();
  const rt = t3RuntimeOf(f.deps, "claude");
  const r = await rt.talk(agent(), null, "go", () => undefined);
  f.run("id_1", "id_2", "running");
  f.item("id_1", {
    id: "i1",
    messageId: "m1",
    text: "Done.",
    type: "assistant_message",
  });
  await r.begun;
  f.run("id_1", "id_2", "completed");
  await r.ended;
  await rt.stop("id_1");
  expect(f.nativeNoted).toEqual([
    { nativeIds: ["native-session-1"], threadId: "id_1" },
    { nativeIds: ["native-session-1"], threadId: "id_1" },
  ]);
});

test("acts-keep-their-turn: a run a crash cut before its native note is noted from T3's record when T3 next comes up", async () => {
  // After the restart: the store holds the cut run's thread with no native id (`unnotedSessionsOf`).
  const f = fakeT3({ unnoted: ["thread-cut-by-crash"] });
  const rt = t3RuntimeOf(f.deps, "claude");
  expect(await rt.block()).toBeUndefined();
  await Bun.sleep(0);
  expect(f.nativeNoted).toEqual([
    {
      nativeIds: ["native-session-1", "thread-cut-by-crash"],
      threadId: "thread-cut-by-crash",
    },
  ]);
});

test("acts-keep-their-turn: a launch whose reply is lost still leaves the turn on its thread, and its acts find the turn once T3 comes up again", async () => {
  const db = new Database(":memory:", { strict: true });
  db.run(SCHEMA);
  db.run(
    "insert into agent (id, name, brief, runtime, folder, status, created_at, session) values ('agt_test', 'Life', '', 'claude', '', 'active', '', 'thread-before')"
  );
  db.run(
    "insert into assignment (id, said, matter_id, agent_id, opened_at, opened_by, wait_until) values ('asg_lost', 'renew the boiler contract', null, 'agt_test', '', 'owner', '')"
  );
  // Claimed on the agent's last session, as every turn is (`claimTurn`).
  db.run(
    "insert into turn (agent_id, assignment_id, session, started_at, cause) values ('agt_test', 'asg_lost', 'thread-before', '2026-12-03T09:00:00.000Z', 'start')"
  );
  const nativeIdOf = (threadId: string) =>
    threadId === "id_1" ? "native-session-1" : `native-of-${threadId}`;
  const storeDeps = (f: ReturnType<typeof fakeT3>): T3RuntimeDeps => ({
    ...f.deps,
    holdTurnSession: (agentId, threadId) =>
      holdTurnSession(db, agentId, threadId),
    noteNativeSessions: (threadId, nativeIds) =>
      recordNativeSessions(db, threadId, nativeIds, "2026-12-03T09:05:00.000Z"),
    unnotedSessions: () => unnotedSessionsOf(db, ["native-session-1"]),
  });
  const before = fakeT3({ isLaunchLost: true, nativeIdOf });
  await expect(
    t3RuntimeOf(storeDeps(before), "claude").talk(
      agent(),
      null,
      "go",
      () => undefined
    )
  ).rejects.toThrow("the connection closed");
  // T3 took it and ran it: its hook recorded an act under Claude's own session id. Life restarts and T3 comes up.
  db.run("update turn set ended_at = '2026-12-03T09:10:00.000Z'");
  const after = fakeT3({ nativeIdOf });
  expect(await t3RuntimeOf(storeDeps(after), "claude").block()).toBeUndefined();
  await Bun.sleep(0);
  expect(
    actTurnsOf(db, [
      { at: "2026-12-03T09:02:00.000Z", session: "native-session-1" },
    ])
  ).toEqual([
    expect.objectContaining({
      assignment: "asg_lost",
      said: "renew the boiler contract",
    }),
  ]);
  // Every act finds its turn now: the next start asks T3 for nothing. Each thread is asked once, even while an act
  // (one before the store held native ids) stays unmatched.
  expect(unnotedSessionsOf(db, ["native-session-1"])).toEqual([]);
  expect(unnotedSessionsOf(db, ["native-of-an-older-run"])).toEqual([]);
  db.close();
});

test("acts-keep-their-turn: the sweep keeps a thread for the next one when T3's sign-in fails, and notes one T3 says it holds no more", async () => {
  // The real client, its sign-in answered 503: no projection is ever asked, so nothing is settled.
  const f = fakeT3({ unnoted: ["thread-sign-in-failed"] });
  let sockets = 0;
  const failing = t3RuntimeOf(
    {
      ...f.deps,
      clientOf: (endpoint) =>
        t3ClientOf(endpoint, {
          fetch: () => Promise.resolve(new Response("busy", { status: 503 })),
          now: Date.now,
          openSocket: () => {
            sockets += 1;
            throw new Error("no socket in this test");
          },
        }),
    },
    "claude"
  );
  expect(await failing.block()).toBeUndefined();
  await Bun.sleep(10);
  expect(sockets).toBe(0);
  expect(f.nativeNoted).toEqual([]);
  // T3 answers that it holds no such thread: noted under its own id, never asked again.
  const g = fakeT3({
    projectionFailure: (threadId) =>
      new T3CallFailed(
        `{"_tag":"Fail","failure":{"_tag":"OrchestratorProjectionError","threadId":"${threadId}","cause":{"_tag":"ProjectionStoreThreadNotFoundError","threadId":"${threadId}"}}}`,
        "refused"
      ),
    unnoted: [
      "thread-t3-forgot",
      "thread-two",
      "thread-three",
      "thread-four",
      "thread-five",
    ],
  });
  expect(await t3RuntimeOf(g.deps, "claude").block()).toBeUndefined();
  await Bun.sleep(10);
  expect(g.nativeNoted.map((n) => n.nativeIds)).toEqual([
    ["thread-t3-forgot"],
    ["thread-two"],
    ["thread-three"],
    ["thread-four"],
    ["thread-five"],
  ]);
});

test("a managed turn with no open turn to name its thread is cancelled before its prompt", async () => {
  const f = fakeT3();
  const rt = t3RuntimeOf({ ...f.deps, holdTurnSession: () => false }, "claude");
  await expect(
    rt.talk(agent(), null, "go", () => undefined)
  ).rejects.toBeInstanceOf(PrePromptCancelled);
  expect(f.calls.filter((c) => c.kind === "launch")).toEqual([]);
});

test("codex-subagent-tokens-count: a native helper's tokens count toward the turn's usage and its spending stop", async () => {
  const f = fakeT3();
  const heard: number[] = [];
  const rt = t3RuntimeOf({
    ...f.deps,
    usdOf: (_, __, u) => {
      heard.push(u.tokensIn);
      return 0;
    },
  });
  const r = await rt.talk(agent(), null, "go", () => undefined);
  f.run("id_1", "id_2", "running");
  f.usage("id_1", 1000, 4000);
  f.run("id_1", "id_2", "completed");
  expect((await r.ended).usage?.tokensIn).toBe(5000);
  expect(heard).toEqual([5000]);
});

test("a follow-up on the kept session dispatches into its thread, after the last run's unload, and a run of another message is not this turn's", async () => {
  const f = fakeT3();
  const rt = t3RuntimeOf(f.deps);
  const first = await rt.talk(agent(), null, "one", () => undefined);
  f.run("id_1", "id_2", "running");
  f.run("id_1", "id_2", "completed");
  await first.ended;
  const second = await rt.talk(
    agent({ agentToolConnection: { key: "trn_test_b", url: "u" } }),
    "id_1",
    "two",
    () => undefined
  );
  const calls = f.calls.map((c) =>
    c.kind === "dispatch" ? String(c.value.type) : c.kind
  );
  expect(calls.indexOf("provider-session.detach")).toBeLessThan(
    calls.indexOf("message.dispatch")
  );
  expect(dispatched(f, "message.dispatch")[0]).toMatchObject({
    messageId: "id_3",
    text: "two",
    threadId: "id_1",
  });
  expect(claimT3Tools("id_1", "mcp", t3BridgeSecret())?.key).toBe("trn_test_b");
  // The first run's late update is not the second's end.
  f.run("id_1", "id_2", "completed");
  let isEnded = false;
  void second.ended.then(() => {
    isEnded = true;
  });
  await Bun.sleep(5);
  expect(isEnded).toBe(false);
  f.run("id_1", "id_3", "completed", 2);
  expect((await second.ended).ok).toBe(true);
});

test("a key no turn granted arms nothing: its bridge claims no turn", async () => {
  const f = fakeT3();
  const rt = t3RuntimeOf(f.deps);
  await rt.talk(
    agent({ agentToolConnection: { key: "ungranted-key", url: "u" } }),
    null,
    "hi",
    () => undefined
  );
  expect(claimT3Tools("id_1", "mcp", t3BridgeSecret())).toBeUndefined();
});

test("codex-idle-closes-starting-server: a slow thread start still completes its turn", async () => {
  const f = fakeT3({ launchDelayMs: 300 });
  const rt = t3RuntimeOf(f.deps);
  const r = await rt.talk(agent(), null, "slow", () => undefined);
  await Bun.sleep(200);
  f.run("id_1", "id_2", "starting");
  f.run("id_1", "id_2", "running");
  f.item("id_1", {
    id: "i1",
    messageId: "m1",
    text: "Done.",
    type: "assistant_message",
  });
  await r.begun;
  f.run("id_1", "id_2", "completed");
  expect((await r.ended).ok).toBe(true);
});

test("Stop and a cancelled signal stop the thread's run; a run Life stopped ends cancelled", async () => {
  const f = fakeT3();
  const rt = t3RuntimeOf(f.deps);
  const signal = new AbortController();
  const r = await rt.talk(
    agent(),
    null,
    "long",
    () => undefined,
    signal.signal
  );
  f.run("id_1", "id_2", "running");
  await rt.cancel("id_1");
  expect(dispatched(f, "thread.stop")).toEqual([
    expect.objectContaining({ stopDelegatedTasks: true, threadId: "id_1" }),
  ]);
  signal.abort();
  await Bun.sleep(1);
  expect(dispatched(f, "thread.stop")).toHaveLength(2);
  f.run("id_1", "id_2", "interrupted");
  expect(await r.ended).toEqual({ ok: false, why: "cancelled" });
  await expect(r.begun).rejects.toThrow("cancelled");
});

test("an aborted ask is cancelled before anything is dispatched, and a busy session refuses another prompt", async () => {
  const f = fakeT3();
  const rt = t3RuntimeOf(f.deps);
  const signal = new AbortController();
  signal.abort();
  await expect(
    rt.talk(agent(), null, "x", () => undefined, signal.signal)
  ).rejects.toBeInstanceOf(PrePromptCancelled);
  const r = await rt.talk(agent(), null, "x", () => undefined);
  await expect(
    rt.talk(agent(), r.ref, "y", () => undefined)
  ).rejects.toBeInstanceOf(SessionLive);
  expect(await rt.state(r.ref)).toBe("running");
});

test("a steer goes into the running run by its id; none runs, or T3 refuses: false", async () => {
  const f = fakeT3({
    refuseDispatch: (c) =>
      c.type === "message.dispatch" && c.text === "refused",
  });
  const rt = t3RuntimeOf(f.deps);
  expect(await rt.steer("id_1", "early")).toBe(false);
  await rt.talk(agent(), null, "go", () => undefined);
  expect(await rt.steer("id_1", "before T3 named the run")).toBe(false);
  f.run("id_1", "id_2", "running");
  expect(await rt.steer("id_1", "also this")).toBe(true);
  expect(dispatched(f, "message.dispatch").at(-1)).toMatchObject({
    dispatchMode: { targetRunId: "run_1", type: "steer_active" },
    text: "also this",
  });
  expect(await rt.steer("id_1", "refused")).toBe(false);
});

test("the spending stop tells the agent its line once, then stops a turn that keeps calling tools", async () => {
  const f = fakeT3();
  const asked: number[] = [];
  const rt = t3RuntimeOf({
    ...f.deps,
    spendingStop: (conn) =>
      REAL_T3_RUNTIME_DEPS.spendingStop(conn, (_, usd) => {
        asked.push(usd);
        return Promise.resolve(
          usd > 1 ? "Stop: this turn passed its spending limit." : undefined
        );
      }),
  });
  const r = await rt.talk(agent(), null, "go", () => undefined);
  f.run("id_1", "id_2", "running");
  f.usage("id_1", 500);
  await Bun.sleep(1);
  expect(dispatched(f, "message.dispatch")).toHaveLength(0);
  f.usage("id_1", 2000);
  await Bun.sleep(1);
  expect(dispatched(f, "message.dispatch")).toEqual([
    expect.objectContaining({
      dispatchMode: { targetRunId: "run_1", type: "steer_active" },
      text: "Stop: this turn passed its spending limit.",
    }),
  ]);
  for (let i = 0; i <= CALLS_PAST_STOP; i += 1) {
    expect(dispatched(f, "thread.stop")).toHaveLength(0);
    f.item("id_1", {
      id: `tool_${i}`,
      status: "running",
      type: "command_execution",
    });
  }
  await Bun.sleep(1);
  expect(dispatched(f, "thread.stop")).toHaveLength(1);
  f.run("id_1", "id_2", "cancelled");
  expect((await r.ended).ok).toBe(false);
});

test("t3-cached-input-counted-twice: a cache-heavy turn is priced at its list price and crosses its spending stop", async () => {
  const f = fakeT3();
  const asked: number[] = [];
  const rt = t3RuntimeOf({
    ...f.deps,
    spendingStop: (conn) =>
      REAL_T3_RUNTIME_DEPS.spendingStop(conn, (_, usd) => {
        asked.push(usd);
        return Promise.resolve(
          usd > 0.5 ? "Stop: this turn passed its spending limit." : undefined
        );
      }),
    usdOf: REAL_T3_RUNTIME_DEPS.usdOf,
  });
  await rt.talk(agent({ model: "gpt-6.3-astra" }), null, "go", () => undefined);
  f.run("id_1", "id_2", "running");
  // A million input, 95% read from cache, as T3 reports it (its input holds its cache reads).
  f.usage("id_1", 1_000_000, undefined, 950_000);
  await Bun.sleep(1);
  const listed = listUsdOf("codex:gpt-6.3-astra", dayNow(), {
    cached: 950_000,
    input: 1_000_000,
    output: 10,
  });
  expect(listed).toBeGreaterThan(0.5);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toBeCloseTo(listed ?? 0, 9);
  expect(dispatched(f, "message.dispatch")).toEqual([
    expect.objectContaining({
      text: "Stop: this turn passed its spending limit.",
    }),
  ]);
});

// Regression case: t3-live-usage-per-response. T3 reports a running turn's tokens one model response at a time (Codex's
// `tokenUsage.last`, Pi's current message); taken as the turn's whole, each response was priced alone and two of $0.32
// never crossed a $0.50 stop.
for (const shape of ["codex", "pi"] as const) {
  test(`t3-live-usage-per-response (${shape}): a turn's responses add up to its spending stop; a replay, and a report with the same input and no less output (the same response grown), counted once`, async () => {
    const f = fakeT3();
    const prepare = f.deps.prepare;
    f.deps.prepare = async () => ({
      ...(await prepare()),
      providerInstances: { codex: {}, pi: {} },
    });
    const usd: number[] = [];
    let stopAt = 0;
    const runtimes = t3RuntimesOf({
      ...f.deps,
      spendingStop: (conn) =>
        REAL_T3_RUNTIME_DEPS.spendingStop(conn, (_, at) => {
          usd.push(at);
          return Promise.resolve(
            at > stopAt
              ? "Stop: this turn passed its spending limit."
              : undefined
          );
        }),
      usdOf: REAL_T3_RUNTIME_DEPS.usdOf,
    });
    const [runtime, model] =
      shape === "pi"
        ? (["openrouter", piRouteOf().model] as const)
        : (["codex", "gpt-6.3-astra"] as const);
    const priced = (t: { cached: number; input: number; output: number }) =>
      runningUsdOf(runtime, model, {
        contextFirst: null,
        contextLast: null,
        tokensCached: t.cached,
        tokensIn: t.input - t.cached,
        tokensOut: t.output,
      });
    const first = { cached: 0, input: 40_000, output: 1000 };
    const second = { cached: 30_000, input: 41_000, output: 200 };
    // Each response alone stays under the stop; the two together pass it.
    stopAt = Math.max(priced(first), priced(second)) * 1.2;
    expect(priced(first) + priced(second)).toBeGreaterThan(stopAt);
    const rt = runtimes.runtime(shape);
    const r = await rt.talk(
      agent({ model: shape === "pi" ? "flash" : "gpt-6.3-astra" }),
      null,
      "go",
      () => undefined
    );
    f.run(r.ref, "id_2", "running");
    // The first response as it streams (Pi), then its final report, then that report replayed.
    // The stop asks one at a time: each report lands before the next.
    for (const report of [
      { ...first, at: "t1", output: 400 },
      { ...first, at: "t2" },
      { ...first, at: "t2" },
    ]) {
      f.live(r.ref, report);
      await Bun.sleep(1);
    }
    expect(usd.at(-1)).toBeCloseTo(priced(first), 9);
    expect(dispatched(f, "message.dispatch")).toHaveLength(0);
    f.live(r.ref, { ...second, at: "t3" });
    await Bun.sleep(1);
    expect(usd.at(-1)).toBeCloseTo(priced(first) + priced(second), 9);
    expect(dispatched(f, "message.dispatch")).toEqual([
      expect.objectContaining({
        text: "Stop: this turn passed its spending limit.",
      }),
    ]);
    // The settled count is the turn's own: it replaces the live sum.
    f.usage(r.ref, 90_000, undefined, 30_000);
    f.run(r.ref, "id_2", "completed");
    expect((await r.ended).usage).toMatchObject({
      tokensCached: 30_000,
      tokensIn: 60_000,
      tokensOut: 10,
    });
  });
}

test("spending-reports-heard-together: two responses' reports in one frame cross the stop once, its line sent once", async () => {
  const f = fakeT3();
  const asked: number[] = [];
  const rt = t3RuntimeOf({
    ...f.deps,
    spendingStop: (conn) =>
      REAL_T3_RUNTIME_DEPS.spendingStop(conn, (_, usd) => {
        asked.push(usd);
        return Promise.resolve(
          usd > 0.5 ? "Stop: this turn passed its spending limit." : undefined
        );
      }),
    usdOf: REAL_T3_RUNTIME_DEPS.usdOf,
  });
  const r = await rt.talk(
    agent({ model: "gpt-6.3-astra" }),
    null,
    "go",
    () => undefined
  );
  f.run(r.ref, "id_2", "running");
  // No await between: T3 delivered both in one frame.
  f.live(r.ref, { at: "t1", input: 40_000, output: 0 });
  f.live(r.ref, { at: "t2", input: 41_000, output: 0 });
  await Bun.sleep(5);
  expect(asked).toHaveLength(2);
  expect(asked.at(-1)).toBeGreaterThan(0.5);
  expect(dispatched(f, "message.dispatch")).toEqual([
    expect.objectContaining({
      text: "Stop: this turn passed its spending limit.",
    }),
  ]);
});

test("a lost T3 server cuts the turn it ran, and the next talk starts it again", async () => {
  const f = fakeT3();
  let starts = 0;
  const rt = t3RuntimeOf({
    ...f.deps,
    start: (s) => {
      starts += 1;
      return f.deps.start(s);
    },
  });
  const r = await rt.talk(agent(), null, "go", () => undefined);
  f.exited.resolve(1);
  const end: RunEnd = await r.ended;
  expect(end).toMatchObject({
    ok: false,
    why: "the embedded T3 server ended (1)",
  });
  await rt.keep(agent(), r.ref);
  expect(starts).toBe(2);
});

test("a worker's first turn launches its own thread in its folder; its next turn dispatches on that thread; neither is the main session's", async () => {
  const f = fakeT3();
  const rt = t3RuntimeOf(f.deps);
  const worker = agent({
    folder: "/tmp/life-test-worktree",
    id: "agt_worker",
    isMainSession: false,
  });
  const first = await rt.start(worker, "Test brief.");
  expect(first.ref).toBe("id_1");
  expect(f.calls.find((c) => c.kind === "project")?.value).toMatchObject({
    workspaceRoot: "/tmp/life-test-worktree",
  });
  expect(f.calls.find((c) => c.kind === "launch")?.value).toMatchObject({
    initialMessage: { text: "Test brief." },
    runtimeMode: "full-access",
    threadId: "id_1",
  });
  f.run("id_1", "id_2", "running");
  f.item("id_1", {
    id: "i1",
    messageId: "m1",
    text: "On it.",
    type: "assistant_message",
  });
  await first.begun;
  f.run("id_1", "id_2", "completed");
  expect(await first.ended).toMatchObject({ ok: true });
  const next = await rt.send(worker, first.ref, "Test wake.");
  expect(dispatched(f, "message.dispatch")).toEqual([
    expect.objectContaining({
      dispatchMode: { type: "start_immediately" },
      text: "Test wake.",
      threadId: "id_1",
    }),
  ]);
  // A busy worker's thread refuses another prompt; the runtime's steer is the way in.
  await expect(rt.send(worker, first.ref, "again")).rejects.toBeInstanceOf(
    SessionLive
  );
  f.run("id_1", "id_3", "running", 2);
  f.run("id_1", "id_3", "completed", 2);
  expect(await next.ended).toMatchObject({ ok: true });
});

test("a worker's thread takes its turn's title: launched with it, renamed through T3's own rename only when it changes", async () => {
  const f = fakeT3();
  const rt = t3RuntimeOf(f.deps);
  const worker = (title: string) =>
    agent({ id: "agt_worker", isMainSession: false, title });
  const first = await rt.start(worker("Worker · Fix the test sink"), "Brief.");
  expect(f.calls.find((c) => c.kind === "launch")?.value).toMatchObject({
    title: "Life · Worker · Fix the test sink",
  });
  f.run("id_1", "id_2", "completed");
  await first.ended;
  const same = await rt.send(worker("Worker · Fix the test sink"), "id_1", "a");
  f.run("id_1", "id_3", "completed", 2);
  await same.ended;
  expect(dispatched(f, "thread.metadata.update")).toEqual([]);
  const other = await rt.send(
    worker("Worker · Book a test table"),
    "id_1",
    "b"
  );
  f.run("id_1", "id_4", "completed", 3);
  await other.ended;
  expect(dispatched(f, "thread.metadata.update")).toEqual([
    {
      threadId: "id_1",
      title: "Life · Worker · Book a test table",
      type: "thread.metadata.update",
    },
  ]);
});

test("a refused rename never fails the turn, and is tried again on the next", async () => {
  const f = fakeT3({
    refuseDispatch: (c) => c.type === "thread.metadata.update",
  });
  const rt = t3RuntimeOf(f.deps);
  const worker = agent({
    id: "agt_worker",
    isMainSession: false,
    title: "Worker · Fix the test sink",
  });
  for (const [n, message] of [
    [1, "a"],
    [2, "b"],
  ] as const) {
    const run = await rt.send(worker, "thread_old", message);
    f.run("thread_old", `id_${n}`, "completed", n);
    expect(await run.ended).toMatchObject({ ok: true });
    await Bun.sleep(1);
  }
  expect(dispatched(f, "thread.metadata.update")).toHaveLength(2);
  expect(dispatched(f, "message.dispatch")).toHaveLength(2);
});

test("every session gets the agent tool server's bridge, by the names its tools take", () => {
  const bridges = toolBridgesOf(
    "/bridge.js",
    "http://127.0.0.1:9/t3-tools/claim"
  );
  expect(bridges.agent_service).toMatchObject({
    enabled: true,
    transport: {
      args: ["/bridge.js"],
      env: expect.arrayContaining([
        { name: "LIFE_T3_TOOLS_DOOR", value: "mcp" },
        // Sensitive, so T3 blanks it for every client, the owner's own T3 app included.
        {
          name: "LIFE_T3_TOOLS_SECRET",
          sensitive: true,
          value: t3BridgeSecret(),
        },
      ]),
      type: "stdio",
    },
  });
});

test("a read-only turn is refused before anything is dispatched, as a pre-prompt refusal: its work waits, never closed", async () => {
  const f = fakeT3();
  const rt = t3RuntimeOf(f.deps);
  const reader = agent({ isMainSession: false, power: "reads" });
  await expect(
    rt.talk(reader, null, "x", () => undefined)
  ).rejects.toBeInstanceOf(PrePromptCancelled);
  await expect(rt.start(reader, "x")).rejects.toBeInstanceOf(
    PrePromptCancelled
  );
  await expect(rt.send(reader, "id_1", "x")).rejects.toBeInstanceOf(
    PrePromptCancelled
  );
  expect(f.calls).toEqual([]);
});

test("a Claude ask runs on T3's Claude instance at its effort, with its rules given to its thread alone and the turn's credential armed", async () => {
  const f = fakeT3();
  const rt = t3RuntimeOf(f.deps, "claude");
  const r = await rt.talk(
    agent({ effort: "high", model: "sonnet" }),
    null,
    "Who is my landlord?",
    () => undefined
  );
  expect(f.calls.find((c) => c.kind === "launch")?.value).toMatchObject({
    modelSelection: {
      instanceId: "claudeAgent",
      model: "sonnet",
      options: [{ id: "effort", value: "high" }],
    },
    runtimeMode: "full-access",
  });
  expect(f.instructionsSet).toMatchObject([
    { subject: "agt_test", text: "Test rules.", threadId: r.ref },
  ]);
  expect(claimT3Tools(r.ref, "mcp", t3BridgeSecret())?.key).toBe("trn_test_a");
  f.run(r.ref, "id_2", "completed");
  await r.ended;
});

test("Claude and Codex share one embedded T3 server; one's missing program blocks it alone", async () => {
  const f = fakeT3({ blocked: { claude: "Claude Code is not installed" } });
  let starts = 0;
  const set = t3RuntimesOf({
    ...f.deps,
    start: (settings) => {
      starts += 1;
      return f.deps.start(settings);
    },
  });
  expect(await set.runtime("codex").block()).toBeUndefined();
  expect(await set.runtime("claude").block()).toBe(
    "Claude Code is not installed"
  );
  expect(starts).toBe(1);
  // A turn that reaches a blocked runtime anyway is refused before its prompt, nothing launched or armed.
  await expect(
    set.runtime("claude").talk(agent(), null, "go", () => undefined)
  ).rejects.toBeInstanceOf(PrePromptCancelled);
  expect(f.calls.filter((c) => c.kind === "launch")).toEqual([]);
});

test("Pi refuses permanent keys and records the managed route's provider charge", async () => {
  const f = fakeT3();
  const prepare = f.deps.prepare;
  f.deps.prepare = async () => ({
    ...(await prepare()),
    providerInstances: { pi: {} },
  });
  const rt = t3RuntimeOf(f.deps, "pi");
  const permanent = agent({
    agentToolConnection: { key: "permanent", url: "http://127.0.0.1:1" },
  });
  await expect(
    rt.talk(permanent, "existing", "hello", () => undefined)
  ).rejects.toThrow("managed turn");
  expect(f.calls.some((c) => c.kind === "launch")).toBe(false);
  const run = await rt.talk(
    agent({ model: "flash" }),
    null,
    "hello",
    () => undefined
  );
  expect(f.calls.find((c) => c.kind === "launch")?.value).toMatchObject({
    modelSelection: {
      instanceId: "pi",
      model: "life/" + piRouteOf().model,
      options: [{ id: "thinking", value: "medium" }],
    },
  });
  // Pi takes its rules in the turn's grant: nothing goes through T3's host channel.
  expect(f.instructionsSet).toEqual([]);
  const home = join(EMBEDDED_T3_BASE, "pi");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "turn-" + run.ref + ".usd"), "0.0123");
  f.run(run.ref, "id_2", "running");
  // 100 input, 60 of it read from cache: 40 fresh, counted once (no second subtraction at settlement).
  f.usage(run.ref, 100, undefined, 60);
  f.run(run.ref, "id_2", "completed");
  expect((await run.ended).usage).toMatchObject({
    billedUsd: 0.0123,
    tokensCached: 60,
    tokensIn: 40,
    tokensOut: 10,
  });
});

test("Windows prepares no provider or tool bridge, even for an existing thread", async () => {
  const f = fakeT3();
  const prepared = await prepareT3Providers(true);
  expect(prepared.blocked.codex).toBeDefined();
  expect(prepared.providerInstances).toEqual({});
  expect(prepared.mcpServers).toEqual({});
  const set = t3RuntimesOf({ ...f.deps, prepare: async () => prepared });
  for (const name of ["claude", "codex", "pi"] as const) {
    const runtime = set.runtime(name);
    expect(await runtime.block()).toContain("Windows");
    await expect(
      runtime.talk(agent(), "existing", "go", () => undefined)
    ).rejects.toBeInstanceOf(PrePromptCancelled);
  }
  expect(f.calls.filter((c) => c.kind === "launch")).toEqual([]);
});

test("Life's threads and projects show in the owner's T3 app tagged as Life's", () => {
  expect(lifeTitleOf("Book the dentist")).toBe("Life · Book the dentist");
  expect(lifeTitleOf("Life")).toBe("Life");
  expect(lifeTitleOf("Life · Book the dentist")).toBe(
    "Life · Book the dentist"
  );
  expect(lifeTitleOf("Lifestyle notes")).toBe("Life · Lifestyle notes");
  expect(lifeTitleOf("Life's taxes")).toBe("Life · Life's taxes");
  expect(lifeTitleOf("Life-coach call")).toBe("Life · Life-coach call");
});

test("the owner's T3 app is paired at T3's full-access level, never terminal, files or access", async () => {
  const f = fakeT3();
  const c = await t3RuntimesOf(f.deps).ownerPairingCredential();
  expect(c.credential).toBe("c");
  expect(f.calls.filter((call) => call.kind === "pairingCredential")).toEqual([
    {
      kind: "pairingCredential",
      value: {
        label: "Life (owner)",
        scopes: [
          "orchestration:read",
          "orchestration:operate",
          "settings:write",
          "source-control:write",
        ],
      },
    },
  ]);
});

test("instructions-per-thread: two overlapping agents each give their own thread their own instructions, never a shared file, both start orders", async () => {
  for (const order of [
    ["a", "b"],
    ["b", "a"],
  ] as const) {
    const f = fakeT3();
    const set = t3RuntimesOf(f.deps);
    const agents = {
      a: agent({
        agentToolConnection: {
          key: "trn_a",
          url: "http://127.0.0.1:1/mcp/agt_a",
        },
        id: "agt_a",
        inForce: "SENTINEL-A in force",
        isMainSession: false,
        rules: "You are SENTINEL-A.",
      }),
      b: agent({
        agentToolConnection: {
          key: "trn_b",
          url: "http://127.0.0.1:1/mcp/agt_b",
        },
        id: "agt_b",
        inForce: "SENTINEL-B in force",
        isMainSession: false,
        rules: "You are SENTINEL-B.",
      }),
    };
    const runs = await Promise.all(
      order.map((k) => set.runtime("codex").start(agents[k], `brief ${k}`))
    );
    const byThread = new Map(
      f.instructionsSet.map((i) => [i.threadId, i] as const)
    );
    expect(byThread.size).toBe(2);
    for (const [i, k] of order.entries()) {
      const given = byThread.get(runs[i]?.ref ?? "");
      const other = k === "a" ? "B" : "A";
      expect(given?.subject).toBe(`agt_${k}`);
      expect(given?.text).toContain(`SENTINEL-${k.toUpperCase()}`);
      expect(given?.text).not.toContain(`SENTINEL-${other}`);
      // What holds on every request goes with the instructions, never into the message as quoted text.
      expect(given?.text).toContain("in force");
      expect(
        f.calls.find(
          (c) => c.kind === "launch" && c.value.threadId === runs[i]?.ref
        )?.value
      ).toMatchObject({ initialMessage: { text: `brief ${k}` } });
    }
    // Each set lands before its own thread's prompt.
    for (const r of runs) {
      const at = (kind: string) =>
        f.calls.findIndex(
          (c) => c.kind === kind && c.value.threadId === r?.ref
        );
      expect(at("instructions")).toBeLessThan(at("launch"));
      f.run(r?.ref ?? "", "x", "completed");
    }
  }
});

test("instructions-per-thread: each turn's revision is later than the one before, so a later turn's instructions supersede the earlier", async () => {
  const f = fakeT3();
  const rt = t3RuntimeOf(f.deps);
  const first = await rt.talk(agent(), null, "one", () => undefined);
  f.run(first.ref, "id_2", "completed");
  await first.ended;
  const second = await rt.talk(
    agent({ inForce: "Changed priority: the flight first." }),
    first.ref,
    "two",
    () => undefined
  );
  const [r1, r2] = f.instructionsSet;
  expect(r1?.threadId).toBe(first.ref);
  expect(r2?.threadId).toBe(first.ref);
  expect(r2?.revision ?? 0).toBeGreaterThan(r1?.revision ?? 0);
  expect(r2?.text).toContain("Changed priority: the flight first.");
  f.run(second.ref, "id_3", "completed");
  await second.ended;
});

test("instructions-per-thread: a turn whose instructions T3 refuses never starts, and its credential is never armed", async () => {
  const f = fakeT3({ refuseInstructions: true });
  const rt = t3RuntimeOf(f.deps);
  disarmT3Tools("id_1");
  await expect(
    rt.talk(agent(), null, "go", () => undefined)
  ).rejects.toBeInstanceOf(PrePromptCancelled);
  expect(
    f.calls.some((c) => c.kind === "launch" || c.kind === "dispatch")
  ).toBe(false);
  expect(claimT3Tools("id_1", "mcp", t3BridgeSecret())).toBeUndefined();
});

test("instructionsOf puts the rules first, then what holds on every request; nothing blank", () => {
  expect(instructionsOf({ inForce: " Voice. ", rules: " Rules. " })).toBe(
    "Rules.\n\nVoice."
  );
  expect(instructionsOf({ rules: "Rules." })).toBe("Rules.");
  expect(instructionsOf({ inForce: "  ", rules: "Rules." })).toBe("Rules.");
});
