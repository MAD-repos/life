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
import { readT3Completion } from "../t3/t3-seat";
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
  const row = db
    .query<
      {
        id: number;
        answer: string | null;
        words: string;
        screen: string | null;
      },
      [number]
    >(
      `select id, answer, words, screen from thread_entry
       where id = (select max(id) from thread_entry where id < ?)
         and deleted_at is null and follows is null`
    )
    .get(choice);
  if (!(row?.answer?.includes("T3") && row.answer.endsWith(CHOICE))) {
    throw notDone("Ask which T3 model to use for this report first.");
  }
  const { screen } = screenOf(row.screen);
  return {
    entry: row.id,
    brief: JSON.stringify({
      report: hisOwnWordsOf({ words: row.words, screen }),
      entry: row.id,
      files: askFilesOf(db, row.id),
      screen,
    }),
  };
};

/** Relay a worker's explicit result once. A completed turn alone could be a question or a blocker. */
export const tellLiveLifeWork = async (
  { db }: AgentService,
  readResult = readT3Completion,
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
      const reply = await readResult(thread).catch((error: unknown) => {
        log("agent-service.life_work", { ...errorOf(error), ok: false });
      });
      const result = reply?.trim().split("\n").at(-1)?.trim();
      const isUpdateNeeded = result === `Life ${id}: update`;
      if (!isUpdateNeeded && result !== `Life ${id}: ready`) {
        return;
      }
      const message = isUpdateNeeded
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
