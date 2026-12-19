import { sessionsHoldingDeletedOf } from "../../agent-service-reads/deleted-content-sessions";
import { log } from "../../core/log";
import { errorOf } from "../../core/log-line";
import type { AgentService } from "../store/agent-service-writes";
import { runtimeFor } from "./runtime-fallback";

// His deletion reaches agents' runtime threads (docs/agent-harness.md, "What a deletion reaches in an agent's session"):
// every session that may hold the words he deleted (`sessionsHoldingDeletedOf`) is never resumed (its next turn starts a
// fresh thread, `isSessionClearOfDeletions`), and its runtime thread is deleted through the runtime's own delete
// (`Runtime.discard`, T3's `thread.delete`), once no turn runs on it. Nothing is stored: which sessions hold deleted
// words is read again from his deletion records, and whether a thread is gone from T3 itself, so a restart or a T3
// that was down only delays the delete. This process remembers the threads it saw deleted, to ask T3 once.

/** How many threads one sweep asks the runtime about. */
const AT_ONCE = 8;

/** The threads seen deleted (`runtime\nref`), this process. */
const discarded = new Set<string>();
/** When this process last tried each thread not yet deleted: the oldest try goes first, so one failing never holds the rest. */
const tried = new Map<string, number>();

/** Forgets what this process saw (tests: a fresh process). */
export const forgetDiscardedThreads = () => {
  discarded.clear();
  tried.clear();
};

/** One sweep: up to `AT_ONCE` threads that hold deleted words, deleted in their runtime; how many were seen deleted. */
export async function discardDeletedContentThreads(
  agentService: AgentService
): Promise<number> {
  const due = sessionsHoldingDeletedOf(agentService.db)
    .filter((s) => !s.isRunning)
    .map((s) => ({
      agentId: s.agentId,
      key: `${s.runtime}\n${s.ref}`,
      ref: s.ref,
      runtime: s.runtime,
    }))
    .filter((s) => !discarded.has(s.key))
    .sort((a, b) => (tried.get(a.key) ?? 0) - (tried.get(b.key) ?? 0))
    .slice(0, AT_ONCE);
  let done = 0;
  for (const s of due) {
    const runtime = runtimeFor(agentService, s.runtime);
    // A runtime the agent service no longer drives: nothing of Life can resume or serve that thread.
    if (!runtime?.discard) {
      discarded.add(s.key);
      continue;
    }
    tried.set(s.key, Date.now());
    try {
      // biome-ignore lint/performance/noAwaitInLoops: one runtime call at a time, a bounded sweep
      if ((await runtime.discard(s.ref)) === true) {
        discarded.add(s.key);
        tried.delete(s.key);
        done += 1;
        log("agent-service.runtime", {
          agent: s.agentId,
          runtime: s.runtime,
          thread: s.ref,
          what: "deleted_content.thread_discarded",
        });
      }
    } catch (error) {
      log("agent-service.runtime", {
        agent: s.agentId,
        runtime: s.runtime,
        thread: s.ref,
        what: "deleted_content.discard_failed",
        ...errorOf(error),
      });
    }
  }
  return done;
}
