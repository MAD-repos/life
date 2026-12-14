import { expect, spyOn, test } from "bun:test";
import { appendJsonl } from "../../core/jsonl";
import { CORRECTIONS } from "../../memory/store/memory-paths";
import { Correction } from "../../records/correction";
// biome-ignore lint/performance/noNamespaceImport: a test spies on its functions
import * as push from "../../sources/voice-server/voice-server-push";
import {
  insertLifeWorkHandoff,
  recordLifeWorkOutcome,
  upsertLifeWorkFollow,
} from "../store/thread-writes";
import { setup } from "../test-support/test-agent-service";
import { lifeWorkReportOf, tellLiveLifeWork } from "./life-work-live";
import { answerEntry, openEntry } from "./thread-entries";

const id = "lw_0000000001";
const handed = () => {
  const { agentService } = setup();
  const { db } = agentService;
  const entry = openEntry(db, { words: "The save button disappears" });
  const at = "2026-01-05T10:00:00Z";
  insertLifeWorkHandoff(db, {
    key: `life-work:${entry}`,
    thread: "fresh",
    handedAt: at,
    error: "unconfirmed",
  });
  recordLifeWorkOutcome(db, `life-work:${entry}`, "fresh");
  upsertLifeWorkFollow(db, { entry, id, what: "Save button", askedAt: at });
  const told = () =>
    db
      .query<{ answer: string }, [number]>(
        "select answer from thread_entry where follows = ?"
      )
      .all(entry)
      .map((e) => e.answer);
  return { agentService, entry, told };
};

test("a provider name alone or after an unrelated question cannot start a thread", () => {
  const {
    agentService: { db },
    entry,
  } = handed();
  const choice = openEntry(db, { words: "Astra" });
  expect(() => lifeWorkReportOf(db, choice)).toThrow("first");
  answerEntry(db, entry, {
    refs: [],
    text: [
      "Which name?",
      "```life:question",
      JSON.stringify({ answers: ["Gemini", "Astra"] }),
      "```",
    ].join("\n"),
  });
  expect(() => lifeWorkReportOf(db, choice)).toThrow("first");
});

test.each([
  ["ready", "No app update needed."],
  ["update", "Update Life on your phone to get it."],
])(
  "life-work-told-when-live: one reply and push for %s",
  async (result, instruction) => {
    const notify = spyOn(push, "notifyPhone").mockResolvedValue(true);
    try {
      const { agentService, told } = handed();
      const finish = (isEnabled = true) =>
        tellLiveLifeWork(
          agentService,
          (thread) => {
            expect(thread).toBe("fresh");
            return Promise.resolve(`Verified.\nLife ${id}: ${result}`);
          },
          isEnabled
        );
      await finish(false);
      await tellLiveLifeWork(
        agentService,
        () => Promise.resolve("Life lw_0000000002: ready"),
        true
      );
      await tellLiveLifeWork(
        agentService,
        () => Promise.resolve("Awaiting release"),
        true
      );
      expect(told()).toEqual([]);
      await Promise.all([finish(), finish()]);
      expect(told()).toEqual([`Fixed: Save button. ${instruction}`]);
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith({
        kind: "thread.answered",
        pushId: expect.any(String),
      });
    } finally {
      notify.mockRestore();
    }
  }
);

test("deleting the report suppresses a worker result arriving during the read", async () => {
  const { agentService, entry, told } = handed();
  await tellLiveLifeWork(
    agentService,
    () => {
      appendJsonl(CORRECTIONS, Correction, [
        {
          at: new Date().toISOString(),
          cuts: [],
          kind: "deleted",
          oldHashes: [],
          refs: [`thread:${entry}`],
          said: "0".repeat(16),
          schemaVersion: 1,
          shown: [],
          withSources: false,
        },
      ]);
      return Promise.resolve(`Life ${id}: ready`);
    },
    true
  );
  expect(told()).toEqual([]);
  expect(
    agentService.db
      .query("select what, told_at is not null as told from life_work_follow")
      .get()
  ).toEqual({ what: "", told: 1 });
});
