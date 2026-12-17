import { MIN } from "../../../core/clock";
import type { Agent, Update, Usage } from "../contract";
import { IN_FORCE_EVERY } from "../contract";
import type { invalidCallsOf } from "../invalid-calls";
import { markTurnStopped, runningUsdOf } from "../plan-spending";
import type { ActiveTurnBase } from "../session-runtime";
import { EXIT_WITHIN_MS } from "../session-runtime";
import type { inTurnSpendingStop } from "../spending-in-turn";

// A Codex turn as its runtime (`codex-app-runtime.ts`) hears it: its items, its usage, and the watch on it (the spending
// stop, his context again, the invalid-call stop, the silent-model timeout), each of which the turn hears as notices.

/**
 * How long a turn with no item open may hear nothing before its model counts as silent (Codex's own idle timeout, 5 min,
 * can't be changed on its built-in provider). Longer than `SILENT_MODEL_MS`, a header's wait: between items Codex also
 * says nothing while the model thinks with no summary yet (live, 4 Dec 2026).
 */
export const SILENT_CODEX_MS = 2 * MIN;

export interface TokenBreakdown {
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  reasoningOutputTokens?: number;
  totalTokens?: number;
}

export interface ActiveTurn extends ActiveTurnBase {
  /** The tools its own thread started so far (`IN_FORCE_EVERY`). */
  calls: number;
  /** Its context size at its first model call (`last`: at its latest). */
  first: number | null;
  /** Its helpers' (subagent threads') latest totals, by thread id: their tokens count toward its spending stop. */
  helpers: Map<string, TokenBreakdown>;
  /** Those helpers' totals at its start (a helper may outlive a turn): each token is counted once. */
  helpersBefore?: Map<string, TokenBreakdown>;
  /** Its invalid-call stop (`invalid-calls.ts`), on its own thread's MCP calls. */
  invalidCalls: ReturnType<typeof invalidCallsOf>;
  /** The spending stop's line was steered into it. */
  isStopSteered?: boolean;
  last: number | null;
  /** Its id once `turn/start` answers (undefined when it fails): what a steer right after launch waits on. */
  named?: Promise<string | undefined>;
  /** Its items begun and not yet ended: the silent-model timer runs only while none is. */
  openItems: Set<string>;
  prevTotal?: TokenBreakdown;
  /** The silent-model timer (`SILENT_CODEX_MS`). */
  silence?: Timer;
  /** The fallback end of a stop Codex never confirms; cleared when the turn ends. */
  stopFallback?: Timer;
  /** Why the runtime stopped it (a tool called wrong, a silent model): its interrupted end carries this. */
  stopped?: { isProviderError: boolean; why: string };
  /** Only the bounded start of one public summary section, discarded once its heading closes. */
  summary?: { item: string; part: number; prefix?: string };
  total?: TokenBreakdown;
  turnId?: string;
}

const commandTitleOf = (actions: unknown): "read" | "ls" | "grep" | "shell" => {
  if (Array.isArray(actions) && actions.length === 1) {
    switch (actions[0]?.type) {
      case "read":
        return "read";
      case "listFiles":
        return "ls";
      case "search":
        return "grep";
      default:
        break;
    }
  }
  return "shell";
};

// Only retain the bounded opening of a public summary. A chunk boundary is not
// a sentence boundary (e.g. the dot in a hostname).
const SUMMARY_PREFIX_LIMIT = 170;
const TITLE = /^[\p{L}\p{M}\p{N} ,’'()&:-]{2,80}$/u;
type SummaryTurn = Pick<ActiveTurn, "summary">;

const BOLD = /^\*\*(?<title>[^*\r\n]+)\*\*/u;
const LINE_END = /[.!?](?=\s)|[。！？\r\n]/u;
const HEADING_MARK = /^#{1,6} +/u;
const FINAL_POINT = /[.!?]$/u;
const UNSPACED_COLON = /:(?! )/u;

const summaryUpdateOf = (
  turn: SummaryTurn,
  item: string,
  part: number,
  delta: string,
  isComplete: boolean
): Update => {
  const prior = turn.summary;
  const isSame = prior?.item === item && prior.part === part;
  if (isSame && prior.prefix === undefined) {
    return { kind: "thinking" };
  }
  // The completed item contains the whole public section, not another delta.
  const prefix = isSame && !isComplete ? (prior.prefix ?? "") : "";
  const text = prefix + delta.slice(0, SUMMARY_PREFIX_LIMIT - prefix.length);
  const start = text.trimStart();
  const bold = BOLD.exec(start)?.groups?.title;
  const end = start.search(LINE_END);
  turn.summary = { item, part };
  if (bold === undefined && end < 0) {
    if (text.length >= SUMMARY_PREFIX_LIMIT) {
      return { kind: "thinking" };
    }
    if (!isComplete) {
      turn.summary.prefix = text;
      return { kind: "thinking" };
    }
  }
  const first = end < 0 ? start : start.slice(0, end);
  const heading = (bold ?? first.replace(HEADING_MARK, ""))
    .trim()
    .replace(FINAL_POINT, "");
  return TITLE.test(heading) && !UNSPACED_COLON.test(heading)
    ? { heading, kind: "thinking" }
    : { kind: "thinking" };
};

const completedSummaryOf = (
  turn: SummaryTurn,
  id: string,
  summary: unknown
): Update | undefined => {
  if (!(id && Array.isArray(summary))) {
    return undefined;
  }
  const last: unknown = summary.at(-1);
  return typeof last === "string"
    ? summaryUpdateOf(turn, id, summary.length - 1, last, true)
    : undefined;
};

export const codexThinkingOf = (
  turn: SummaryTurn,
  method: string,
  params: Record<string, unknown>
): Update => {
  const { itemId, summaryIndex, delta } = params;
  if (
    method !== "item/reasoning/summaryTextDelta" ||
    typeof itemId !== "string" ||
    typeof summaryIndex !== "number" ||
    typeof delta !== "string"
  ) {
    return { kind: "thinking" };
  }
  return summaryUpdateOf(turn, itemId, summaryIndex, delta, false);
};

export function itemUpdateOf(
  item: Record<string, unknown>,
  state: string,
  turn?: SummaryTurn
): Update | undefined {
  const id = typeof item.id === "string" ? item.id : "";
  switch (item.type) {
    case "reasoning":
      return state === "completed" && turn
        ? completedSummaryOf(turn, id, item.summary)
        : undefined;
    case "commandExecution":
      return {
        id,
        kind: "working",
        state,
        // Do not let shell text masquerade as an MCP name or escape as a title.
        title: commandTitleOf(item.commandActions),
      };
    case "mcpToolCall":
      return {
        args: item.arguments,
        id,
        kind: "working",
        state,
        // `__` separator matches `stepOf`'s `title.split("__").at(-1)` in `main-session-lines.ts`.
        title: `mcp__${String(item.server ?? "mcp")}__${String(item.tool ?? "")}`,
      };
    case "fileChange":
      return { id, kind: "working", state, title: "fileChange" };
    case "webSearch":
      return { id, kind: "working", state, title: "webSearch" };
    case "dynamicToolCall":
      return {
        args: item.arguments,
        id,
        kind: "working",
        state,
        title: String(item.tool ?? "tool"),
      };
    default:
      return undefined;
  }
}

/**
 * Per-turn `Usage` from Codex's cumulative thread totals (`inputTokens` includes cached; `outputTokens` includes
 * reasoning). Returns `undefined` when the prior baseline is unknown (for example on a resumed thread with no prior
 * total) or when any monotonic counter resets below the prior total — never fabricates a delta.
 */
export function codexTurnUsageOf(
  total: TokenBreakdown,
  prev: TokenBreakdown | undefined,
  first: number | null = null,
  last: number | null = null
): Usage | undefined {
  if (prev === undefined) {
    return undefined;
  }
  const delta = (now?: number, before?: number): number | undefined => {
    const d = (now ?? 0) - (before ?? 0);
    return d < 0 ? undefined : d;
  };
  const input = delta(total.inputTokens, prev.inputTokens);
  const cached = delta(total.cachedInputTokens, prev.cachedInputTokens);
  const cacheWrite = delta(
    total.cacheWriteInputTokens,
    prev.cacheWriteInputTokens
  );
  const output = delta(total.outputTokens, prev.outputTokens);
  if (
    input === undefined ||
    cached === undefined ||
    cacheWrite === undefined ||
    output === undefined
  ) {
    return undefined;
  }
  return {
    contextFirst: first,
    contextLast: last,
    tokensCached: cached,
    // `spendOfTurn` adds `tokensIn + tokensCached`, so `tokensIn` excludes cached reads.
    tokensIn: Math.max(0, input - cached) + cacheWrite,
    // Codex `outputTokens` already includes `reasoningOutputTokens`.
    tokensOut: output,
  };
}

/** A `thread/tokenUsage/updated` notice's thread totals. */
export const totalOf = (
  params: Record<string, unknown>
): TokenBreakdown | undefined =>
  (params.tokenUsage as { total?: TokenBreakdown } | undefined)?.total;

/** Whether usage `u` spent anything: a replayed or no-op total spends nothing. */
export const isSpent = (u: Usage): boolean =>
  u.tokensIn + u.tokensCached + u.tokensOut > 0;

/** Known per-thread usages in `turn` (for live spending-stop checks). */
const usagesOf = (turn: ActiveTurn): Usage[] => {
  const out: Usage[] = [];
  if (turn.total) {
    const own = codexTurnUsageOf(
      turn.total,
      turn.prevTotal,
      turn.first,
      turn.last
    );
    if (own) {
      out.push(own);
    }
  }
  for (const [id, total] of turn.helpers) {
    const helper = codexTurnUsageOf(total, turn.helpersBefore?.get(id));
    if (helper) {
      out.push(helper);
    }
  }
  return out;
};

/**
 * What turn `turn` spent so far, its helpers' tokens included; `undefined` before Codex reports a known delta, or when
 * the thread's (or any active helper's) baseline is unknown or reset.
 */
export const turnUsageOf = (turn: ActiveTurn): Usage | undefined => {
  const usages: Usage[] = [];
  if (turn.total) {
    const own = codexTurnUsageOf(
      turn.total,
      turn.prevTotal,
      turn.first,
      turn.last
    );
    if (!own) {
      return undefined;
    }
    usages.push(own);
  }
  for (const [id, total] of turn.helpers) {
    const helper = codexTurnUsageOf(total, turn.helpersBefore?.get(id));
    if (!helper) {
      return undefined;
    }
    usages.push(helper);
  }
  const sum = (k: "tokensCached" | "tokensIn" | "tokensOut"): number =>
    usages.reduce((n: number, u: Usage): number => n + u[k], 0);
  return usages.length === 0
    ? undefined
    : {
        contextFirst: turn.first,
        contextLast: turn.last,
        tokensCached: sum("tokensCached"),
        tokensIn: sum("tokensIn"),
        tokensOut: sum("tokensOut"),
      };
};

/** The end of a turn the runtime stopped itself. */
export const stoppedEndOf = ({
  isProviderError,
  why,
}: ActiveTurn["stopped"] & {}) => ({
  end: { ok: false, why },
  isProviderError,
  logged: { error: why },
});

/** An ended item heard by the turn's invalid-call stop (`invalid-calls.ts`): only an MCP call counts. Why it stops, if it does. */
function invalidCallHeard(
  item: Record<string, unknown> | undefined,
  turn: ActiveTurn
) {
  if (item?.type !== "mcpToolCall") {
    return;
  }
  const text =
    (item.error as { message?: string } | null)?.message ??
    (item.result as { content?: { text?: string }[] } | null)?.content?.[0]
      ?.text ??
    "";
  return turn.invalidCalls(
    `mcp__${String(item.server)}__${String(item.tool)}`,
    item.status === "failed",
    text
  );
}

/**
 * A Codex turn's spending stop and his context (its hooks are commands, so the turn is told by `turn/steer`): its
 * running tokens priced at each usage update, the stop's line steered in once, the `REFUSALS_AT_STOP`th tool past it
 * (the agent tool server's never) interrupts; every `IN_FORCE_EVERY` tools of its own thread (a helper's skipped), `inForce` again.
 * It interrupts too once one MCP tool keeps being called wrong (`invalid-calls.ts`), or once the turn hears nothing for
 * `silentWithin` with no item open (a silent model: its provider's failure, so the provider pause sees it).
 */
export function watchTurnOf(
  a: Agent,
  thread: () => string,
  inForce: () => string,
  spending: ReturnType<typeof inTurnSpendingStop>,
  request: (
    method: string,
    params: Record<string, unknown>
  ) => Promise<unknown>,
  silentWithin = SILENT_CODEX_MS
) {
  const stopTurn = (
    turn: ActiveTurn,
    why: string,
    isProviderError: boolean
  ) => {
    if (turn.stopped) {
      return;
    }
    turn.stopped = { isProviderError, why };
    if (turn.turnId) {
      request("turn/interrupt", {
        threadId: thread(),
        turnId: turn.turnId,
      }).catch(() => undefined);
    }
    // Its interrupted end carries the reason; one Codex never confirms ends here, as `stop` does.
    turn.stopFallback = setTimeout(
      () =>
        turn.resolve(stoppedEndOf(turn.stopped ?? { isProviderError, why })),
      EXIT_WITHIN_MS
    );
  };
  /** Each notice resets the silent-model timer, which runs only while no item is open, until the turn ends. */
  const watchSilence = (
    method: string,
    item: Record<string, unknown> | undefined,
    turn: ActiveTurn
  ) => {
    clearTimeout(turn.silence);
    const id = typeof item?.id === "string" ? item.id : undefined;
    if (id && method === "item/started") {
      turn.openItems.add(id);
    }
    if (id && method === "item/completed") {
      turn.openItems.delete(id);
    }
    if (method !== "turn/completed" && turn.openItems.size === 0) {
      turn.silence = setTimeout(
        () =>
          stopTurn(
            turn,
            `the model said nothing for ${silentWithin / 1000} s`,
            true
          ),
        silentWithin
      );
    }
  };
  const steer = (turn: ActiveTurn, text: string) => {
    if (turn.turnId) {
      request("turn/steer", {
        expectedTurnId: turn.turnId,
        input: [{ text, text_elements: [], type: "text" }],
        threadId: thread(),
      }).catch(() => undefined);
    }
  };
  /** A notice of the turn's own thread: it resets the silent-model timer and is heard by the invalid-call stop. */
  const heardOwn = (
    method: string,
    item: Record<string, unknown> | undefined,
    turn: ActiveTurn
  ): void => {
    watchSilence(method, item, turn);
    const why = method === "item/completed" && invalidCallHeard(item, turn);
    if (why) {
      stopTurn(turn, why, false);
    }
  };
  return (
    method: string,
    params: Record<string, unknown>,
    turn: ActiveTurn
  ) => {
    // A helper's (a subagent's thread) tokens, recorded by its runtime, count toward this turn's stop
    // (codex-subagent-tokens-count); none of its items or tools do.
    const isOwn = params.threadId === thread();
    const item = params.item as Record<string, unknown> | undefined;
    if (isOwn) {
      heardOwn(method, item, turn);
    }
    if (method === "thread/tokenUsage/updated" && (turn.total || !isOwn)) {
      spending
        .heard(runningUsdOf("codex", a.model, usagesOf(turn)))
        .then((line) => {
          if (line && !turn.isStopSteered) {
            turn.isStopSteered = true;
            if (turn.turnId) {
              markTurnStopped(turn.turnId, line);
            }
            steer(turn, line);
          }
        });
      return;
    }
    const u =
      isOwn && method === "item/started" && item
        ? itemUpdateOf(item, "")
        : undefined;
    if (u?.kind !== "working") {
      return;
    }
    turn.calls += 1;
    if (spending.callOf(u.title).isEnd && turn.turnId) {
      request("turn/interrupt", {
        threadId: thread(),
        turnId: turn.turnId,
      }).catch(() => undefined);
    }
    const text = inForce();
    if (text && turn.calls % IN_FORCE_EVERY === 0) {
      steer(turn, text);
    }
  };
}

/** Parses a `collabAgentToolCall` item that spawns/addresses Codex helper threads. */
export function spawnedHelpersOf(
  item: unknown
): { isFresh: boolean; receiverThreadIds: string[] } | undefined {
  if (typeof item !== "object" || item === null) {
    return undefined;
  }
  const rec = item as Record<string, unknown>;
  if (
    rec.type !== "collabAgentToolCall" ||
    !Array.isArray(rec.receiverThreadIds) ||
    !rec.receiverThreadIds.every((id): id is string => typeof id === "string")
  ) {
    return undefined;
  }
  const tool = typeof rec.tool === "string" ? rec.tool : undefined;
  const isFresh =
    tool === undefined || tool === "spawnAgent" || tool === "spawn_agent";
  return { isFresh, receiverThreadIds: rec.receiverThreadIds };
}
