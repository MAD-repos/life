import { afterAll, beforeEach, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { agentInRole } from "../../agent-service-reads/agent-service-read";
import { threadEntryWithRepliesOf } from "../../agent-service-reads/thread-reads";
import { setSettings } from "../../core/settings";
import { TRUTH } from "../../memory/identity/read-truth";
import { readToldLife, TOLD_LIFE } from "../../memory/units/told-life";
import { receiptOfStored } from "../../wire/main-session-wire";
import type { TestAgentService } from "../test-support/test-agent-service";
import {
  askedOf,
  callAgentToolOf,
  setup,
} from "../test-support/test-agent-service";

// Turn 1523 (17 Dec 2026), made up: his words asked to clear matters, the turn wrote a project instead and replied
// that the clearing was under way. The meaning stays the model's; what code guarantees is the quote, a durable
// receipt of what landed, and no directory words fed to the night.

let t: TestAgentService;
beforeEach(() => {
  t = setup();
  t.agentService.runtimes = { pi: t.fake.runtime };
  setSettings({ agentService: { runtimes: {} } });
  rmSync(TOLD_LIFE, { force: true });
});
afterAll(() => setSettings({ agentService: null }));

const main = () => agentInRole(t.agentService.db, "main")?.id ?? "";
const call = (name: string, args: unknown) =>
  callAgentToolOf(t, main(), name, args);
const WORDS =
  "Anything about the test applicants, you can clear all of those, please.";
const actsOf = (entry: number): unknown =>
  JSON.parse(
    t.agentService.db
      .query<{ acts: string }, [number]>(
        "select acts from thread_entry where id = ?"
      )
      .get(entry)?.acts ?? "[]"
  );
/** The receipt the phone's history read carries: the thread page's stored acts, as `wireThreadEntryOf` shapes them. */
const historyReceiptOf = (entry: number) => {
  const row = threadEntryWithRepliesOf(t.agentService.db, entry).find(
    (e) => e.id === entry
  );
  return row ? receiptOfStored(row.acts) : undefined;
};

test("a directory write quotes him verbatim, its receipt names what landed, durable in history, and his words never become told-life", async () => {
  const results: string[] = [];
  const { answer } = await askedOf(t, WORDS, async (r) => {
    results.push(
      await call("change_directory_entry", {
        action: "add",
        kind: "area",
        name: "Work",
        said: "he wants the applicant matters cleared",
      })
    );
    results.push(
      await call("change_directory_entry", {
        action: "add",
        kind: "area",
        name: "Work",
        said: WORDS,
      })
    );
    t.fake.hear(r, { kind: "words", text: "I'm clearing them now." });
  });
  expect(results[0]).toContain("quote the owner's words");
  expect(results[1]).toContain("Done: add area");
  expect(existsSync(join(TRUTH, "areas.yaml"))).toBe(true);
  const receipt = {
    kind: "done" as const,
    ref: "area:work",
    what: 'Added area "Work"',
  };
  expect(answer.kind === "reply" && answer.acts).toEqual([receipt]);
  const entry = answer.kind === "reply" ? answer.entry : -1;
  expect(actsOf(entry)).toEqual([receipt]);
  expect(historyReceiptOf(entry)).toEqual({
    changes: ['Added area "Work"'],
    words: [],
  });
  expect(readToldLife(new Date(0))).toEqual([]);
});

test("a reply that claims work with no write has no acts and no receipt, live or in history", async () => {
  const { answer } = await askedOf(t, WORDS, (r) =>
    t.fake.hear(r, { kind: "words", text: "I'm clearing them now." })
  );
  expect(answer.kind === "reply" && answer.acts).toEqual([]);
  const entry = answer.kind === "reply" ? answer.entry : -1;
  expect(actsOf(entry)).toEqual([]);
  expect(historyReceiptOf(entry)).toBeUndefined();
});

test("a write that landed keeps its receipt when the turn then fails", async () => {
  const { answer } = await askedOf(t, WORDS, async (r) => {
    await call("change_directory_entry", {
      action: "add",
      kind: "area",
      name: "Errands",
      said: WORDS,
    });
    t.fake.exit(r, false, { why: "the model stopped" });
  });
  const entry =
    "entry" in answer && typeof answer.entry === "number" ? answer.entry : -1;
  expect(actsOf(entry)).toEqual([
    { kind: "done", ref: "area:errands", what: 'Added area "Errands"' },
  ]);
});
