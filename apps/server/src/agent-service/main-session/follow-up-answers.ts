import { turnOf } from "../../agent-service-reads/agent-service-read";
import { isEntryOpen } from "../../agent-service-reads/thread-reads";
import { notDone } from "../../core/refused";
import type { MainSessionAnswer } from "../../wire/main-session-wire";
import type { AgentService } from "../store/agent-service-writes";
import { runAgentServiceTransaction } from "../store/agent-service-writes";
import { owePushIfAway } from "./main-session";
import { checkedTextOf } from "./main-session-lines";
import { turnsIn } from "./main-session-turn-state";
import { blankDeletedThreadEntries } from "./thread-deletions";
import { answerEntry } from "./thread-entries";

// An answer to one of his asks steered into a running turn, given before that turn ends (`answer_follow_up`): written on
// that ask's own entry once, so it is there on a replay, while the turn's shared work and its one final reply go on.

/**
 * The main session's answer `text` to his ask of entry `entry`, steered into its running turn `turn`: its blocks
 * checked, stored on that entry and given to whoever hears that ask. Refused for an entry this turn holds no follow-up
 * of, one answered, stopped or deleted, and once his Stop reached the turn.
 */
export async function answerFollowUp(
  agentService: AgentService,
  turn: number | undefined,
  entry: number,
  text: string
): Promise<{ answered: number; next: string }> {
  const { db } = agentService;
  const state = turn === undefined ? undefined : turnsIn(db).get(turn);
  const followUp = state?.followUps.get(entry);
  if (turn === undefined || state === undefined || followUp === undefined) {
    throw notDone(
      `entry ${entry} is no follow-up of this turn. Your final reply answers the ask that opened it.`
    );
  }
  const checked = await checkedTextOf(db, text);
  if (!checked.text) {
    throw notDone("nothing of that answer could be shown. Say it in words.");
  }
  // Checked again in the write: his Stop, his deletion or the turn's end may have come while the blocks were read.
  const isWritten = runAgentServiceTransaction(db, () => {
    blankDeletedThreadEntries(db);
    if (
      state.isStopped ||
      turnOf(db, turn)?.ended_at !== null ||
      !isEntryOpen(db, entry)
    ) {
      return false;
    }
    answerEntry(db, entry, checked);
    owePushIfAway(db, entry, "thread.answered");
    return true;
  });
  if (!isWritten) {
    throw notDone(`entry ${entry} no longer waits for an answer.`);
  }
  const answer: MainSessionAnswer = {
    acts: [],
    entry,
    kind: "reply",
    ...checked,
  };
  followUp.answered.resolve(answer);
  return {
    answered: entry,
    next: "It reached that question. Go on with the earlier work. Your final reply need not repeat it.",
  };
}
