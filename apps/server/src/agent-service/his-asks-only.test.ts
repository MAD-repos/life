import { afterEach, expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { HOUR } from "../core/clock";
import { AGENT_SERVICE_ID } from "../core/life-names";
import { setSettings } from "../core/settings";
import { ASK_TOLD } from "../events/events";
import { ask } from "../host/owner-requests/asks";
import { LEDGER } from "../memory/store/memory-paths";
// biome-ignore lint/performance/noNamespaceImport: a test spies on its functions
import * as push from "../sources/voice-server/voice-server-push";
import { tick } from "./agent-service-cycle";
import { reconcileAgentService } from "./agent-turns/recover-agent-turns";
import { askLife } from "./main-session/main-session";
import { askSiriSession, SIRI_NOT_YET } from "./main-session/siri-session";
import { FORWARD_NOT_YET } from "./registered-agent-tools/main-session-tools";
import type { AgentService } from "./store/agent-service-writes";
import {
  openAgentServiceStore,
  readSpokenAndForwardedOwnerAsksCursor,
  saveSpokenAndForwardedOwnerAsksCursor,
} from "./store/agent-service-writes";
import {
  advance,
  asgOf,
  callAgentToolOf,
  flush,
  setup,
} from "./test-support/test-agent-service";

// The T3 cutover's live admission (P1.5, A4/A5): on his own Life the agent service runs his own asks of the main session
// and nothing more (`AgentService.isHisAsksOnly`). A restart into it with a worker's work outstanding (a turn the
// restart cut, a wait past its deadline, a message for it, words he told it) dispatches none of it; his ask still runs,
// and the same store without the scope wakes the worker. Made-up people and words.

afterEach(() => setSettings({ agentService: null, phone: null }));

/** A worker waiting on a made-up chat, a told ask for it, a restart into his asks alone. */
async function restartedWithWorkOutstanding() {
  setSettings({
    agentService: { defaultRuntime: "codex", runtimes: {} },
    phone: { siri: true },
  });
  const t = setup();
  t.agentService.runtimes.codex = t.fake.runtime;
  saveSpokenAndForwardedOwnerAsksCursor(t.agentService.db, {
    line: existsSync(LEDGER)
      ? readFileSync(LEDGER, "utf8").split("\n").length - 1
      : 0,
    waiting: [],
  });
  const worker = await t.waiting(HOUR);
  const asg = asgOf(t.agentService, worker);
  // Its wait's message, queued; its deadline passed; his words told to it.
  t.queue(worker, "whatsapp:m-test-1");
  advance(2 * HOUR);
  const told = ask(
    {
      at: new Date().toISOString(),
      quote: "book the test dentist",
      ref: "tell-life:test",
    },
    { agent: AGENT_SERVICE_ID, to: asg },
    "connector",
    "his words through Tell Life to one agent"
  ).id;
  const restarted: AgentService = {
    ...t.agentService,
    db: openAgentServiceStore(t.path),
    isHisAsksOnly: true,
  };
  await reconcileAgentService(restarted);
  return { asg, restarted, t, told, worker };
}

const toldEventsOf = (agentService: AgentService) =>
  agentService.db
    .query<{ event_id: string }, []>(
      `select event_id from event where name = '${ASK_TOLD}'`
    )
    .all()
    .map((e) => e.event_id);

test("live-admission-dispatches-no-stale-work: a restart into his asks alone starts no worker, wake or automatic turn, and queues no told ask", async () => {
  const pushes = spyOn(push, "notifyPhone").mockResolvedValue(true);
  try {
    const { restarted, t, told, worker } = await restartedWithWorkOutstanding();
    const turns = t.turns(worker).length;
    const said = t.fake.said.length;
    await tick(restarted, true);
    await tick(restarted, true);
    await flush();
    expect(t.turns(worker)).toHaveLength(turns);
    expect(t.fake.said).toHaveLength(said);
    // His told words wait for a worker, kept.
    expect(toldEventsOf(restarted)).toEqual([]);
    expect(
      readSpokenAndForwardedOwnerAsksCursor(restarted.db).waiting
    ).toContain(told);

    // The same store with the rest admitted: the worker wakes and his words reach it (the test bites).
    const all: AgentService = { ...restarted };
    delete all.isHisAsksOnly;
    await tick(all, true);
    await flush();
    expect(t.turns(worker).length).toBeGreaterThan(turns);
    expect(toldEventsOf(all)).toEqual([told]);
  } finally {
    pushes.mockRestore();
  }
});

test("live-admission-runs-his-asks: his ask runs on the main session; it forwards to no worker, and Siri's question is refused before anything is stored", async () => {
  const pushes = spyOn(push, "notifyPhone").mockResolvedValue(true);
  try {
    const { restarted, t, worker } = await restartedWithWorkOutstanding();
    const said = t.fake.said.length;
    const end = askLife(
      restarted,
      { key: "test-ask-1", words: "What is on my test list?" },
      () => undefined
    );
    await flush();
    expect(t.fake.said).toHaveLength(said + 1);
    const main =
      restarted.db
        .query<{ id: string }, []>("select id from agent where role = 'main'")
        .get()?.id ?? "";
    expect(
      await callAgentToolOf(
        { ...t, agentService: restarted },
        main,
        "forward_owner_ask_to_agent",
        { agent: worker, kind: "other", said: "What is on my test list?" }
      )
    ).toContain(FORWARD_NOT_YET.slice(0, 40));
    const ref = t.fake.said.at(-1)?.ref ?? "";
    t.fake.hear(ref, { kind: "words", text: "Test milk." });
    t.fake.exit(ref);
    expect(await end).toMatchObject({ kind: "reply", text: "Test milk." });

    const entries = () =>
      restarted.db.query("select count(*) as n from thread_entry").get();
    const before = entries();
    expect(
      await askSiriSession(restarted, { key: "siri-1", words: "Test?" })
    ).toEqual({ kind: "error", what: SIRI_NOT_YET });
    expect(entries()).toEqual(before);
  } finally {
    pushes.mockRestore();
  }
});
