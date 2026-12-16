import type { Agent, Usage } from "../contract";
import { IN_FORCE_EVERY } from "../contract";
import { runningUsdOf } from "../plan-spending";
import type { inTurnSpendingStop } from "../spending-in-turn";

/** What these hooks read of Claude's hook input (the SDK's `HookInput`; this file stays off the SDK, `MODEL_SPAWN`). */
interface HookHeard {
  agent_id?: string;
  hook_event_name: string;
  tool_name?: string;
}

type SpendingStop = ReturnType<typeof inTurnSpendingStop>;

/** A `PreToolUse` hook's refusal of the call, with `reason`. */
const denyPreToolUse = (
  reason: string
): {
  hookSpecificOutput: {
    hookEventName: "PreToolUse";
    permissionDecision: "deny";
    permissionDecisionReason: string;
  };
} => ({
  hookSpecificOutput: {
    hookEventName: "PreToolUse" as const,
    permissionDecision: "deny" as const,
    permissionDecisionReason: reason,
  },
});

const postHookOf =
  (
    current: () => { calls: number; spent: Map<string, Usage> } | undefined,
    inForce: () => string,
    onHelper?: () => void
  ) =>
  // biome-ignore lint/suspicious/useAwait: a hook returns a promise (the SDK's HookCallback)
  async (input: HookHeard): Promise<Record<string, unknown>> => {
    if (input.hook_event_name !== "PostToolUse") {
      return {};
    }
    if (input.agent_id !== undefined) {
      onHelper?.();
      return {};
    }
    const t = current();
    if (!t) {
      return {};
    }
    t.calls += 1;
    const text = inForce();
    return text && t.calls % IN_FORCE_EVERY === 0
      ? {
          hookSpecificOutput: {
            additionalContext: text,
            hookEventName: "PostToolUse" as const,
          },
        }
      : {};
  };

const preHookOf =
  (
    a: Agent,
    current: () => { calls: number; spent: Map<string, Usage> } | undefined,
    currentStop: () => SpendingStop,
    end: () => void,
    onHelper?: () => void
  ) =>
  async (input: HookHeard): Promise<Record<string, unknown>> => {
    if (input.hook_event_name !== "PreToolUse") {
      return {};
    }
    if (input.agent_id !== undefined && onHelper !== undefined) {
      onHelper();
      return denyPreToolUse(
        "Helper tool calls are not permitted on a warm main session."
      );
    }
    const t = current();
    if (!t) {
      return {};
    }
    const activeStop = currentStop();
    await activeStop.heard(
      runningUsdOf("claude", a.model, [...t.spent.values()])
    );
    const { isEnd, why } = activeStop.callOf(input.tool_name ?? "");
    if (isEnd) {
      end();
    }
    return why !== undefined && why.length > 0 ? denyPreToolUse(why) : {};
  };

/** The hooks on a connection's running turn: its spending stop before each call, his context again every `IN_FORCE_EVERY` calls of its own (a helper's skipped). */
export function turnHooksOf(
  a: Agent,
  current: () => { calls: number; spent: Map<string, Usage> } | undefined,
  inForce: () => string,
  stop: SpendingStop | (() => SpendingStop),
  end: () => void,
  onHelper?: () => void
): {
  post: (input: HookHeard) => Promise<Record<string, unknown>>;
  pre: (input: HookHeard) => Promise<Record<string, unknown>>;
} {
  const currentStop = (): SpendingStop =>
    typeof stop === "function" ? stop() : stop;
  return {
    post: postHookOf(current, inForce, onHelper),
    pre: preHookOf(a, current, currentStop, end, onHelper),
  };
}

export { denyPreToolUse };
