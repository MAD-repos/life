import { expect, test } from "bun:test";
import type { Agent } from "../contract";
import type { T3Client } from "./t3-client";
import { T3CallFailed } from "./t3-client";
import type { T3RuntimeDeps } from "./t3-runtime";
import { REAL_T3_RUNTIME_DEPS, t3RuntimeOf } from "./t3-runtime";
import type { T3Projection } from "./t3-wire";

// A thread that may hold words he deleted, deleted through T3's own `thread.delete` (`Runtime.discard`): never with
// the server down (nothing serves it then), once when T3 still holds it live, never again once T3 holds it deleted or
// never held it; and a deleted thread is `gone` to the agent service, never resumed. A scripted T3, made-up threads.

const AGENT: Agent = {
  agentToolConnection: {
    key: "trn_test_a",
    url: "http://127.0.0.1:1/mcp/agt_test",
  },
  effort: "medium",
  folder: "/tmp/life-test-folder",
  id: "agt_test",
  isMainSession: false,
  model: "gpt-test",
  power: "full",
  rules: "Test rules.",
  title: "Worker",
};

const MISSING = (threadId: string) =>
  new T3CallFailed(
    `{"_tag":"Fail","failure":{"_tag":"OrchestratorProjectionError","threadId":"${threadId}","cause":{"_tag":"ProjectionStoreThreadNotFoundError","threadId":"${threadId}"}}}`,
    "refused"
  );

function scriptedT3(projectionOf: (threadId: string) => T3Projection | Error) {
  const dispatched: Record<string, unknown>[] = [];
  const client: T3Client = {
    close: () => undefined,
    createProject: () => Promise.resolve(),
    dispatch: (command) => {
      dispatched.push(command);
      return Promise.resolve({});
    },
    follow: () => () => undefined,
    launch: (input) => Promise.resolve({ threadId: String(input.threadId) }),
    pairingCredential: () =>
      Promise.resolve({ credential: "c", expiresAt: "e" }),
    projection: (threadId) => {
      const p = projectionOf(threadId);
      return p instanceof Error ? Promise.reject(p) : Promise.resolve(p);
    },
    setInstructions: () => Promise.resolve(),
  };
  const deps: T3RuntimeDeps = {
    clientOf: () => client,
    defaultModel: () => "test-model",
    holdTurnSession: () => true,
    newId: () => "id_1",
    noteNativeSessions: () => [],
    prepare: () =>
      Promise.resolve({
        blocked: {},
        mcpServers: {},
        providerInstances: { claudeAgent: {}, codex: {} },
      }),
    spendingStop: REAL_T3_RUNTIME_DEPS.spendingStop,
    start: () =>
      Promise.resolve({
        bootstrapSecret: "s",
        exited: new Promise<number | null>(() => {
          // never exits
        }),
        stop: () => Promise.resolve(),
        url: "http://t3.test",
      }),
    unnotedSessions: () => [],
    usdOf: () => 0,
  };
  return { dispatched, runtime: t3RuntimeOf(deps) };
}

const live: T3Projection = {
  messages: [],
  providerThreads: [],
  providerTurns: [],
  runs: [],
  thread: { deletedAt: null },
  turnItems: [],
};

test("the server down: not now, nothing dispatched and nothing started for it", async () => {
  const t3 = scriptedT3(() => live);
  expect(await t3.runtime.discard?.("thr_a")).toBe(false);
  expect(t3.dispatched).toEqual([]);
});

test("a live thread is deleted through T3's own thread.delete; one T3 holds deleted is gone and never deleted again", async () => {
  const deleted = new Set<string>();
  const t3 = scriptedT3((threadId) => ({
    ...live,
    thread: {
      deletedAt: deleted.has(threadId) ? "2026-11-18T09:00:00.000Z" : null,
    },
  }));
  await t3.runtime.keep(AGENT, "thr_a");
  expect(await t3.runtime.state("thr_a")).toBe("idle");
  expect(await t3.runtime.discard?.("thr_a")).toBe(true);
  expect(t3.dispatched).toEqual([{ threadId: "thr_a", type: "thread.delete" }]);
  deleted.add("thr_a");
  expect(await t3.runtime.state("thr_a")).toBe("gone");
  expect(await t3.runtime.discard?.("thr_a")).toBe(true);
  expect(t3.dispatched).toHaveLength(1);
});

test("a thread T3 never held is done; any other failure throws, to be tried again", async () => {
  const t3 = scriptedT3((threadId) =>
    threadId === "thr_missing"
      ? MISSING(threadId)
      : new T3CallFailed("the connection closed")
  );
  await t3.runtime.keep(AGENT, "thr_missing");
  expect(await t3.runtime.discard?.("thr_missing")).toBe(true);
  await expect(t3.runtime.discard?.("thr_other")).rejects.toThrow(
    "the connection closed"
  );
  expect(t3.dispatched).toEqual([]);
});
