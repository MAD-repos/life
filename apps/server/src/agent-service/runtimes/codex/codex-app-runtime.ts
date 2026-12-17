import { cliEnv } from "../../../core/cli-env";
import { errorOf, fromModel } from "../../../core/log-line";
import { isMac, isOwnLife, WINDOWS } from "../../../core/platform";
import type { CodexResolveResult } from "../../../models/runtime-auth";
import { codexLoginEnvOf } from "../../../models/runtime-auth";
import { connectorReadsOf } from "../connector-reads";
import type { Agent, Run, Runtime, Update, Usage } from "../contract";
import { isFullSession, SessionLive } from "../contract";
import { guardEnv, loginEnvLess } from "../host-sessions";
import { invalidCallsOf } from "../invalid-calls";
import { isProviderFailure, providerPause } from "../provider-pause";
import type { Open } from "../session-runtime";
import {
  EXIT_WITHIN_MS,
  KEEP_WARM_MS,
  LAUNCH_WITHIN_MS,
  sessionRuntime,
  turnSlot,
  withinLaunch,
} from "../session-runtime";
import { inTurnSpendingStop } from "../spending-in-turn";
import {
  hasReloadedMainTools,
  mainServerSpec,
  withMainTools,
} from "./codex-main-tools";
import type { CodexServer, ServerKind } from "./codex-server";
import {
  CodexRefusal,
  codexServerOf,
  isOwnServerOf,
  serverKindOf,
} from "./codex-server";
import {
  codexHooksBody,
  codexSessionRow,
  codexWindowsSandboxArgsOf,
  mainCodexHome,
  readCodexHooksTrust,
  readerCodexHome,
  resolveCodexRuntimeProgram,
} from "./codex-sessions";
import { readCodexThreadParams } from "./codex-thread-params";
import type { ActiveTurn, TokenBreakdown } from "./codex-turn-watch";
import {
  codexThinkingOf,
  codexTurnUsageOf,
  isSpent,
  itemUpdateOf,
  spawnedHelpersOf,
  stoppedEndOf,
  totalOf,
  turnUsageOf,
  watchTurnOf,
} from "./codex-turn-watch";

const CODEX_ENGINE_KEYS = ["CODEX_API_KEY", "OPENAI_API_KEY"];
/** Formats Life's hooks (the send guard, the outside-result notice) + `hooks.state` for `codex app-server -c hooks=...` so `CODEX_GUARD_KEY` matches. */
export function codexHooksArgOf(
  trust: Record<string, { trusted_hash?: string }>
) {
  const state = Object.entries(trust)
    .map(
      ([k, v]) =>
        `${JSON.stringify(k)}={trusted_hash=${JSON.stringify(v.trusted_hash)}}`
    )
    .join(",");
  return `hooks={${codexHooksBody()},state={${state}}}`;
}

export interface CodexAppDeps {
  componentRoot?: string;
  /** Override platform detection in synthetic runtime tests. */
  mac?: boolean;
  /** `codex login status`'s bound (5 s), longer in tests on a loaded Mac. */
  probeWithin?: number;
  readCodexHooksTrust?: (
    program: string,
    env?: Record<string, string>
  ) => Promise<Record<string, { trusted_hash?: string }>>;
  readProgram?: (name: string) => string;
  /** Optional Codex binary resolver for tests (production defaults to `resolveManagedCodex`). */
  resolveBinary?: () => Promise<CodexResolveResult>;
  /** `SILENT_CODEX_MS`, shorter in tests. */
  silentWithin?: number;
  windows?: boolean;
}

/** Builds a `codex app-server` argv list for a resolved binary and extra flags. */
export const codexAppServerCommandOf = (
  program: string,
  extraArgs: string[] = []
): string[] => [program, "app-server", ...extraArgs];

/** The shared `codex app-server`'s command and environment: the runtime's, of no one agent. */
export async function codexServerSpecOf(
  isOwn: boolean,
  deps: CodexAppDeps = {},
  mainHome?: string
) {
  const program = await resolveCodexRuntimeProgram(
    deps.readProgram,
    deps.resolveBinary
  );
  const configHome: Record<string, string> =
    mainHome === undefined
      ? {}
      : Object.fromEntries([["CODEX_HOME", mainHome]]);
  const extraArgs = isOwn
    ? [
        "-c",
        codexHooksArgOf(
          await (deps.readCodexHooksTrust ?? readCodexHooksTrust)(program, {
            ...cliEnv(),
            ...configHome,
          })
        ),
      ]
    : codexWindowsSandboxArgsOf(deps.windows);
  const baseEnv = isOwn ? await loginEnvLess(CODEX_ENGINE_KEYS) : {};
  const env: Record<string, string> = {
    ...codexLoginEnvOf(isOwn, baseEnv),
    ...(isOwn ? guardEnv() : {}),
    NO_BROWSER: "1",
    ...configHome,
  };
  return { command: codexAppServerCommandOf(program, extraArgs), env };
}

/** Handles server-initiated approval requests: accepts for `isOwn`, declines everything for `!isOwn`. */
export function approvalReplyOf(
  method: string,
  params: Record<string, unknown> | undefined,
  isOwn: boolean
): { error?: { code: number; message: string }; result?: unknown } {
  switch (method) {
    case "item/commandExecution/requestApproval":
    case "item/fileChange/requestApproval":
      return { result: { decision: isOwn ? "accept" : "decline" } };
    case "execCommandApproval":
    case "applyPatchApproval":
      return { result: { decision: isOwn ? "approved" : "denied" } };
    case "item/permissions/requestApproval":
      return {
        result: {
          permissions: isOwn ? (params?.permissions ?? {}) : {},
          scope: "turn",
        },
      };
    case "mcpServer/elicitation/request":
      return { result: { action: "decline" } };
    default:
      return {
        error: { code: -32_601, message: `Unsupported request: ${method}` },
      };
  }
}

/** A Codex item that spawned or reached helpers (`collabAgentToolCall`): their thread ids and tool kind. */
function handleTokenUsage(params: Record<string, unknown>, turn: ActiveTurn) {
  const tu = params.tokenUsage as
    | { last?: TokenBreakdown; total?: TokenBreakdown }
    | undefined;
  if (!tu) {
    return;
  }

  if (tu.last) {
    // OpenAI/Codex `inputTokens` already includes `cachedInputTokens`.
    const used = tu.last.totalTokens ?? tu.last.inputTokens ?? 0;
    if (used > 0) {
      turn.first ??= used;
      turn.last = used;
    }
  }
  if (tu.total) {
    turn.total = tu.total;
  }
}

/** Codex's `codexErrorInfo` values that are its provider's: limits, an overload, auth, its own fault. */
const CODEX_PROVIDER_ERRORS = new Set([
  "apiKeySpendLimitExceeded",
  "flexUnavailable",
  "internalServerError",
  "organizationSpendLimitExceeded",
  "projectSpendLimitExceeded",
  "rateLimitExceeded",
  "serverOverloaded",
  "unauthorized",
  "usageLimitExceeded",
]);

/** Whether a failed turn's `codexErrorInfo` is its provider's; a connection failure is by its status (`isProviderFailure`), one with none is. */
export function isCodexProviderError(info: unknown) {
  if (typeof info === "string") {
    return CODEX_PROVIDER_ERRORS.has(info);
  }
  const lost = Object.values((info ?? {}) as object)[0] as
    | { httpStatusCode?: number | null }
    | undefined;
  if (!(info && typeof lost === "object" && lost && "httpStatusCode" in lost)) {
    return false;
  }
  return (
    lost.httpStatusCode === null ||
    isProviderFailure(lost.httpStatusCode ?? undefined)
  );
}

function handleTurnCompleted(
  params: Record<string, unknown>,
  turn: ActiveTurn
) {
  const t = params.turn as
    | {
        error?: { codexErrorInfo?: unknown; message?: string } | null;
        status?: string;
      }
    | undefined;
  if (t?.status === "completed") {
    turn.resolve({
      end: { ok: true },
      isProviderError: false,
      logged: {},
    });
  } else if (t?.status === "interrupted" && turn.stopped) {
    turn.resolve(stoppedEndOf(turn.stopped));
  } else if (t?.status === "interrupted") {
    turn.resolve({
      end: { ok: false, why: "cancelled" },
      isProviderError: false,
      logged: { error: "cancelled" },
    });
  } else {
    const why = t?.error?.message ?? t?.status ?? "failed";
    turn.resolve({
      end: { ok: false, why },
      isProviderError: isCodexProviderError(t?.error?.codexErrorInfo),
      logged: { error: why },
    });
  }
}

function handleNotification(
  method: string,
  params: Record<string, unknown> | undefined,
  turn: ActiveTurn
) {
  if (!params) {
    return;
  }
  if (
    method === "item/agentMessage/delta" &&
    typeof params.delta === "string" &&
    params.delta.length > 0
  ) {
    turn.onBegun();
    turn.onUpdate?.({ kind: "words", text: params.delta });
    return;
  }
  if (
    method === "item/reasoning/summaryTextDelta" ||
    method === "item/reasoning/textDelta"
  ) {
    turn.onBegun();
    turn.onUpdate?.(codexThinkingOf(turn, method, params));
    return;
  }
  if (method === "item/started" || method === "item/completed") {
    const item = params.item as Record<string, unknown> | undefined;
    if (!item) {
      return;
    }
    if (method === "item/started") {
      turn.onBegun();
    }
    let state = "completed";
    if (method === "item/started") {
      state = "in_progress";
    } else if (item.status === "failed") {
      state = "failed";
    }
    const u = itemUpdateOf(item, state, turn);
    if (u) {
      turn.onUpdate?.(u);
    }
    return;
  }
  if (method === "thread/tokenUsage/updated") {
    handleTokenUsage(params, turn);
  } else if (method === "turn/completed") {
    handleTurnCompleted(params, turn);
  }
}

/** Life's compaction under way on a thread (`compact`): its turn's end settles it, compacted once its item came. */
type Compacting = PromiseWithResolvers<void> & { isCompacted: boolean };

/** What a notice between turns tells compaction `c`: its item, then its turn's end. */
function heardCompaction(
  c: Compacting,
  method: string,
  params: Record<string, unknown>
) {
  const item = params.item as { type?: string } | undefined;
  if (method === "item/completed" && item?.type === "contextCompaction") {
    c.isCompacted = true;
  } else if (method === "turn/completed") {
    const turn = params.turn as
      | { error?: { message?: string } | null; status?: string }
      | undefined;
    if (c.isCompacted && turn?.status === "completed") {
      c.resolve();
    } else {
      c.reject(new Error(turn?.error?.message ?? "it did not compact"));
    }
  }
}

const CANCELLED = {
  end: { ok: false, why: "cancelled" },
  isProviderError: false,
  logged: { error: "cancelled" },
} as const;

/** One thread of the runtime's shared server (`codex-server.ts`) for agent `a`: started, or resumed on `resume`. */
const openOf =
  (
    isOwn: boolean,
    launchWithin: number,
    pause: ReturnType<typeof providerPause>,
    serverOf: (kind: ServerKind) => Promise<CodexServer>,
    deps: CodexAppDeps,
    canReload: boolean
  ): Open =>
  async (a, resume, opening, isAsk, isCompact) => {
    const isMain = isOwn && a.isMainSession === true;
    const isDedicated =
      isMain &&
      canReload &&
      isAsk === true &&
      !isCompact &&
      a.hasTurnGrant !== undefined;
    // A read-only turn of his own Life runs on the readers' server alone: its own home, every approval declined.
    const server = await serverOf(
      serverKindOf(isMain, isDedicated, isOwn && !isFullSession(a, isOwn))
    );
    const home = server.mainHome;
    const threadParams = await readCodexThreadParams(
      a,
      isOwn,
      deps.windows ?? WINDOWS,
      home !== undefined
    );
    const state: { isSuccessful: boolean; previous: Agent } = {
      isSuccessful: false,
      previous: a,
    };
    const rebind = (next: Agent): void => {
      state.previous = next;
      tools.key = next.agentToolConnection.key;
      state.isSuccessful = false;
    };
    const tools = { ...a.agentToolConnection };
    const turns = turnSlot<ActiveTurn>(a, isAsk, pause);
    const gone = Promise.withResolvers<void>();
    // A fresh thread starts at zero tokens; a resumed thread's baseline is unknown until `thread/resume` or a
    // pre-turn `thread/tokenUsage/updated` reports it.
    let lastThreadTotal: TokenBreakdown | undefined = resume ? undefined : {};
    /** Its helpers' (subagent threads') totals at the last turn's end, by thread id. */
    const helperTotals = new Map<string, TokenBreakdown>();
    /** Subagent thread ids subscribed on this ear (including pre-existing ones whose baseline may be unknown). */
    const subscribedHelpers = new Set<string>();
    let ref = resume ?? "";
    let inForce = "";
    const spending = inTurnSpendingStop(tools);
    const onNotified = watchTurnOf(
      a,
      () => ref,
      () => inForce,
      spending,
      server.request,
      deps.silentWithin
    );
    let compacting: Compacting | undefined;
    const early: [string, Record<string, unknown>][] = [];
    const ear = {
      isBusy: (): boolean => Boolean(turns.current || compacting),
      onExit: () => {
        turns.current?.resolve({
          end: { ok: false, why: "codex app-server exited" },
          isProviderError: false,
          logged: { error: "exited" },
        });
        compacting?.reject(new Error("codex app-server exited"));
        gone.resolve();
      },
      onNotice: (method: string, params: Record<string, unknown>) => {
        const turn = turns.current;
        if (turn) {
          // A batch can contain notices before the promise of turn/start runs.
          if (turn.turnId) {
            heardInTurn(method, params, turn);
          } else {
            bufferNotice(method, params);
          }
          return;
        }
        // Between turns only its own thread speaks: a helper's end or totals never settle a compaction or the thread's total.
        if (compacting && params.threadId === ref) {
          heardCompaction(compacting, method, params);
        }
        if (method === "thread/tokenUsage/updated" && params.threadId === ref) {
          lastThreadTotal = totalOf(params) ?? lastThreadTotal;
        }
      },
    };
    const bufferNotice = (
      method: string,
      params: Record<string, unknown>
    ): void => {
      // Its helper may report usage in the very next frame of this batch.
      subscribeHelpers(params);
      early.push([method, params]);
    };
    /** A notice of its running turn: its own thread's, or a helper's (a subagent's thread), whose tokens alone count toward it. */
    const heardInTurn = (
      method: string,
      params: Record<string, unknown>,
      turn: ActiveTurn
    ): void => {
      const helper = String(params.threadId);
      const total = totalOf(params);
      if (helper === ref) {
        const id =
          params.turnId ??
          (params.turn instanceof Object && "id" in params.turn
            ? params.turn.id
            : undefined);
        if (typeof id === "string" && id !== turn.turnId) {
          return;
        }
        subscribeHelpers(params, turn);
        handleNotification(method, params, turn);
      } else if (subscribedHelpers.has(helper) && total) {
        turn.helpers.set(helper, total);
      }
      onNotified(method, params, turn);
    };
    const recordHelperBaseline = (
      id: string,
      isFresh: boolean,
      turn?: ActiveTurn
    ): void => {
      subscribedHelpers.add(id);
      const known = helperTotals.get(id);
      if (known) {
        if (turn && !turn.helpersBefore?.has(id)) {
          turn.helpersBefore?.set(id, known);
        }
      } else if (isFresh) {
        helperTotals.set(id, {});
        turn?.helpersBefore?.set(id, {});
      }
      server.subscribe(id, ear);
    };
    /** A helper this thread spawned (a Codex subagent, `collabAgentToolCall`) is heard by the same ear, so its tokens count. */
    const subscribeHelpers = (
      params: Record<string, unknown>,
      turn?: ActiveTurn
    ): void => {
      const spawned = spawnedHelpersOf(params.item);
      if (params.threadId !== ref || !spawned) {
        return;
      }
      for (const id of spawned.receiverThreadIds) {
        if (id !== ref) {
          recordHelperBaseline(id, spawned.isFresh, turn);
        }
      }
    };
    /** Set by `close`: a thread `thread/start` gives after it is let go at once. */
    let isClosed = false;
    /** Lets the thread go: unsubscribed, the server kept for the others. */
    const close = () => {
      isClosed = true;
      // A compaction stopped (his ask, its deadline) hears no more of its thread: it ends here.
      compacting?.reject(new Error("cancelled"));
      const ids = [...new Set([...helperTotals.keys(), ...subscribedHelpers])];
      if (ref) {
        ids.push(ref);
      }
      for (const id of ids) {
        server.release(id);
      }
      gone.resolve();
      return home === undefined ? Promise.resolve() : server.close();
    };
    const resumeExistingThread = async (threadId: string): Promise<void> => {
      server.subscribe(threadId, ear);
      try {
        const resumed = await server.request("thread/resume", {
          ...threadParams,
          threadId,
        });
        const threadObj =
          resumed.thread instanceof Object
            ? (resumed.thread as Record<string, unknown>)
            : {};
        lastThreadTotal =
          totalOf(resumed) ?? totalOf(threadObj) ?? lastThreadTotal;
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.includes("already has an active writer")
        ) {
          throw new SessionLive(error.message, { cause: error });
        }
        throw error;
      }
    };
    const startThread = async (): Promise<void> => {
      if (resume) {
        await resumeExistingThread(resume);
        return;
      }
      const res = await server.request("thread/start", threadParams);
      const thread = res.thread as { id?: string } | undefined;
      if (!thread?.id) {
        throw new Error("codex app-server thread/start returned no thread id");
      }
      ref = thread.id;
      server.subscribe(ref, ear);
      if (isClosed) {
        server.release(ref);
      }
    };
    const setup =
      home === undefined
        ? startThread()
        : withMainTools(home, tools, connectorReadsOf(a).url, startThread);
    setup.catch(() => undefined);
    await withinLaunch(setup, "codex app-server", launchWithin, close);
    if (opening.isKilled) {
      await close();
      throw new Error("stopped while it opened");
    }

    // Every end (completed, failed, cancelled, stopped, the server gone) carries what the turn spent; the next turn
    // counts from this one's total, so each token is counted once.
    const trackUsage = (
      turn: ActiveTurn,
      ended: Run["ended"],
      named: PromiseWithResolvers<string | undefined>
    ): Run["ended"] =>
      ended.then((end) => {
        state.isSuccessful = end.ok && !turn.isCancelled;
        early.length = 0;
        named.resolve(undefined);
        clearTimeout(turn.silence);
        clearTimeout(turn.stopFallback);
        const usage = turnUsageOf(turn);
        if (turn.total) {
          lastThreadTotal = turn.total;
        }
        for (const [id, total] of turn.helpers) {
          helperTotals.set(id, total);
        }
        server.refresh?.();
        return { ...end, usage };
      });

    const prompt = (message: string, onUpdate?: (u: Update) => void): Run => {
      spending.begin();
      const { begun, ended, turn } = turns.begin(onUpdate, {
        calls: 0,
        first: null,
        helpers: new Map(),
        helpersBefore: new Map(helperTotals),
        invalidCalls: invalidCallsOf(),
        last: null,
        openItems: new Set(),
        prevTotal: lastThreadTotal,
      });
      const named = Promise.withResolvers<string | undefined>();
      turn.named = named.promise;
      server
        .request("turn/start", {
          input: [{ text: message, text_elements: [], type: "text" }],
          threadId: ref,
          ...(a.model ? { model: a.model } : {}),
          ...(a.effort ? { effort: a.effort } : {}),
        })
        .then((res): Promise<Record<string, unknown>> | undefined => {
          const t = res.turn as { id?: string } | undefined;
          named.resolve(t?.id);
          if (!t?.id) {
            throw new Error("codex app-server turn/start returned no turn id");
          }
          turn.turnId = t.id;
          if (turns.current === turn) {
            onNotified("turn/started", { threadId: ref }, turn);
            for (const [method, params] of early.splice(0)) {
              ear.onNotice(method, params);
            }
          }
          return turn.isCancelled
            ? server.request("turn/interrupt", {
                threadId: ref,
                turnId: t.id,
              })
            : undefined;
        })
        .catch(async (error) => {
          named.resolve(undefined);
          if (turns.current === turn) {
            await close();
          }
          turn.resolve({
            end: { ok: false, why: (error as Error).message || String(error) },
            isProviderError: false,
            logged: errorOf(fromModel(error)),
          });
        });
      return { begun, ended: trackUsage(turn, ended, named) };
    };

    /** Interrupts the running turn and waits for its end + interrupt reply so late helper notices land between turns. */
    const stop = async () => {
      const turn = turns.current;
      if (!turn) {
        return;
      }
      turns.cancel();
      const req = turn.turnId
        ? server
            .request("turn/interrupt", { threadId: ref, turnId: turn.turnId })
            .catch(() => undefined)
        : undefined;
      const done = Promise.all([turns.ended, req]);
      await Promise.race([done, Bun.sleep(EXIT_WITHIN_MS)]);
      if (turns.current === turn) {
        turn.resolve(CANCELLED);
        await close();
      }
    };

    /** His words into the running turn (`turn/steer`): right after launch, once `turn/start` names it, never refused for that. */
    const steer = async (text: string) => {
      const turn = turns.current;
      const turnId = turn && (turn.turnId ?? (await turn.named));
      if (!turnId || turns.current !== turn || turn.isCancelled) {
        return false;
      }
      return await server
        .request("turn/steer", {
          expectedTurnId: turnId,
          input: [{ text, text_elements: [], type: "text" }],
          threadId: ref,
        })
        .then(
          () => true,
          (error: unknown) => {
            if (error instanceof CodexRefusal) {
              return false;
            }
            throw error;
          }
        );
    };

    /**
     * Codex's own compaction of the thread (`thread/compact/start`), between turns: what it spent, the thread's total
     * moved past the one known at its start (`codexTurnUsageOf`); undefined when it spent nothing, or no total was known
     * before (the first one would be the thread's whole life, counted twice).
     */
    const compact = async (): Promise<Usage | undefined> => {
      const before = lastThreadTotal;
      const c = { ...Promise.withResolvers<void>(), isCompacted: false };
      // Settled by a notice, the server's exit or `close`, whichever comes first; awaited below.
      c.promise.catch(() => undefined);
      compacting = c;
      try {
        await server.request("thread/compact/start", { threadId: ref });
        await c.promise;
      } finally {
        compacting = undefined;
        server.refresh?.();
      }
      const usage =
        before && lastThreadTotal
          ? codexTurnUsageOf(lastThreadTotal, before)
          : undefined;
      // A replayed or no-op total spends nothing: none, never a turn of zero tokens.
      return usage && isSpent(usage) ? usage : undefined;
    };

    return {
      close,
      compact,
      exited: gone.promise,
      inForce: (text: string) => {
        inForce = text;
      },
      prompt,
      ref,
      ...(home === undefined
        ? {}
        : {
            canStayWarm: (): boolean => server.canReload?.(ref) === true,
            rotateGrant: async (next: Agent): Promise<boolean> => {
              if (
                state.isSuccessful !== true ||
                subscribedHelpers.size > 0 ||
                helperTotals.size > 0 ||
                !(await hasReloadedMainTools(
                  server,
                  home,
                  ref,
                  state.previous,
                  next
                ))
              ) {
                return false;
              }
              rebind(next);
              return true;
            },
          }),
      steer,
      stop,
    };
  };

/** A server kind with its own pool (Ask Life's dedicated one has its own spec). */
type PoolKind = Exclude<ServerKind, "asks">;

const poolsOf = (
  isOwn: boolean,
  deps: CodexAppDeps,
  keepWarm: number,
  launchWithin: number
): {
  asks: ReturnType<typeof codexServerOf>;
  serverOf: (kind: ServerKind) => Promise<CodexServer>;
} => {
  const homes: Record<PoolKind, () => Promise<string> | undefined> = {
    main: () => mainCodexHome(),
    reader: () => readerCodexHome(),
    worker: () => undefined,
  };
  const pool = (kind: PoolKind): ReturnType<typeof codexServerOf> => {
    const isAccepting = isOwnServerOf(kind, isOwn);
    return codexServerOf(
      async () => codexServerSpecOf(isAccepting, deps, await homes[kind]()),
      (method, params) => approvalReplyOf(method, params, isAccepting),
      keepWarm,
      launchWithin,
      deps.componentRoot
    );
  };
  const asks = codexServerOf(
    () => mainServerSpec((home) => codexServerSpecOf(isOwn, deps, home)),
    (method, params) => approvalReplyOf(method, params, isOwn),
    keepWarm,
    launchWithin,
    deps.componentRoot
  );
  // Read-only turns: none of his hooks, environment or config (`readerCodexHome`), and every approval declined.
  const pools: Record<PoolKind, ReturnType<typeof codexServerOf>> = {
    main: pool("main"),
    reader: pool("reader"),
    worker: pool("worker"),
  };
  return {
    asks,
    serverOf: (kind: ServerKind): Promise<CodexServer> =>
      kind === "asks" ? asks(true) : pools[kind](),
  };
};

/** Codex as a native runtime: each agent's thread on one shared `codex app-server` (`codex-server.ts`). */
export const codexAppRuntime = (
  isOwn = isOwnLife(),
  launchWithin = LAUNCH_WITHIN_MS,
  keepWarm = KEEP_WARM_MS,
  deps: CodexAppDeps = {}
): Runtime => {
  const pause = providerPause("codex");
  const { asks, serverOf } = poolsOf(isOwn, deps, keepWarm, launchWithin);
  const row = codexSessionRow(
    isOwn,
    deps.readProgram?.("codex"),
    deps.probeWithin,
    deps.resolveBinary
  );
  const dedicated = isOwn && (deps.mac ?? isMac) && !(deps.windows ?? WINDOWS);
  const open = openOf(isOwn, launchWithin, pause, serverOf, deps, dedicated);
  const prewarm = dedicated
    ? asks
    : (): Promise<CodexServer> => serverOf(isOwn ? "main" : "worker");
  return {
    ...sessionRuntime(row, open, keepWarm, prewarm),
    async keep(a): Promise<void> {
      await (a.isMainSession ? prewarm() : serverOf("worker"));
    },
    paused: pause.block,
  };
};
