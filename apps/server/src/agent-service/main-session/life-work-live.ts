import { askFilesOf } from "../../agent-service-reads/ask-files";
import { clock } from "../../core/clock";
import { log } from "../../core/log";
import { errorOf } from "../../core/log-line";
import { pushIdOf } from "../../core/push-id";
import { notDone } from "../../core/refused";
import { notifyPhone } from "../../sources/voice-server/voice-server-push";
import { hisOwnWordsOf } from "../../wire/main-session-wire";
import type { AgentService } from "../store/agent-service-writes";
import { runAgentServiceTransaction } from "../store/agent-service-writes";
import { markLifeWorkFollowTold } from "../store/thread-writes";
import { readLifeWork } from "../t3/life-work";
import { readT3FinalReplies } from "../t3/t3-seat";
import { checkedTextOf } from "./main-session-lines";
import { blankDeletedThreadEntries } from "./thread-deletions";
import { followEntry, screenOf } from "./thread-entries";

type Db = AgentService["db"];
const CHOICE = [
  "```life:question",
  JSON.stringify({ answers: ["Gemini", "Astra"] }),
  "```",
].join("\n");

/** Bind the answer to the actual question and original report, never a model-supplied destination or quote. */
export const lifeWorkReportOf = (
  db: Db,
  choice: number
): { entry: number; brief: string } => {
  blankDeletedThreadEntries(db);
  const rows = db
    .query<
      {
        id: number;
        answer: string | null;
        words: string;
        screen: string | null;
      },
      [number]
    >(
      `with previous as (select id, turn_id, follows, deleted_at from thread_entry
         where id < ? order by id desc limit 1)
       select e.id, e.answer, e.words, e.screen from previous p
       join thread_entry e on e.id = p.id or e.turn_id = p.turn_id
       where p.deleted_at is null and p.follows is null and e.id <= p.id
         and e.deleted_at is null and e.follows is null order by e.id`
    )
    .all(choice);
  const [row] = rows;
  if (!(row?.answer?.includes("T3") && row.answer.endsWith(CHOICE))) {
    throw notDone("Ask which T3 model to use for this report first.");
  }
  const [report, ...details] = rows.map(({ id, words, screen: stored }) => {
    const { screen } = screenOf(stored);
    return {
      report: hisOwnWordsOf({ words, screen }),
      entry: id,
      files: askFilesOf(db, id),
      screen,
    };
  });
  return { entry: row.id, brief: JSON.stringify({ ...report, details }) };
};

/** Relay a worker's explicit result once. A completed turn alone could be a question or a blocker. */
export const tellLiveLifeWork = async (
  { db }: AgentService,
  readReplies = readT3FinalReplies,
  isEnabled = Boolean(readLifeWork())
): Promise<void> => {
  if (!isEnabled) {
    return;
  }
  const pending = db
    .query<{ entry: number; id: string; what: string; thread: string }, []>(
      `select f.entry, f.id, f.what, h.thread from life_work_follow f
     join life_work_handoff h on h.key = 'life-work:' || f.entry
     where f.told_at is null and h.error is null`
    )
    .all();
  await Promise.all(
    pending.map(async ({ entry, id, what, thread }) => {
      let result: string | undefined;
      try {
        result = readReplies(thread)
          .map((reply) => reply?.trim().split("\n").at(-1)?.trim())
          .find(
            (line) =>
              line === `Life ${id}: ready` || line === `Life ${id}: update`
          );
      } catch (error) {
        log("agent-service.life_work", { ...errorOf(error), ok: false });
        return;
      }
      if (!result) {
        return;
      }
      const message =
        result === `Life ${id}: update`
          ? `Fixed: ${what}. Update Life on your phone to get it.`
          : `Fixed: ${what}. No app update needed.`;
      const checked = await checkedTextOf(db, message);
      blankDeletedThreadEntries(db);
      const posted = runAgentServiceTransaction(db, () => {
        if (!markLifeWorkFollowTold(db, id, clock().toISOString()).changes) {
          return null;
        }
        return followEntry(db, entry, checked);
      });
      if (typeof posted === "number") {
        await notifyPhone({
          kind: "thread.answered",
          pushId: pushIdOf(`thread:${posted}`),
        });
      }
    })
  );
};
