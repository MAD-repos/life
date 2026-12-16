import type {
  McpSetServersResult,
  Query,
} from "@anthropic-ai/claude-agent-sdk";
import { hostReadsOf } from "../connector-reads";
import type { Agent } from "../contract";
import { PrePromptCancelled } from "../contract";
import type { SendFacts } from "../send-guard";
import { EXIT_WITHIN_MS } from "../session-runtime";
import { inTurnSpendingStop } from "../spending-in-turn";
import { claudeMcpServersOf } from "./claude-query-options";

// Per-turn MCP and spending credential lifecycle for managed own-Life Ask Life Claude sessions.

const isValidMcpResult = (res: unknown): res is McpSetServersResult =>
  res !== null &&
  typeof res === "object" &&
  "added" in res &&
  "removed" in res &&
  "errors" in res &&
  Array.isArray(res.added) &&
  Array.isArray(res.removed) &&
  typeof res.errors === "object" &&
  res.errors !== null &&
  !Array.isArray(res.errors) &&
  Object.keys(res.errors).length === 0;

const isExactMcpAttach = (
  res: unknown,
  expected: readonly string[]
): boolean => {
  if (!isValidMcpResult(res)) {
    return false;
  }
  if (res.removed.length > 0 || res.added.length !== expected.length) {
    return false;
  }
  const added = new Set(res.added);
  return expected.every((name) => added.has(name));
};

const isExactMcpClear = (
  res: unknown,
  attached: readonly string[]
): boolean => {
  if (!isValidMcpResult(res)) {
    return false;
  }
  if (res.added.length > 0) {
    return false;
  }
  const removed = new Set(res.removed);
  return attached.every((name) => removed.has(name));
};

const setMcpWithin = async (
  q: Query,
  servers: Parameters<Query["setMcpServers"]>[0],
  timeoutMs: number
): Promise<McpSetServersResult | undefined> => {
  try {
    return await Promise.race([
      q.setMcpServers(servers),
      Bun.sleep(timeoutMs).then((): undefined => undefined),
    ]);
  } catch {
    return undefined;
  }
};

const isGrantLive = (agent: Agent): boolean => agent.hasTurnGrant?.() === true;

interface MainToolsDeps {
  closeInBackground: () => void;
  closeQuietly: () => Promise<void>;
  hasActiveTurn: () => boolean;
  isOwn: boolean;
  launchWithin: number;
  refreshSendFacts: () => SendFacts;
  setSpending: (next: ReturnType<typeof inTurnSpendingStop>) => void;
}

interface MainToolsState {
  attachedServers: string[];
  hasHelpers: boolean;
  isCancelled: boolean;
  isClean: boolean;
  pendingCleanup: Promise<void> | undefined;
  previous: Agent | undefined;
}

const isUnusable = (state: MainToolsState, deps: MainToolsDeps): boolean =>
  state.hasHelpers || state.isCancelled || deps.hasActiveTurn();

const setAttached = (
  state: MainToolsState,
  servers: string[],
  owner: Agent
): void => {
  state.attachedServers = servers;
  state.previous = owner;
  state.isClean = false;
};

const clearAttached = (state: MainToolsState): void => {
  state.attachedServers = [];
};

const setClean = (state: MainToolsState, isCleanNext: boolean): void => {
  state.isClean = isCleanNext;
};

const closeAndInvalidate = async (
  state: MainToolsState,
  deps: MainToolsDeps
): Promise<void> => {
  state.isClean = false;
  await deps.closeQuietly();
};

const attachInitialMcp = async (
  state: MainToolsState,
  deps: MainToolsDeps,
  a: Agent,
  q: Query
): Promise<void> => {
  if (a.hasTurnGrant === undefined) {
    state.isClean = true;
    return;
  }
  if (!isGrantLive(a)) {
    await closeAndInvalidate(state, deps);
    throw new PrePromptCancelled("turn credential unavailable");
  }
  const servers = claudeMcpServersOf(a, hostReadsOf(a, deps.isOwn));
  const expected = Object.keys(servers);
  const res = await setMcpWithin(q, servers, deps.launchWithin);
  if (!isGrantLive(a)) {
    await closeAndInvalidate(state, deps);
    throw new PrePromptCancelled("turn credential unavailable");
  }
  if (!isExactMcpAttach(res, expected)) {
    await closeAndInvalidate(state, deps);
    throw new Error("Claude did not attach expected MCP servers");
  }
  setAttached(state, expected, a);
};

const clearTurnMcp = async (
  state: MainToolsState,
  deps: MainToolsDeps,
  isOk: boolean,
  q: Query
): Promise<void> => {
  const run = async (): Promise<void> => {
    let isCleared = state.attachedServers.length === 0;
    if (!isCleared) {
      const toRemove = state.attachedServers;
      const res = await setMcpWithin(q, {}, EXIT_WITHIN_MS);
      isCleared = isExactMcpClear(res, toRemove);
      if (isCleared) {
        clearAttached(state);
      }
    }
    const isCleanNext = isOk && !isUnusable(state, deps) && isCleared;
    setClean(state, isCleanNext);
    if (!isCleanNext) {
      await deps.closeQuietly();
    }
  };
  const cleanup = run();
  state.pendingCleanup = cleanup;
  try {
    await cleanup;
  } finally {
    if (state.pendingCleanup === cleanup) {
      state.pendingCleanup = undefined;
    }
  }
};

const hasRotatedTurnGrant = async (
  state: MainToolsState,
  deps: MainToolsDeps,
  next: Agent,
  q: Query
): Promise<boolean> => {
  if (
    !state.isClean ||
    isUnusable(state, deps) ||
    state.pendingCleanup !== undefined
  ) {
    return false;
  }
  if (state.previous !== undefined && isGrantLive(state.previous)) {
    throw new PrePromptCancelled("previous turn credential still active");
  }
  if (!isGrantLive(next)) {
    throw new PrePromptCancelled("turn credential unavailable");
  }
  deps.refreshSendFacts();
  const servers = claudeMcpServersOf(next, hostReadsOf(next, deps.isOwn));
  const expected = Object.keys(servers);
  const res = await setMcpWithin(q, servers, deps.launchWithin);
  if (!isGrantLive(next)) {
    await closeAndInvalidate(state, deps);
    throw new PrePromptCancelled("turn credential unavailable");
  }
  if (!isExactMcpAttach(res, expected) || isUnusable(state, deps)) {
    await closeAndInvalidate(state, deps);
    return false;
  }
  deps.setSpending(inTurnSpendingStop(next.agentToolConnection));
  setAttached(state, expected, next);
  return true;
};

export interface ClaudeMainTools {
  attachInitial: (a: Agent, q: Query) => Promise<void>;
  canStayWarm: () => boolean;
  clearAfterTurn: (isOk: boolean, q: Query) => Promise<void>;
  markCancelled: () => void;
  markHelper: () => void;
  rotateGrant: (next: Agent, q: Query) => Promise<boolean>;
  waitCleanup: () => Promise<void>;
}

/**
 * Manages dynamic MCP attachment, rotation, bounded post-turn cleanup, helper disqualification,
 * and spending/send-guard rebinding for a single warm own-Life Ask Life Claude connection.
 */
export const createClaudeMainTools = (deps: MainToolsDeps): ClaudeMainTools => {
  const state: MainToolsState = {
    attachedServers: [],
    hasHelpers: false,
    isCancelled: false,
    isClean: false,
    pendingCleanup: undefined,
    previous: undefined,
  };

  return {
    attachInitial: (a: Agent, q: Query): Promise<void> =>
      attachInitialMcp(state, deps, a, q),
    canStayWarm: (): boolean =>
      state.isClean && !state.hasHelpers && !state.isCancelled,
    clearAfterTurn: (isOk: boolean, q: Query): Promise<void> =>
      clearTurnMcp(state, deps, isOk, q),
    markCancelled: (): void => {
      state.isCancelled = true;
      state.isClean = false;
    },
    markHelper: (): void => {
      state.hasHelpers = true;
      state.isClean = false;
      if (!deps.hasActiveTurn() && state.pendingCleanup === undefined) {
        deps.closeInBackground();
      }
    },
    rotateGrant: (next: Agent, q: Query): Promise<boolean> =>
      hasRotatedTurnGrant(state, deps, next, q),
    waitCleanup: async (): Promise<void> => {
      const active = state.pendingCleanup;
      if (active === undefined) {
        return;
      }
      await deps.closeQuietly();
      await Promise.race([active, Bun.sleep(EXIT_WITHIN_MS)]);
    },
  };
};
