import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";
import { agentOf } from "../../agent-service-reads/agent-service-read";
import { isSessionClearOfDeletions } from "../../agent-service-reads/deleted-content-sessions";
import { HOUR } from "../../core/clock";
import { appendJsonl } from "../../core/jsonl";
import { setSettings } from "../../core/settings";
import { CORRECTIONS } from "../../memory/store/memory-paths";
import { Correction } from "../../records/correction";
import { askLife } from "../main-session/main-session";
import type { TestAgentService } from "../test-support/test-agent-service";
import {
  advance,
  ahead,
  flush,
  setup,
} from "../test-support/test-agent-service";
import { wakeDue } from "../wakes/wake-due";
import {
  discardDeletedContentThreads,
  forgetDiscardedThreads,
} from "./deleted-content-threads";

// His deletion reaches agents' runtime threads: a session that may hold the words he deleted is never resumed (its
// next turn opens a fresh thread) and its thread is deleted in its runtime, retried while the runtime is down, and
// decided again from his deletion records after a restart. Sessions that cannot hold them keep their threads.
// Made-up words and refs.

let t: TestAgentService;
/** What the runtime was asked to discard, in order; `isUp` false: it answers "not now". */
let discards: string[];
let isUp: boolean;

const open = () => {
  setSettings({ agentService: { defaultRuntime: "claude", runtimes: {} } });
  t = setup();
  discards = [];
  isUp = true;
  forgetDiscardedThreads();
  const runtime = {
    ...t.fake.runtime,
    discard: (ref: string) => {
      discards.push(ref);
      return Promise.resolve(isUp);
    },
  };
  t.agentService.runtimes = { claude: runtime, fake: runtime };
};
beforeEach(() => {
  rmSync(CORRECTIONS, { force: true });
  open();
});
afterAll(() => {
  setSettings({ agentService: null });
  rmSync(CORRECTIONS, { force: true });
});

const deleted = (refs: string[]): void =>
  appendJsonl(CORRECTIONS, Correction, [
    {
      at: ahead(0),
      cuts: [],
      kind: "deleted",
      oldHashes: [],
      refs,
      said: "a".repeat(16),
      schemaVersion: 1,
      shown: [],
      withSources: false,
    },
  ]);

/** His ask on Ask Life, answered: the session it ran in. */
const asked = async (words: string) => {
  const answered = askLife(t.agentService, { words }, () => undefined);
  await flush();
  const said = t.fake.said.at(-1);
  t.fake.hear(said?.ref ?? "", { kind: "words", text: "Ok." });
  t.fake.exit(said?.ref ?? "", true);
  await answered;
  advance(1000);
  return said?.ref ?? "";
};

/** Agent `id` woken at its wait's deadline: the session its turn was given, or none when it took no turn. */
const woken = async (id: string) => {
  const said = t.fake.said.length;
  advance(2 * HOUR);
  await wakeDue(t.agentService);
  return t.fake.said.slice(said).find((x) => x.ref.startsWith(id))?.ref;
};

describe("a deletion and the agents' runtime threads", () => {
  it("deletion during an idle session: the next turn opens a fresh thread, and the old one is deleted in its runtime", async () => {
    const first = await asked("The spare key is under the blue pot");
    advance(1000);
    deleted(["obs_made_up_1"]);
    advance(1000);
    expect(isSessionClearOfDeletions(t.agentService.db, "main", first)).toBe(
      false
    );
    expect(await discardDeletedContentThreads(t.agentService)).toBe(1);
    expect(discards).toEqual([first]);
    const fresh = await asked("What's next?");
    expect(fresh).not.toBe(first);
    // The fresh thread began after the deletion: it is neither refused nor deleted.
    await discardDeletedContentThreads(t.agentService);
    expect(discards).toEqual([first]);
    expect(await asked("Thanks")).toBe(fresh);
  });

  it("the runtime down: the delete is tried again on a later sweep, and the old thread is never resumed meanwhile", async () => {
    const first = await asked("Call the plumber Tuesday");
    deleted(["obs_made_up_2"]);
    advance(1000);
    isUp = false;
    expect(await discardDeletedContentThreads(t.agentService)).toBe(0);
    const fresh = await asked("Anything else?");
    expect(fresh).not.toBe(first);
    isUp = true;
    expect(await discardDeletedContentThreads(t.agentService)).toBe(1);
    expect(discards).toEqual([first, first]);
    // Seen deleted: not asked again in this process.
    await discardDeletedContentThreads(t.agentService);
    expect(discards).toEqual([first, first]);
  });

  it("a restart decides the same from his deletion records: still refused, and the runtime asked again", async () => {
    const first = await asked("The gate code changed");
    deleted(["obs_made_up_3"]);
    advance(1000);
    await discardDeletedContentThreads(t.agentService);
    forgetDiscardedThreads();
    expect(isSessionClearOfDeletions(t.agentService.db, "main", first)).toBe(
      false
    );
    await discardDeletedContentThreads(t.agentService);
    expect(discards).toEqual([first, first]);
  });

  it("a turn running on it is never cut: its thread is deleted once the turn ended", async () => {
    const first = await asked("Book the table");
    const answered = askLife(
      t.agentService,
      { words: "For four, please" },
      () => undefined
    );
    await flush();
    deleted(["obs_made_up_4"]);
    advance(1000);
    await discardDeletedContentThreads(t.agentService);
    expect(discards).toEqual([]);
    t.fake.exit(first, true);
    await answered;
    await discardDeletedContentThreads(t.agentService);
    expect(discards).toEqual([first]);
  });

  it("unrelated sessions keep their threads: a worker whose turns ended before a deleted entry was asked, and one opened after the deletion", async () => {
    const before = await t.waiting();
    const beforeRef = agentOf(t.agentService.db, before)?.session ?? "";
    advance(60_000);
    const ref = await asked("My locker code is 4512");
    const entry =
      t.agentService.db
        .query<{ id: number }, []>("select max(id) as id from thread_entry")
        .get()?.id ?? 0;
    advance(1000);
    deleted([`thread:${entry}`]);
    advance(1000);
    const after = await t.waiting();
    const afterRef = agentOf(t.agentService.db, after)?.session ?? "";
    await discardDeletedContentThreads(t.agentService);
    expect(discards).toEqual([ref]);
    expect(beforeRef).not.toBe("");
    expect(
      [beforeRef, afterRef].map((s, i) =>
        isSessionClearOfDeletions(
          t.agentService.db,
          [before, after][i] ?? "",
          s
        )
      )
    ).toEqual([true, true]);
    // The worker opened before goes on in its own thread at its next wake.
    expect(await woken(before)).toBe(beforeRef);
  });

  it("a worker that may hold deleted words opens a fresh thread at its next wake", async () => {
    const id = await t.waiting();
    const old = agentOf(t.agentService.db, id)?.session ?? "";
    advance(1000);
    deleted(["msg:whatsapp|made-up-1"]);
    advance(1000);
    const next = await woken(id);
    expect(next).toBeDefined();
    expect(next).not.toBe(old);
    await discardDeletedContentThreads(t.agentService);
    expect(discards).toEqual([old]);
  });
});
