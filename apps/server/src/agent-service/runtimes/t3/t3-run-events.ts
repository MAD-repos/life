import type { RunEnd, Update, Usage } from "../contract";
import type {
  T3ProviderTurn,
  T3Run,
  T3StreamItem,
  T3TurnItem,
} from "./t3-wire";
import {
  T3ProviderTurn as ProviderTurnRow,
  RUN_ENDS,
  T3Run as RunRow,
  T3TurnItem as TurnItemRow,
  t3RowsOf,
} from "./t3-wire";

// One Life turn's run as T3's thread stream tells it (`t3-runtime.ts` feeds it): which run is the turn's (its user
// message, the one Life dispatched), what its agent says and does as the contract's `Update`s, what it used and how it
// ended. It maps, never decides: no stream text is read for meaning. Pure but for the callbacks it is given.

const IS_RUN_END: ReadonlySet<string> = new Set(RUN_ENDS);
/** What a run's turn items are to Life's progress: a tool's title as Life names tools (`stepOf`), none for words. */
const TOOL_TITLES: Record<string, string> = {
  command_execution: "shell",
  file_change: "filechange",
  file_search: "grep",
  subagent: "subagent",
  web_search: "web_search",
};

/** A tool call's title as the contract's runtimes named them: `mcp__<server>__<tool>` for an MCP tool T3 names `server.tool`. Pure. */
export const toolTitleOf = (item: Pick<T3TurnItem, "toolName" | "type">) => {
  if (item.type === "dynamic_tool") {
    const name = item.toolName ?? "tool";
    const dot = name.indexOf(".");
    return dot > 0
      ? `mcp__${name.slice(0, dot)}__${name.slice(dot + 1)}`
      : name;
  }
  return TOOL_TITLES[item.type];
};

/** A turn item's state as the contract's `working` state. Pure. */
const stateOf = (status: string) =>
  status === "running" || status === "pending" || status === "in_progress"
    ? "in_progress"
    : status;

/** The tokens of one provider turn: its settled count once complete (its helpers' beside it), else the running one. Pure. */
export function providerTurnUsageOf(t: T3ProviderTurn): Usage | undefined {
  const settled = t.turnTokenUsage;
  const running = t.tokenUsage;
  if (!(settled || running)) {
    return undefined;
  }
  const other = settled?.otherUsage;
  const context = running?.usedTokens ?? null;
  // T3's input counts its cache reads (each adapter's `inputTokens` holds `cachedInputTokens`); the contract keeps them
  // apart (`Usage.tokensIn`), so a cached token is never priced twice.
  const input = settled?.inputTokens ?? running?.inputTokens ?? 0;
  const cached = Math.min(
    input,
    settled?.cachedInputTokens ?? running?.cachedInputTokens ?? 0
  );
  return {
    contextFirst: context,
    contextLast: context,
    tokensCached: cached,
    tokensIn: input - cached + (other?.inputTokens ?? 0),
    tokensOut:
      (settled?.outputTokens ?? running?.outputTokens ?? 0) +
      (other?.outputTokens ?? 0),
  };
}

/** The sum of a run's provider turns' usage, the first turn's first context and the last's last. Pure. */
export function runUsageOf(turns: Usage[]): Usage | undefined {
  if (turns.length === 0) {
    return undefined;
  }
  const sum = (k: "tokensCached" | "tokensIn" | "tokensOut") =>
    turns.reduce((n, u) => n + u[k], 0);
  return {
    contextFirst: turns[0]?.contextFirst ?? null,
    contextLast: turns.at(-1)?.contextLast ?? null,
    tokensCached: sum("tokensCached"),
    tokensIn: sum("tokensIn"),
    tokensOut: sum("tokensOut"),
  };
}

export interface RunEvents {
  /** The model answered: a turn item of its own (one a provider turn made). */
  begun: () => void;
  /** The run ended, with what it used. */
  ended: (end: RunEnd) => void;
  /** A tool call started (one the agent's own model or its helper made). */
  toolStarted: () => void;
  update: (u: Update) => void;
  /** What the run has used so far, at each change. */
  used: (usage: Usage) => void;
}

/** Follows the run of the user message `messageId` through a thread's stream items (`hear`). */
export function runFollowerOf(messageId: string, on: RunEvents) {
  let run: T3Run | undefined;
  let isBegun = false;
  let isEnded = false;
  /** What each item of the run's words has published so far: every later text extends it, never rewrites it. */
  const published = new Map<string, string>();
  const itemOfMessage = new Map<string, string>();
  const thinking = new Set<string>();
  const tools = new Map<string, string>();
  const turns = new Map<string, Usage>();
  let lastError: string | undefined;

  /** The item whose words were published last: another's start a new paragraph. */
  let lastWords: string | undefined;
  const words = (id: string, text: string) => {
    const before = published.get(id) ?? "";
    if (text.length > before.length && text.startsWith(before)) {
      published.set(id, text);
      const apart = lastWords !== undefined && lastWords !== id ? "\n\n" : "";
      lastWords = id;
      on.update({ kind: "words", text: apart + text.slice(before.length) });
    }
  };

  const onItem = (i: T3TurnItem) => {
    if (!run || i.runId !== run.id) {
      return;
    }
    if (i.providerTurnId && !isBegun) {
      isBegun = true;
      on.begun();
    }
    if (i.type === "assistant_message") {
      if (i.messageId) {
        itemOfMessage.set(i.messageId, i.id);
      }
      words(i.id, i.text ?? "");
      return;
    }
    if (i.type === "reasoning") {
      if (!thinking.has(i.id)) {
        thinking.add(i.id);
        on.update({ kind: "thinking" });
      }
      return;
    }
    if (i.type === "error") {
      lastError =
        i.text ?? (typeof i.message === "string" ? i.message : lastError);
      return;
    }
    const title = toolTitleOf(i);
    // A provider turn's own items only: T3's workspace preparation runs before the model and is no call of its.
    if (!(title && i.providerTurnId)) {
      return;
    }
    const state = stateOf(i.status);
    if (tools.get(i.id) === state) {
      return;
    }
    if (!tools.has(i.id)) {
      on.toolStarted();
    }
    tools.set(i.id, state);
    on.update({
      ...(i.input === undefined ? {} : { args: i.input }),
      id: i.id,
      kind: "working",
      state,
      title,
    });
  };

  const onTurn = (t: T3ProviderTurn) => {
    if (!(run?.activeAttemptId && t.runAttemptId === run.activeAttemptId)) {
      return;
    }
    const u = providerTurnUsageOf(t);
    if (u) {
      const before = turns.get(t.id);
      turns.set(t.id, {
        ...u,
        contextFirst: before?.contextFirst ?? u.contextFirst,
      });
      const all = runUsageOf([...turns.values()]);
      if (all) {
        on.used(all);
      }
    }
  };

  const onRun = (r: T3Run) => {
    if (r.userMessageId !== messageId) {
      return;
    }
    run = r;
    if (isEnded || !IS_RUN_END.has(r.status)) {
      return;
    }
    isEnded = true;
    const usage = runUsageOf([...turns.values()]);
    const why =
      r.status === "completed"
        ? undefined
        : r.status === "failed"
          ? (lastError ?? "the agent's run failed")
          : "cancelled";
    on.ended({
      ok: r.status === "completed",
      ...(usage ? { usage } : {}),
      ...(why ? { why } : {}),
    });
  };

  return {
    get ended() {
      return isEnded;
    },
    hear(item: T3StreamItem | { kind: "ended"; why: string }) {
      if (isEnded) {
        return;
      }
      if (item.kind === "ended") {
        isEnded = true;
        on.ended({
          ok: false,
          why: `the embedded T3 server ended the thread's stream: ${item.why}`,
        });
        return;
      }
      if (item.kind === "snapshot") {
        // In order: the run first, so its items and turns are known as its.
        for (const r of t3RowsOf(RunRow, item.projection.runs)) {
          onRun(r);
        }
        for (const i of t3RowsOf(TurnItemRow, item.projection.turnItems)) {
          onItem(i);
        }
        for (const t of t3RowsOf(
          ProviderTurnRow,
          item.projection.providerTurns
        )) {
          onTurn(t);
        }
        return;
      }
      if (item.kind === "text-delta") {
        const id =
          item.target === "message" ? itemOfMessage.get(item.id) : item.id;
        const before = id === undefined ? undefined : published.get(id);
        if (
          id !== undefined &&
          before !== undefined &&
          before.length === item.offset
        ) {
          words(id, before + item.chunk);
        }
        return;
      }
      if (item.kind !== "event") {
        return;
      }
      const e = item.event;
      if (e.type === "run.updated") {
        onRun(e.payload);
      } else if (e.type === "turn-item.updated") {
        onItem(e.payload);
      } else if (e.type === "provider-turn.updated") {
        onTurn(e.payload);
      }
    },
    get runId() {
      return run?.id;
    },
  };
}
