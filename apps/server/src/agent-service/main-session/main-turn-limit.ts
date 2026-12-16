import { MIN } from "../../core/clock";
import { log } from "../../core/log";
import { lifeRefsOf } from "../../memory/refs/refs";
import type { MainSessionAnswer } from "../../wire/main-session-wire";
import type { Run, RunEnd, Runtime } from "../runtimes/contract";
import type { AgentService } from "../store/agent-service-writes";
import type { hearAnswer } from "./main-session-lines";
import type { TurnState } from "./main-session-turn-state";
import { blankDeletedThreadEntries } from "./thread-deletions";
import { answerEntry, endEntryWith } from "./thread-entries";

// The main session's turn limit (`main-session.ts`): one ask's turn never holds the next for long.

/** How long one ask's turn may run: past it, its run is cancelled, the entry ends with `COULD_NOT_FINISH` and the next ask runs. */
const MAIN_TURN_LIMIT = 5 * MIN;
/** What he sees when an ask's turn ended before its answer: past the limit, or its runtime failed mid-turn (`main-session.ts`). */
export const COULD_NOT_FINISH = "I couldn't finish that.";
/** What he sees when Life failed on his ask for a reason of its own: the reason goes to the log (`agent-service.turn`), never to him. */
export const COULD_NOT_START =
  "Life couldn't start on this: say it again in a moment.";
/** What he sees on an ask his Stop ended. */
export const STOPPED = "You stopped this.";
/** How long a cancelled run has to end before its session is stopped. */
const STOP_WAIT = 30_000;

/**
 * How a main-session turn that ended `end` answers entry `entry`: its answer, and the write that stores it with the
 * turn's settlement. A reaction alone is an answer: an act done with nothing to add.
 */
export async function settleMainSessionAnswer(
  end: RunEnd,
  heard: ReturnType<typeof hearAnswer>,
  state: TurnState,
  entry: number,
  isOwnFailure = false
): Promise<{
  answer: MainSessionAnswer;
  write: (txDb: AgentService["db"]) => void;
}> {
  const failed = (why: string) => ({
    answer: { entry, kind: "error", what: why } as const,
    write: (txDb: AgentService["db"]) => endEntryWith(txDb, entry, why, true),
  });
  if (!end.ok) {
    if (end.why === "cancelled") {
      return failed(STOPPED);
    }
    if (end.why === COULD_NOT_FINISH) {
      return failed(COULD_NOT_FINISH);
    }
    log("agent-service.turn", {
      ok: false,
      what: "main.failed",
      why: end.why ?? "no reason",
    });
    return failed(isOwnFailure ? COULD_NOT_START : COULD_NOT_FINISH);
  }
  const text = await heard.text();
  if (!(text || heard.reaction)) {
    return failed("Life gave no answer.");
  }
  const refs = [...new Set([...lifeRefsOf(text), ...heard.refs])];
  return {
    answer: {
      acts: state.acts,
      entry,
      kind: "reply",
      ...(heard.reaction ? { reaction: heard.reaction } : {}),
      refs,
      text,
    },
    write: (txDb) => {
      blankDeletedThreadEntries(txDb);
      answerEntry(txDb, entry, { refs, text });
    },
  };
}

/**
 * How run `run` ends: past `limit` it is cancelled (`Runtime.cancel`), and when that does not end it within `stopWait`,
 * its session is stopped (`Runtime.stop`); either way it ends `COULD_NOT_FINISH` and the next ask runs.
 */
export async function endWithinLimit(
  runtime: Pick<Runtime, "cancel" | "stop">,
  run: Run & { ref: string },
  limit = MAIN_TURN_LIMIT,
  stopWait = STOP_WAIT
): Promise<{ end: RunEnd; isEndedSettled: boolean }> {
  const within = (ms: number) =>
    Promise.race([run.ended, Bun.sleep(ms).then(() => null)]);
  const end = await within(limit);
  if (end) {
    return { end, isEndedSettled: true };
  }
  await runtime.cancel(run.ref).catch(() => undefined);
  let cancelled = await within(stopWait);
  if (!cancelled) {
    await runtime.stop(run.ref).catch(() => undefined);
    cancelled = await within(stopWait);
  }
  return {
    end: { ...cancelled, ok: false, why: COULD_NOT_FINISH },
    isEndedSettled: cancelled !== null,
  };
}
