import { cliEnv } from "../../../core/cli-env";
import { AGENT_SERVICE_ID, RULES_HEADING } from "../../../core/life-names";
import { errorOf, fromModel } from "../../../core/log-line";
import { isOwnLife, WINDOWS } from "../../../core/platform";
import type { CodexResolveResult } from "../../../models/runtime-auth";
import {
  CODEX_AGENT_OFF,
  CODEX_OFF,
  codexLoginEnvOf,
} from "../../../models/runtime-auth";
import { hostReadsOf } from "../connector-reads";
import type { Agent, Run, Runtime, Update, Usage } from "../contract";
import { AGENT_CONTEXT_TOKENS, READS_SERVER, SessionLive } from "../contract";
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
import type { CodexServer } from "./codex-server";
import { codexServerOf } from "./codex-server";
import {
  codexHooksBody,
  codexSessionRow,
  codexWindowsSandboxArgsOf,
  mainCodexHome,
  readCodexHooksTrust,
  resolveCodexRuntimeProgram,
} from "./codex-sessions";
import type { ActiveTurn, TokenBreakdown } from "./codex-turn-watch";
import {
  codexTurnUsageOf,
  isSpent,
  itemUpdateOf,
  spawnedHelpersOf,
  stoppedEndOf,
  totalOf,
  turnUsageOf,
  watchTurnOf,
} from "./codex-turn-watch";

// Codex native runtime over `codex app-server` (JSON-RPC 2.0 over stdio NDJSON): every agent's thread on one shared
// server (`codex-server.ts`), kept warm across its runs (`session-runtime.ts`). Passes Life's send guard + trust via the
// server's startup `-c hooks=...` so `CODEX_GUARD_KEY` matches; per thread, `a.rules` via native
// `developerInstructions`, `mcp_servers` (its own agent tool server key) on both `thread/start` and `thread/resume`, and its agent on
// its tools' environment (`LIFE_AGENT_SERVICE_AGENT`).

const CODEX_ENGINE_KEYS = ["CODEX_API_KEY", "OPENAI_API_KEY"];

/**
 * A second Life's Codex isolation config: runs under `CODEX_HOME` (Life's own Codex home, none of his `~/.codex`),
 * with agent/extra features, project docs, skills and web search disabled.
 */
export const SECOND_LIFE_CODEX = {
  features: Object.fromEntries(
    [...CODEX_OFF, ...CODEX_AGENT_OFF].map((f) => [f, false])
  ),
  project_doc_max_bytes: 0,
  skills: { bundled: { enabled: false }, include_instructions: false },
  web_search: "disabled",
};

/**
 * The main session's Codex on his own Life, kept small like Claude's (`MAIN_SESSION_TOOLS`, `settingSources: []`):
 * no personal instructions, plugins, apps, project docs, skills or MCP servers. Keep the guard, shell and web.
 */
export const MAIN_SESSION_CODEX = {
  features: Object.fromEntries(
    CODEX_OFF.filter((f) => f !== "hooks").map((f) => [f, false])
  ),
  project_doc_max_bytes: 0,
  skills: { bundled: { enabled: false }, include_instructions: false },
};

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
  /** Override Windows platform detection in tests (`WINDOWS` in production). */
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

/** Agent `a`'s thread params on the shared server: its agent tool server, model, folder, rules, and its tools' agent. */
export function codexThreadParamsOf(
  a: Agent,
  isOwn: boolean,
  isWindows = WINDOWS
) {
  const reads = hostReadsOf(a, isOwn);
  const isSlim = isOwn && a.isMainSession;
  const mcpServers: Record<string, unknown> = {
    [AGENT_SERVICE_ID]: {
      http_headers: { Authorization: `Bearer ${a.agentToolConnection.key}` },
      url: a.agentToolConnection.url,
    },
    ...(reads
      ? {
          [READS_SERVER]: {
            http_headers: { Authorization: `Bearer ${reads.key}` },
            url: reads.url,
          },
        }
      : {}),
  };
  // `LIFE_AGENT_SERVICE_AGENT`: the resource sample sums every tool the thread runs under its agent (`agentPidsOf`).
  const agentEnv = { set: { LIFE_AGENT_SERVICE_AGENT: a.id } };
  const config: Record<string, unknown> = {
    ...(isOwn
      ? {
          shell_environment_policy: {
            ignore_default_excludes: true,
            inherit: "all",
            ...agentEnv,
          },
        }
      : {
          ...SECOND_LIFE_CODEX,
          ...(isWindows ? { windows: { sandbox: "unelevated" } } : {}),
          shell_environment_policy: agentEnv,
        }),
    ...(isSlim ? MAIN_SESSION_CODEX : {}),
    mcp_servers: mcpServers,
    // The thread compacts past an agent's window (Codex's own: near its model's, 500k on Sol).
    model_auto_compact_token_limit: AGENT_CONTEXT_TOKENS,
    // A thinking model shows an open reasoning item, so the silent-model timer never cuts it (`SILENT_CODEX_MS`).
    model_reasoning_summary: "auto",
    ...(a.model ? { model: a.model } : {}),
    ...(a.effort ? { model_reasoning_effort: a.effort } : {}),
  };
  const threadParams: Record<string, unknown> = {
    approvalPolicy: isOwn ? "never" : "on-request",
    config,
    cwd: a.folder,
    sandbox: isOwn ? "danger-full-access" : "workspace-write",
    ...(a.model ? { model: a.model } : {}),
    ...(a.rules
      ? { developerInstructions: `${RULES_HEADING}\n\n${a.rules}` }
      : {}),
  };
  return threadParams;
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
    turn.onUpdate?.({ kind: "thinking" });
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
    const u = itemUpdateOf(item, state);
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

/** A cancelled turn's end. */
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
    serverOf: (main: boolean) => Promise<CodexServer>,
    silentWithin?: number,
    isWindows = WINDOWS
  ): Open =>
  async (a, resume, opening, isAsk) => {
    const threadParams = codexThreadParamsOf(a, isOwn, isWindows);
    const server = await serverOf(isOwn && a.isMainSession === true);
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
    const spending = inTurnSpendingStop(a.agentToolConnection);
    const onNotified = watchTurnOf(
      a,
      () => ref,
      () => inForce,
      spending,
      server.request,
      silentWithin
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
      return Promise.resolve();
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
    const setup = (async () => {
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
    })();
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
          () => false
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
      steer,
      stop,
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
  const pool = (isMain: boolean): ReturnType<typeof codexServerOf> =>
    codexServerOf(
      async () =>
        codexServerSpecOf(
          isOwn,
          deps,
          isMain ? await mainCodexHome() : undefined
        ),
      (method, params) => approvalReplyOf(method, params, isOwn),
      keepWarm,
      launchWithin,
      deps.componentRoot
    );
  const workers = pool(false);
  const mainServer = pool(true);
  const row = codexSessionRow(
    isOwn,
    deps.readProgram?.("codex"),
    deps.probeWithin,
    deps.resolveBinary
  );
  const open = openOf(
    isOwn,
    launchWithin,
    pause,
    (isMain) => (isMain ? mainServer() : workers()),
    deps.silentWithin,
    deps.windows ?? WINDOWS
  );
  return { ...sessionRuntime(row, open, keepWarm), paused: pause.block };
};
