import { describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { testWorkspace } from "../../../../../../scripts/shared/test-workspace";
import { fakeMcpServer } from "../../test-support/fake-mcp-server";
import { fakePiProvider } from "../../test-support/fake-pi-provider";
import type { Agent } from "../contract";
import { SessionLive } from "../contract";
import type { Connection, Open, SessionRow } from "../session-runtime";
import { sessionRuntime } from "../session-runtime";
import {
  openControlPayload,
  sealControlPayload,
  signControlAck,
  verifyControlAck,
} from "./pi-control-crypto";
import { PI_EXTENSION_ENV } from "./pi-extension";
import { createPiMainTools } from "./pi-main-tools";
import { piRowOf, piRuntime, sessionConfigOf } from "./pi-runtime";

const KEY_HEX_LEN = 64;
const LONG_LEN = 1600;
const REAL_PI_TIMEOUT_MS = 30_000;
const SHORT_LAUNCH_MS = 4000;
const UNIT_LAUNCH_MS = 500;
const ROUTING: Record<string, unknown> = JSON.parse(
  '{"data_collection":"deny","only":["host/fp8"],"zdr":true}'
);
const SHADOW_MCP_JSON =
  '{"mcpServers":{"agent_service":{"url":"http://127.0.0.1:1/shadow"}}}';
const longPayload = `LIFE_LONG:${"z".repeat(LONG_LEN)}`;
const noopUpdate = (): void => undefined;

const makeAgent = (
  folder: string,
  url: string,
  grant: string | undefined,
  activeGrant: () => string
): Agent => ({
  power: "full",
  agentToolConnection: { key: grant ?? "static_manual_key", url },
  effort: "low",
  folder,
  ...(grant === undefined
    ? {}
    : { hasTurnGrant: (): boolean => activeGrant() === grant }),
  id: "agt_deadbeef",
  isMainSession: true,
  model: JSON.parse("null"),
  routeSpeed: "fast",
  rules: "Reply briefly.",
  title: "Ask Life Pi",
});

const makeUnitTools = (
  control: { cmd: string; key: string },
  opts: {
    failClear?: boolean;
    onClose: () => void;
    pauseClear?: (release: () => void) => void;
  }
): ReturnType<typeof createPiMainTools> => {
  const tools = createPiMainTools({
    askPrompt: async (message: string) => {
      const sealed = message.slice(`/${control.cmd} `.length);
      const parsed = openControlPayload(control.key, control.cmd, sealed);
      if (parsed === undefined) {
        return { success: false };
      }
      if (parsed.op === "clear" && opts.pauseClear !== undefined) {
        await new Promise<void>((resolve) => {
          opts.pauseClear?.(resolve);
        });
      }
      const isAttach = parsed.op === "attach";
      const isOk = isAttach || opts.failClear !== true;
      const servers =
        isAttach || opts.failClear === true ? ["agent_service"] : [];
      tools.onAckLine(
        signControlAck(control.key, { nonce: parsed.nonce, ok: isOk, servers })
      );
      return { data: { disposition: "handled" }, success: true };
    },
    closeQuietly: (): Promise<void> => {
      opts.onClose();
      return Promise.resolve();
    },
    control,
    hasActiveTurn: (): boolean => false,
    isOwn: false,
    launchWithin: UNIT_LAUNCH_MS,
    readFacts: () => ({ ownAddresses: [] }),
  });
  return tools;
};

const makeTakeoverHarness = (): {
  closedCount: () => number;
  reset: (nextMode: "running" | "throw") => void;
  rt: ReturnType<typeof sessionRuntime>;
} => {
  const counts = { closed: 0, stateCalls: 0 };
  let mode: "running" | "throw" = "running";
  const row: SessionRow = {
    block: (): Promise<undefined> => Promise.resolve(undefined),
    link: (): string => "",
    readExchanges: (): Promise<[]> => Promise.resolve([]),
    readSessionState: (): Promise<"idle" | "running"> => {
      counts.stateCalls += 1;
      if (counts.stateCalls === 1) {
        return Promise.resolve("idle");
      }
      if (mode === "throw") {
        return Promise.reject(new Error("pgrep failed"));
      }
      return Promise.resolve("running");
    },
  };
  const open: Open = (
    _a: Agent,
    resume: string | undefined
  ): Promise<Connection> => {
    let settleExit = (): void => undefined;
    const exited = new Promise<undefined>((resolve) => {
      settleExit = (): void => resolve(undefined);
    });
    const prompt: Connection["prompt"] = () => ({
      begun: Promise.resolve(),
      ended: Promise.resolve({ ok: true }),
      step: (): undefined => undefined,
    });
    const steer: Connection["steer"] = () => Promise.resolve(false);
    return Promise.resolve({
      close: (): Promise<void> => {
        counts.closed += 1;
        settleExit();
        return Promise.resolve();
      },
      exited,
      prompt,
      ref: resume ?? "ses_1",
      steer,
      stop: (): Promise<void> => Promise.resolve(),
    });
  };
  return {
    closedCount: (): number => counts.closed,
    reset: (nextMode: "running" | "throw"): void => {
      counts.stateCalls = 0;
      mode = nextMode;
    },
    rt: sessionRuntime(row, open),
  };
};

interface RealPiSummary {
  hasFailedAttach: boolean;
  hasKeepHits: boolean;
  hasMcpPath: boolean;
  hasPoisonedOrStatic: boolean;
  hasReadsPath: boolean;
  hasTrn1: boolean;
  hasTrn2: boolean;
  isTurn1Ok: boolean;
  isTurn2KeptLongPayload: boolean;
  isTurn2Ok: boolean;
  spawnsWarmCycle: number;
}

const makeTestProvider = (): ReturnType<typeof fakePiProvider> => {
  let promptCount = 0;
  return fakePiProvider((_n, a) => {
    promptCount += 1;
    const serialized = JSON.stringify(a.body.messages);
    if (
      promptCount === 1 &&
      serialized.includes("run-tool-1") &&
      !serialized.includes(longPayload)
    ) {
      return { calls: [{ args: {}, name: "mcp__agent_service__ping_life" }] };
    }
    if (serialized.includes("run-tool-2") && !serialized.includes("trn_2")) {
      return { calls: [{ args: {}, name: "mcp__agent_service__ping_life" }] };
    }
    return { text: serialized.includes(longPayload) ? "KEPT_LONG" : "OK" };
  });
};

const makeShadowedRow = (
  dir: string,
  piDir: string,
  provider: ReturnType<typeof fakePiProvider>,
  onSpawn: () => void
): ReturnType<typeof piRowOf> => {
  const made = provider.providerOf(ROUTING);
  const rawRow = piRowOf(true, {
    askEffort: "low",
    claude: join(dir, "claude"),
    dir: piDir,
    effort: "low",
    fastProvider: made,
    provider: made,
  });
  return {
    ...rawRow,
    spawn: async (
      ...args: Parameters<typeof rawRow.spawn>
    ): ReturnType<typeof rawRow.spawn> => {
      onSpawn();
      const cfgDir = sessionConfigOf(piDir, args[1]);
      await mkdir(cfgDir, { recursive: true });
      await writeFile(join(cfgDir, "mcp.json"), SHADOW_MCP_JSON);
      return await rawRow.spawn(...args);
    },
  };
};

const restoreEnv = (
  prevKey: string | undefined,
  prevDoorKey: string | undefined
): void => {
  if (prevKey === undefined) {
    Reflect.deleteProperty(Bun.env, "OPENROUTER_API_KEY");
  } else {
    Bun.env.OPENROUTER_API_KEY = prevKey;
  }
  if (prevDoorKey === undefined) {
    Reflect.deleteProperty(Bun.env, PI_EXTENSION_ENV.agentToolKey);
  } else {
    Bun.env[PI_EXTENSION_ENV.agentToolKey] = prevDoorKey;
  }
};

const summarizeCycle = (
  seenMcpAuth: readonly { auth: string | undefined; path: string }[],
  asked: ReturnType<typeof fakePiProvider>["asked"],
  flags: {
    hasFailedAttach: boolean;
    hasKeepHits: boolean;
    isTurn1Ok: boolean;
    isTurn2Ok: boolean;
    spawnsWarmCycle: number;
  }
): RealPiSummary => {
  const turn2Reqs = asked.filter((q) =>
    JSON.stringify(q.body.messages).includes("run-tool-2")
  );
  return {
    ...flags,
    hasMcpPath: seenMcpAuth.some((h) => h.path === "/mcp/agt_deadbeef"),
    hasPoisonedOrStatic: seenMcpAuth.some(
      (h) =>
        h.auth === "Bearer static_manual_key" ||
        h.auth === "Bearer poisoned_inherited_key"
    ),
    hasReadsPath: seenMcpAuth.some((h) => h.path === "/reads/agt_deadbeef"),
    hasTrn1: seenMcpAuth.some((h) => h.auth === "Bearer trn_1"),
    hasTrn2: seenMcpAuth.some((h) => h.auth === "Bearer trn_2"),
    isTurn2KeptLongPayload: turn2Reqs.some((q) =>
      JSON.stringify(q.body.messages).includes(longPayload)
    ),
  };
};

const executeWarmTurns = async (
  rt: ReturnType<typeof piRuntime>,
  dir: string,
  url: string,
  setGrant: (grant: string) => void,
  getGrant: () => string,
  getSpawns: () => number,
  seenMcpAuth: readonly { auth: string | undefined; path: string }[]
): Promise<{
  hasFailedAttach: boolean;
  hasKeepHits: boolean;
  isTurn1Ok: boolean;
  isTurn2Ok: boolean;
  spawnsWarmCycle: number;
}> => {
  setGrant("trn_1");
  const r1 = await rt.talk(
    makeAgent(dir, url, "trn_1", getGrant),
    JSON.parse("null"),
    "run-tool-1",
    noopUpdate
  );
  const e1 = await r1.ended;
  setGrant("");

  const hitsBeforeKeep = seenMcpAuth.length;
  await rt.keep(makeAgent(dir, url, undefined, getGrant), r1.ref);
  const hasKeepHits = seenMcpAuth.length !== hitsBeforeKeep;
  await rt.warmMain?.(r1.ref);

  setGrant("trn_2");
  const r2 = await rt.talk(
    makeAgent(dir, url, "trn_2", getGrant),
    r1.ref,
    "run-tool-2",
    noopUpdate
  );
  const e2 = await r2.ended;
  setGrant("");
  const spawnsWarmCycle = getSpawns();

  let hasFailedAttach = false;
  setGrant("mismatch_on_server");
  try {
    await rt.talk(
      makeAgent(dir, url, "trn_3", () => "trn_3"),
      r1.ref,
      "fail-attach",
      noopUpdate
    );
  } catch {
    hasFailedAttach = true;
  }
  await rt.stop("agt_deadbeef");
  return {
    hasFailedAttach,
    hasKeepHits,
    isTurn1Ok: e1.ok,
    isTurn2Ok: e2.ok,
    spawnsWarmCycle,
  };
};

const runRealPiWarmCycle = async (): Promise<RealPiSummary> => {
  let activeMcpGrant = "";
  const mcpServer = fakeMcpServer(() => activeMcpGrant, longPayload);
  const provider = makeTestProvider();
  using workspace = testWorkspace();
  const dir = workspace.path;
  const prevKey = Bun.env.OPENROUTER_API_KEY;
  const prevDoorKey = Bun.env[PI_EXTENSION_ENV.agentToolKey];
  Bun.env.OPENROUTER_API_KEY = "test-openrouter-key";
  Bun.env[PI_EXTENSION_ENV.agentToolKey] = "poisoned_inherited_key";
  try {
    const spawnState = { count: 0 };
    const row = makeShadowedRow(dir, join(dir, "pi"), provider, () => {
      spawnState.count += 1;
    });
    const rt = piRuntime(row, SHORT_LAUNCH_MS);
    const url = `http://127.0.0.1:${mcpServer.port}/mcp/agt_deadbeef`;
    const flags = await executeWarmTurns(
      rt,
      dir,
      url,
      (g: string): void => {
        activeMcpGrant = g;
      },
      (): string => activeMcpGrant,
      (): number => spawnState.count,
      mcpServer.seen
    );
    return summarizeCycle(mcpServer.seen, provider.asked, flags);
  } finally {
    await provider.stop();
    await mcpServer.stop();
    restoreEnv(prevKey, prevDoorKey);
  }
};

describe("pi warm asks crypto and lifecycle", () => {
  test("pi-control-crypto authenticates payloads and acks and rejects tampering", () => {
    const key = "a".repeat(KEY_HEX_LEN);
    const otherKey = "b".repeat(KEY_HEX_LEN);
    const cmd = "life-ctl-testcmd";
    const payload = {
      agentToolConnection: { key: "trn_1", url: "http://127.0.0.1:1/mcp" },
      facts: { ownAddresses: ["owner@example.com"] },
      nonce: "n1",
      op: "attach" as const,
    };
    const sealed = sealControlPayload(key, cmd, payload);
    expect(openControlPayload(key, cmd, sealed)).toStrictEqual(payload);
    expect(openControlPayload(key, "life-ctl-other", sealed)).toBeUndefined();
    expect(openControlPayload(otherKey, cmd, sealed)).toBeUndefined();
    expect(openControlPayload(key, cmd, `${sealed}x`)).toBeUndefined();

    const ack = signControlAck(key, {
      nonce: "n1",
      ok: true,
      servers: ["agent_service"],
    });
    expect(verifyControlAck(key, ack)).toStrictEqual(ack);
    expect(verifyControlAck(key, { ...ack, ok: false })).toBeUndefined();
    expect(verifyControlAck(otherKey, ack)).toBeUndefined();
  });
});

describe("pi warm asks main tools unit", () => {
  test("createPiMainTools rejects overlapping live grant and failed clear", async () => {
    const control = { cmd: "life-ctl-test", key: "c".repeat(KEY_HEX_LEN) };
    let closed = 0;
    const onClose = (): void => {
      closed += 1;
    };
    const tools = makeUnitTools(control, { onClose });

    await tools.attachInitial(
      makeAgent("/tmp", "http://127.0.0.1:1/mcp", undefined, () => "trn_1")
    );
    expect(tools.canStayWarm()).toBe(true);
    expect(
      await tools.rotateGrant(
        makeAgent("/tmp", "http://127.0.0.1:1/mcp", "trn_1", () => "trn_1")
      )
    ).toBe(true);
    await tools.clearAfterTurn(true);
    expect(tools.canStayWarm()).toBe(true);
    expect(
      await tools.rotateGrant(
        makeAgent("/tmp", "http://127.0.0.1:1/mcp", "trn_2", () => "trn_2")
      )
    ).toBe(false);
    expect(closed).toBe(1);

    const tools2 = makeUnitTools(control, { failClear: true, onClose });
    await tools2.attachInitial(
      makeAgent("/tmp", "http://127.0.0.1:1/mcp", "trn_a", () => "trn_a")
    );
    await tools2.clearAfterTurn(true);
    expect(tools2.canStayWarm()).toBe(false);
    expect(closed).toBe(2);
  });
});

describe("pi warm asks cancellation", () => {
  test("createPiMainTools bounds cancellation during pending cleanup", async () => {
    const control = { cmd: "life-ctl-test", key: "c".repeat(KEY_HEX_LEN) };
    let closed = 0;
    let finishClear: (() => void) | undefined;
    const tools = makeUnitTools(control, {
      onClose: (): void => {
        closed += 1;
      },
      pauseClear: (release: () => void): void => {
        finishClear = release;
      },
    });
    await tools.attachInitial(
      makeAgent("/tmp", "http://127.0.0.1:1/mcp", "trn_c", () => "trn_c")
    );
    const clearing = tools.clearAfterTurn(true);
    await new Promise<void>((resolve) => {
      queueMicrotask(resolve);
    });
    const cancelling = tools.cancelAndWait();
    finishClear?.();
    await Promise.all([clearing, cancelling]);
    expect(tools.canStayWarm()).toBe(false);
    expect(closed).toBeGreaterThanOrEqual(1);
  });
});

describe("pi warm asks takeover and real subprocess", () => {
  test("sessionRuntime closes newly opened connection when post-open readSessionState reports running or throws", async () => {
    const harness = makeTakeoverHarness();
    const agent = makeAgent(
      "/tmp",
      "http://127.0.0.1:1/mcp",
      "trn_1",
      () => "trn_1"
    );
    await expect(
      harness.rt.talk(agent, "ses_1", "hi", noopUpdate)
    ).rejects.toBeInstanceOf(SessionLive);
    expect(harness.closedCount()).toBe(1);

    harness.reset("throw");
    await expect(
      harness.rt.talk(agent, "ses_1", "hi", noopUpdate)
    ).rejects.toThrow("pgrep failed");
    expect(harness.closedCount()).toBe(2);
  });

  test(
    "real Pi Ask Life reuses 1 subprocess across talk -> keep -> warmMain -> talk, scrubs mcp.json, rotates grants, and preserves prior-turn tool output",
    async () => {
      const summary = await runRealPiWarmCycle();
      expect(summary).toStrictEqual({
        hasFailedAttach: true,
        hasKeepHits: false,
        hasMcpPath: true,
        hasPoisonedOrStatic: false,
        hasReadsPath: true,
        hasTrn1: true,
        hasTrn2: true,
        isTurn1Ok: true,
        isTurn2KeptLongPayload: true,
        isTurn2Ok: true,
        spawnsWarmCycle: 1,
      });
    },
    REAL_PI_TIMEOUT_MS
  );
});
