import { describe, expect, it, spyOn } from "bun:test";
import { tmpdir } from "node:os";
import type {
  HookCallback,
  HookInput,
  Options,
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { fakeQueryFactory } from "../../test-support/claude-fake-query";
import { TEST_LAUNCH_WITHIN_MS } from "../../test-support/test-launch";
import type { Agent, Runtime } from "../contract";
import { PrePromptCancelled, SessionLive } from "../contract";
import type { SessionState } from "../host-sessions";
import { agentToolConnectionOf } from "../session-tool-credentials";
import { claudeSdkRuntime } from "./claude-sdk-runtime";

const ref = "existing_claude_main";
const EXPECTED_FOUR_CALLS = 4;

interface McpResult {
  added: string[];
  errors: Record<string, string>;
  removed: string[];
}

type McpHandler = (
  servers: Record<string, unknown>,
  idx: number,
  emit: (m: SDKMessage) => void
) => Promise<McpResult>;

const baseMain = (): Agent => ({
  power: "full",
  agentToolConnection: agentToolConnectionOf("agt_0123456789ab"),
  effort: "low",
  folder: tmpdir(),
  id: "agt_0123456789ab",
  isMainSession: true,
  model: "claude-opus-5-5",
  rules: "Follow the brief.",
  title: "Agent: Ask Life",
});

const claimedOf = (key: string, active: () => string): Agent => ({
  ...baseMain(),
  agentToolConnection: agentToolConnectionOf("agt_0123456789ab", key),
  hasTurnGrant: (): boolean => key === active(),
});

const authHeaderOf = (servers: Record<string, unknown>): string | undefined => {
  const srv = servers.agent_service;
  if (srv === null || typeof srv !== "object" || !("headers" in srv)) {
    return undefined;
  }
  const { headers } = srv;
  if (headers === null || typeof headers !== "object") {
    return undefined;
  }
  const entry = Object.entries(headers).find(
    ([k]) => k.toLowerCase() === "authorization"
  );
  return typeof entry?.[1] === "string" ? entry[1] : undefined;
};

const decisionOf = (out: unknown): string | undefined => {
  if (
    out === null ||
    typeof out !== "object" ||
    !("hookSpecificOutput" in out)
  ) {
    return undefined;
  }
  const inner = out.hookSpecificOutput;
  if (
    inner === null ||
    typeof inner !== "object" ||
    !("permissionDecision" in inner)
  ) {
    return undefined;
  }
  return typeof inner.permissionDecision === "string"
    ? inner.permissionDecision
    : undefined;
};

const runPreHook = (hook: HookCallback, input: HookInput): Promise<unknown> =>
  hook(input, undefined, { signal: new AbortController().signal });

const makeTrackingMcp = (
  intercept?: (
    servers: Record<string, unknown>,
    idx: number,
    emit: (m: SDKMessage) => void
  ) => Promise<McpResult | undefined> | McpResult | undefined
): McpHandler => {
  let attached: string[] = [];
  return async (
    servers: Record<string, unknown>,
    idx: number,
    emit: (m: SDKMessage) => void
  ): Promise<McpResult> => {
    const overridden = await intercept?.(servers, idx, emit);
    if (overridden !== undefined) {
      return overridden;
    }
    const names = Object.keys(servers);
    if (names.length > 0) {
      attached = names;
      return { added: names, errors: {}, removed: [] };
    }
    const removed = attached;
    attached = [];
    return { added: [], errors: {}, removed };
  };
};

const isAskOk = async (
  runtime: Runtime,
  key: string,
  active: () => string,
  text: string,
  signal?: AbortSignal
): Promise<boolean> => {
  const run = await runtime.talk(
    claimedOf(key, active),
    ref,
    text,
    () => undefined,
    signal
  );
  return (await run.ended).ok;
};

const makeRuntime = (
  captured: Options[],
  stats: Parameters<typeof fakeQueryFactory>[1],
  extra: {
    readSendFacts?: () => { ownAddresses: string[] };
    readSessionState?: (id: string) => Promise<SessionState>;
  } = {}
): Runtime =>
  claudeSdkRuntime(true, TEST_LAUNCH_WITHIN_MS, TEST_LAUNCH_WITHIN_MS, {
    query: fakeQueryFactory(captured, stats),
    readBlock: async () => undefined,
    readProgram: () => "claude",
    readSendFacts: extra.readSendFacts,
    readSessionState: extra.readSessionState ?? (async () => "idle"),
  });

const SEND_OWN_INPUT: HookInput = JSON.parse(
  '{"hook_event_name":"PreToolUse","tool_input":{"command":"resend emails send --to owner@example.com --from a@send.example"},"tool_name":"Bash"}'
);

describe("claude warm reuse and presence", () => {
  it("keeps one subprocess across keep -> talk -> keep -> talk and never attaches keyOf(id)", async () => {
    const captured: Options[] = [];
    const mcpCalls: Record<string, unknown>[] = [];
    let active = "trn_first";
    const runtime = makeRuntime(captured, { interrupts: 0, mcpCalls });
    try {
      const presence = baseMain();
      expect(presence.agentToolConnection.key.length).toBeGreaterThan(0);
      expect(presence.hasTurnGrant).toBeUndefined();
      await runtime.keep(presence, ref);
      expect(captured).toHaveLength(1);
      expect(captured[0]?.mcpServers).toStrictEqual({});
      expect(captured[0]?.strictMcpConfig).toBe(true);
      expect(mcpCalls).toHaveLength(0);
      expect(await isAskOk(runtime, "trn_first", () => active, "one")).toBe(
        true
      );
      await runtime.keep(presence, ref);
      await runtime.warmMain?.(ref);
      active = "trn_second";
      expect(await isAskOk(runtime, "trn_second", () => active, "two")).toBe(
        true
      );
      expect(captured).toHaveLength(1);
      expect(mcpCalls).toHaveLength(EXPECTED_FOUR_CALLS);
      expect(authHeaderOf(mcpCalls[0] ?? {})).toBe("Bearer trn_first");
      expect(mcpCalls[0]?.agent_service).toMatchObject({ alwaysLoad: true });
      expect(mcpCalls[0]?.life_connector).toMatchObject({ alwaysLoad: true });
      expect(mcpCalls[1]).toStrictEqual({});
      expect(authHeaderOf(mcpCalls[2] ?? {})).toBe("Bearer trn_second");
      expect(mcpCalls[2]?.agent_service).toMatchObject({ alwaysLoad: true });
      expect(mcpCalls[2]?.life_connector).toMatchObject({ alwaysLoad: true });
      expect(mcpCalls[3]).toStrictEqual({});
    } finally {
      await runtime.stop(ref);
    }
  });
});

describe("claude concurrent keep and revocation", () => {
  it("lets talk await an in-progress keep open and rotate onto it with one subprocess", async () => {
    const captured: Options[] = [];
    const mcpCalls: Record<string, unknown>[] = [];
    const initGate = Promise.withResolvers<void>();
    const initStarted = Promise.withResolvers<void>();
    const active = "trn_race";
    const runtime = makeRuntime(captured, {
      interrupts: 0,
      mcpCalls,
      onInit: async () => {
        initStarted.resolve();
        await initGate.promise;
      },
    });
    try {
      const keeping = runtime.keep(baseMain(), ref);
      await initStarted.promise;
      const talking = isAskOk(runtime, active, () => active, "hello");
      initGate.resolve();
      const [, isOk] = await Promise.all([keeping, talking]);
      expect(isOk).toBe(true);
      expect(captured).toHaveLength(1);
      expect(authHeaderOf(mcpCalls[0] ?? {})).toBe("Bearer trn_race");
      expect(mcpCalls[1]).toStrictEqual({});
    } finally {
      await runtime.stop(ref);
    }
  });

  it("refuses rotation when previous turn grant is still active", async () => {
    const captured: Options[] = [];
    const mcpCalls: Record<string, unknown>[] = [];
    const active = "trn_first";
    const runtime = makeRuntime(captured, { interrupts: 0, mcpCalls });
    try {
      expect(await isAskOk(runtime, "trn_first", () => active, "one")).toBe(
        true
      );
      await expect(
        isAskOk(runtime, "trn_second", () => "trn_second", "two")
      ).rejects.toThrow(PrePromptCancelled);
      expect(mcpCalls).toHaveLength(2);
    } finally {
      await runtime.stop(ref);
    }
  });
});

describe("claude rotation cancellation", () => {
  it("cancels during setMcpServers rotation, closes the connection, and does not prompt twice", async () => {
    const captured: Options[] = [];
    const seen: SDKUserMessage[] = [];
    const attachStarted = Promise.withResolvers<void>();
    const attachGate = Promise.withResolvers<void>();
    let active = "trn_1";
    const runtime = makeRuntime(captured, {
      interrupts: 0,
      onSetMcpServers: makeTrackingMcp(async (_servers, idx) => {
        if (idx === 2) {
          attachStarted.resolve();
          await attachGate.promise;
        }
      }),
      seen,
    });
    try {
      expect(await isAskOk(runtime, "trn_1", () => active, "one")).toBe(true);
      active = "trn_2";
      const controller = new AbortController();
      const pending = isAskOk(
        runtime,
        "trn_2",
        () => active,
        "two",
        controller.signal
      );
      await attachStarted.promise;
      controller.abort();
      attachGate.resolve();
      await expect(pending).rejects.toThrow(PrePromptCancelled);
      active = "trn_3";
      expect(await isAskOk(runtime, "trn_3", () => active, "three")).toBe(true);
      expect(captured).toHaveLength(2);
      expect(seen).toHaveLength(2);
    } finally {
      await runtime.stop(ref);
    }
  });
});

describe("claude desktop takeover and cleanup cancellation", () => {
  it("closes immediately and throws SessionLive without cold retry on Desktop takeover during rotation", async () => {
    const captured: Options[] = [];
    let sessionState: SessionState = "idle";
    let active = "trn_1";
    const stats = {
      closes: 0,
      interrupts: 0,
      onSetMcpServers: makeTrackingMcp((_servers, idx) => {
        if (idx === 2) {
          sessionState = "running";
        }
      }),
    };
    const runtime = makeRuntime(captured, stats, {
      readSessionState: async () => sessionState,
    });
    try {
      expect(await isAskOk(runtime, "trn_1", () => active, "one")).toBe(true);
      active = "trn_2";
      await expect(
        isAskOk(runtime, "trn_2", () => active, "two")
      ).rejects.toThrow(SessionLive);
      expect(captured).toHaveLength(1);
      expect(stats.closes).toBe(1);
    } finally {
      await runtime.stop(ref);
    }
  });

  it("handles cancellation during suspended post-turn cleanup and closes cleanly", async () => {
    const captured: Options[] = [];
    const clearStarted = Promise.withResolvers<void>();
    const clearGate = Promise.withResolvers<void>();
    const active = "trn_1";
    const stats = {
      closes: 0,
      interrupts: 0,
      onSetMcpServers: makeTrackingMcp(async (_servers, idx) => {
        if (idx === 1) {
          clearStarted.resolve();
          await clearGate.promise;
        }
      }),
    };
    const runtime = makeRuntime(captured, stats);
    try {
      const r1 = await runtime.talk(
        claimedOf("trn_1", () => active),
        ref,
        "one",
        () => undefined
      );
      await clearStarted.promise;
      const stopping = runtime.stop(ref);
      clearGate.resolve();
      await stopping;
      expect((await r1.ended).ok).toBe(true);
      expect(stats.closes).toBe(1);
    } finally {
      await runtime.stop(ref);
    }
  });
});

describe("claude strict MCP verification", () => {
  it("closes immediately on partial post-turn cleanup while settling original result once", async () => {
    const captured: Options[] = [];
    let active = "trn_1";
    const stats = {
      closes: 0,
      interrupts: 0,
      onSetMcpServers: makeTrackingMcp((_servers, idx) =>
        idx === 1 ? { added: [], errors: {}, removed: [] } : undefined
      ),
    };
    const runtime = makeRuntime(captured, stats);
    try {
      expect(await isAskOk(runtime, "trn_1", () => active, "one")).toBe(true);
      expect(stats.closes).toBe(1);
      active = "trn_2";
      expect(await isAskOk(runtime, "trn_2", () => active, "two")).toBe(true);
      expect(captured).toHaveLength(2);
    } finally {
      await runtime.stop(ref);
    }
  });

  it("rejects partial attach responses (empty errors but missing server in added)", async () => {
    const captured: Options[] = [];
    let active = "trn_1";
    const stats = {
      closes: 0,
      interrupts: 0,
      onSetMcpServers: makeTrackingMcp((_servers, idx) =>
        idx === 2 ? { added: [], errors: {}, removed: [] } : undefined
      ),
    };
    const runtime = makeRuntime(captured, stats);
    try {
      expect(await isAskOk(runtime, "trn_1", () => active, "one")).toBe(true);
      active = "trn_2";
      expect(await isAskOk(runtime, "trn_2", () => active, "two")).toBe(true);
      expect(captured).toHaveLength(2);
      expect(stats.closes).toBeGreaterThanOrEqual(1);
    } finally {
      await runtime.stop(ref);
    }
  });
});

describe("claude helper disqualification", () => {
  it("disqualifies warm reuse when a delayed helper message arrives during rotation", async () => {
    const captured: Options[] = [];
    let active = "trn_1";
    const stats = {
      closes: 0,
      interrupts: 0,
      onSetMcpServers: makeTrackingMcp(async (_servers, idx, emit) => {
        if (idx === 2) {
          emit(
            JSON.parse('{"parent_tool_use_id":"tu_helper","type":"assistant"}')
          );
          await new Promise<void>((resolve) => {
            queueMicrotask(resolve);
          });
        }
      }),
    };
    const runtime = makeRuntime(captured, stats);
    try {
      expect(await isAskOk(runtime, "trn_1", () => active, "one")).toBe(true);
      active = "trn_2";
      expect(await isAskOk(runtime, "trn_2", () => active, "two")).toBe(true);
      expect(captured).toHaveLength(2);
      expect(stats.closes).toBeGreaterThanOrEqual(1);
    } finally {
      await runtime.stop(ref);
    }
  });

  it("denies stale helper PreToolUse before consulting spending and disqualifies warm reuse", async () => {
    const captured: Options[] = [];
    let active = "trn_1";
    const runtime = makeRuntime(captured, { interrupts: 0 });
    const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({})
    );
    try {
      expect(await isAskOk(runtime, "trn_1", () => active, "one")).toBe(true);
      const turnPre = captured[0]?.hooks?.PreToolUse?.at(-1)?.hooks[0];
      if (!turnPre) {
        throw new Error("missing turnPre");
      }
      const helperInput: HookInput = JSON.parse(
        '{"agent_id":"helper_1","hook_event_name":"PreToolUse","tool_name":"Bash"}'
      );
      expect(decisionOf(await runPreHook(turnPre, helperInput))).toBe("deny");
      expect(fetchSpy).not.toHaveBeenCalled();
      active = "trn_2";
      expect(await isAskOk(runtime, "trn_2", () => active, "two")).toBe(true);
      expect(captured).toHaveLength(2);
    } finally {
      fetchSpy.mockRestore();
      await runtime.stop(ref);
    }
  });
});

describe("claude warm guard refresh and spending rebind", () => {
  it("refreshes send-guard facts and rebinds spending credentials on every rotated turn", async () => {
    const captured: Options[] = [];
    let ownAddresses = ["owner@example.com"];
    let active = "trn_1";
    const runtime = makeRuntime(
      captured,
      { interrupts: 0 },
      { readSendFacts: () => ({ ownAddresses }) }
    );
    const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({})
    );
    try {
      expect(await isAskOk(runtime, "trn_1", () => active, "one")).toBe(true);
      const guardHook = captured[0]?.hooks?.PreToolUse?.[0]?.hooks[0];
      const turnPre = captured[0]?.hooks?.PreToolUse?.at(-1)?.hooks[0];
      if (!(guardHook && turnPre)) {
        throw new Error("missing hooks");
      }
      expect(
        decisionOf(await runPreHook(guardHook, SEND_OWN_INPUT))
      ).toBeUndefined();
      ownAddresses = [];
      active = "trn_2";
      const r2 = await runtime.talk(
        claimedOf("trn_2", () => active),
        ref,
        "[hang]",
        () => undefined
      );
      expect(captured).toHaveLength(1);
      expect(decisionOf(await runPreHook(guardHook, SEND_OWN_INPUT))).toBe(
        "deny"
      );
      const readInput: HookInput = JSON.parse(
        '{"hook_event_name":"PreToolUse","tool_name":"Read"}'
      );
      await runPreHook(turnPre, readInput);
      expect(
        new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get("authorization")
      ).toBe("Bearer trn_2");
      await runtime.cancel(ref);
      await r2.ended;
    } finally {
      fetchSpy.mockRestore();
      await runtime.stop(ref);
    }
  });
});
