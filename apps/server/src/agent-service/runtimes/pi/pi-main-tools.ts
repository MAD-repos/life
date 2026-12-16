import { randomBytes } from "node:crypto";
import { AGENT_SERVICE_ID } from "../../../core/life-names";
import { hostReadsOf } from "../connector-reads";
import type { Agent } from "../contract";
import { READS_SERVER } from "../contract";
import type { SendFacts } from "../send-guard";
import { EXIT_WITHIN_MS } from "../session-runtime";
import type { PiControlAck, PiControlPayload } from "./pi-control-crypto";
import { sealControlPayload, verifyControlAck } from "./pi-control-crypto";

// Per-turn MCP, send-guard, and spending credential lifecycle for managed own-Life Ask Life Pi sessions.

interface PiControlChannel {
  cmd: string;
  key: string;
}

interface PiMainToolsDeps {
  askPrompt: (message: string) => Promise<{
    data?: { disposition?: string };
    error?: string;
    success?: boolean;
  }>;
  closeQuietly: () => Promise<void>;
  control: PiControlChannel;
  hasActiveTurn: () => boolean;
  isOwn: boolean;
  launchWithin: number;
  readFacts: () => SendFacts;
}

interface PiMainTools {
  attachInitial: (a: Agent) => Promise<void>;
  cancelAndWait: () => Promise<void>;
  canStayWarm: () => boolean;
  clearAfterTurn: (isOk: boolean) => Promise<void>;
  onAckLine: (line: unknown) => void;
  rotateGrant: (next: Agent) => Promise<boolean>;
}

interface PiMainToolsState {
  isCancelled: boolean;
  isClean: boolean;
  pendingCleanup: Promise<void> | undefined;
  pendingOp: Promise<void> | undefined;
  previous: Agent | undefined;
  waiters: Map<string, (ack: PiControlAck) => void>;
}

const NONCE_BYTES = 8;

const isGrantLive = (agent: Agent): boolean => agent.hasTurnGrant?.() === true;

const isExactServerSet = (
  got: readonly string[],
  expected: readonly string[]
): boolean => {
  if (got.length !== expected.length) {
    return false;
  }
  const set = new Set(got);
  return expected.every((name) => set.has(name));
};

const isControlApplied = async (
  deps: PiMainToolsDeps,
  waiters: Map<string, (ack: PiControlAck) => void>,
  payload: PiControlPayload,
  expectedServers: readonly string[],
  timeoutMs: number
): Promise<boolean> => {
  const sealed = sealControlPayload(
    deps.control.key,
    deps.control.cmd,
    payload
  );
  const ackPromise = new Promise<PiControlAck | undefined>((resolve) => {
    waiters.set(payload.nonce, resolve);
  });
  const opPromise = (async (): Promise<boolean> => {
    try {
      const rpc = await deps.askPrompt(`/${deps.control.cmd} ${sealed}`);
      if (rpc.success !== true || rpc.data?.disposition !== "handled") {
        return false;
      }
      const ack = await ackPromise;
      return (
        ack?.ok === true &&
        ack.nonce === payload.nonce &&
        isExactServerSet(ack.servers, expectedServers)
      );
    } catch {
      return false;
    }
  })();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  try {
    return await Promise.race([opPromise, timedOut]);
  } finally {
    clearTimeout(timer);
    waiters.delete(payload.nonce);
  }
};

const waitBounded = async (
  promises: readonly Promise<void>[],
  timeoutMs: number
): Promise<void> => {
  if (promises.length === 0) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(promises),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]);
  clearTimeout(timer);
};

const closeSession = async (
  state: PiMainToolsState,
  deps: PiMainToolsDeps
): Promise<void> => {
  state.isClean = false;
  state.waiters.clear();
  await deps.closeQuietly();
};

const recordAttached = (state: PiMainToolsState, agent: Agent): void => {
  state.previous = agent;
};

const markIdleClean = (state: PiMainToolsState): void => {
  state.isClean = true;
};

const buildAttachSpec = (
  agent: Agent,
  deps: PiMainToolsDeps
): { expected: string[]; payload: PiControlPayload } => {
  const reads = hostReadsOf(agent, deps.isOwn);
  const expected =
    reads === undefined ? [AGENT_SERVICE_ID] : [AGENT_SERVICE_ID, READS_SERVER];
  const payload: PiControlPayload = {
    agentToolConnection: agent.agentToolConnection,
    facts: deps.readFacts(),
    nonce: randomBytes(NONCE_BYTES).toString("hex"),
    op: "attach",
    ...(reads === undefined ? {} : { reads }),
  };
  return { expected, payload };
};

const isUsableForGrant = (
  state: PiMainToolsState,
  deps: PiMainToolsDeps,
  agent: Agent
): boolean =>
  !(state.isCancelled || deps.hasActiveTurn()) && isGrantLive(agent);

const attachFor = async (
  state: PiMainToolsState,
  deps: PiMainToolsDeps,
  agent: Agent
): Promise<void> => {
  if (!isUsableForGrant(state, deps, agent)) {
    await closeSession(state, deps);
    throw new Error("Pi turn grant is not live for attach");
  }
  const { expected, payload } = buildAttachSpec(agent, deps);
  state.isClean = false;
  const isAttached = await isControlApplied(
    deps,
    state.waiters,
    payload,
    expected,
    deps.launchWithin
  );
  if (!(isAttached && isUsableForGrant(state, deps, agent))) {
    await closeSession(state, deps);
    throw new Error("Failed to attach Pi MCP servers for turn");
  }
  recordAttached(state, agent);
};

const trackOp = async (
  state: PiMainToolsState,
  work: () => Promise<void>
): Promise<void> => {
  let settle: (() => void) | undefined;
  const tracked = new Promise<void>((resolve) => {
    settle = resolve;
  });
  state.pendingOp = tracked;
  try {
    await work();
  } finally {
    settle?.();
    if (state.pendingOp === tracked) {
      state.pendingOp = undefined;
    }
  }
};

const clearTurn = async (
  state: PiMainToolsState,
  deps: PiMainToolsDeps,
  isOk: boolean
): Promise<void> => {
  state.isClean = false;
  const run = (async (): Promise<void> => {
    if (!isOk || state.isCancelled) {
      await closeSession(state, deps);
      return;
    }
    const nonce = randomBytes(NONCE_BYTES).toString("hex");
    const isCleared = await isControlApplied(
      deps,
      state.waiters,
      { nonce, op: "clear" },
      [],
      EXIT_WITHIN_MS
    );
    if (!isCleared || state.isCancelled) {
      await closeSession(state, deps);
      return;
    }
    markIdleClean(state);
  })();
  state.pendingCleanup = run;
  try {
    await run;
  } finally {
    if (state.pendingCleanup === run) {
      state.pendingCleanup = undefined;
    }
  }
};

const hasRotatedTurnGrant = async (
  state: PiMainToolsState,
  deps: PiMainToolsDeps,
  next: Agent
): Promise<boolean> => {
  if (state.pendingCleanup !== undefined) {
    await state.pendingCleanup;
  }
  if (
    !state.isClean ||
    state.isCancelled ||
    deps.hasActiveTurn() ||
    state.previous?.hasTurnGrant?.() === true ||
    !isGrantLive(next)
  ) {
    await closeSession(state, deps);
    return false;
  }
  try {
    await trackOp(state, () => attachFor(state, deps, next));
    return true;
  } catch {
    return false;
  }
};

/** Creates the per-turn MCP & credential controller for one managed warm Pi Ask session. */
const createPiMainTools = (deps: PiMainToolsDeps): PiMainTools => {
  const state: PiMainToolsState = {
    isCancelled: false,
    isClean: false,
    pendingCleanup: undefined,
    pendingOp: undefined,
    previous: undefined,
    waiters: new Map<string, (ack: PiControlAck) => void>(),
  };
  return {
    attachInitial: async (a: Agent): Promise<void> => {
      if (a.hasTurnGrant === undefined) {
        state.isClean = !state.isCancelled;
        return;
      }
      await trackOp(state, () => attachFor(state, deps, a));
    },
    cancelAndWait: async (): Promise<void> => {
      state.isCancelled = true;
      state.isClean = false;
      const inFlight = [state.pendingOp, state.pendingCleanup].filter(
        (p): p is Promise<void> => p !== undefined
      );
      await waitBounded(inFlight, EXIT_WITHIN_MS);
      await deps.closeQuietly();
    },
    canStayWarm: (): boolean =>
      state.isClean && !state.isCancelled && !deps.hasActiveTurn(),
    clearAfterTurn: (isOk: boolean): Promise<void> =>
      clearTurn(state, deps, isOk),
    onAckLine: (line: unknown): void => {
      const ack = verifyControlAck(deps.control.key, line);
      if (ack === undefined) {
        return;
      }
      const waiter = state.waiters.get(ack.nonce);
      if (waiter !== undefined) {
        state.waiters.delete(ack.nonce);
        waiter(ack);
      }
    },
    rotateGrant: (next: Agent): Promise<boolean> =>
      hasRotatedTurnGrant(state, deps, next),
  };
};

export type { PiControlChannel, PiMainTools };
export { createPiMainTools };
