import { afterAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { rmSync } from "node:fs";
import {
  agentInRole,
  currentAssignmentOf,
  openTurn,
  standingAgents,
} from "../../agent-service-reads/agent-service-read";
import {
  recentOwnerAsksBefore,
  threadEntriesAskedIn,
} from "../../agent-service-reads/thread-reads";
import { clock } from "../../core/clock";
import { writeJson } from "../../core/files";
import { AGENT_CHOICES } from "../../core/paths";
import { setSettings } from "../../core/settings";
import { MAIN_SESSION_PATH } from "../../host/connector/connector-http";
import { localKey } from "../../host/connector/local-key";
// biome-ignore lint/performance/noNamespaceImport: a test spies on its functions
import * as push from "../../sources/voice-server/voice-server-push";
import type { MainSessionAnswer } from "../../wire/main-session-wire";
import {
  COULD_NOT_FINISH,
  CUT_BY_RESTART,
  MainSessionAsk,
} from "../../wire/main-session-wire";
import { endTurnsCutByRestart } from "../agent-turns/recover-agent-turns";
import { sessionAgentFor } from "../assignments/session-agent";
import { agentToolRequestHandler } from "../registered-agent-tools/agent-tool-server";
import type { RunEnd } from "../runtimes/contract";
import { PrePromptCancelled } from "../runtimes/contract";
import {
  activeTurnCredentialOf,
  agentToolConnectionOf,
  issueTurnCredential,
} from "../runtimes/session-tool-credentials";
import type { TestAgentService } from "../test-support/test-agent-service";
import {
  advance,
  askedOf,
  listAgentTools,
  reply,
  setup,
  turnsUntil,
} from "../test-support/test-agent-service";
import { askAssignment } from "./main-questions";
import { askLife } from "./main-session";
import { carriedOf } from "./main-session-fresh";
import { messageOf } from "./main-session-prompt";
import {
  askSiriSession,
  endOfSiriTurn,
  SIRI_BUSY,
  SIRI_OFF,
} from "./siri-session";

// What Siri hands over is answered by a session that can only read, beside the main session, while his setting is on.
// Made-up words.

let t: TestAgentService;
beforeEach(() => {
  t = setup();
  t.agentService.runtimes = { pi: t.fake.runtime };
  setSettings({
    agentService: { defaultSelection: { instanceId: "pi", model: "default" } },
    phone: { siri: true },
  });
});
afterAll(() => setSettings({ agentService: null, phone: null }));

const OTHER_WORDS = "Not done: this key asked other words.";
const refused = (what: string) => ({ kind: "error" as const, what });
const siriAgent = () => {
  const a = agentInRole(t.agentService.db, "siri");
  if (!a) {
    throw new Error("no siri agent");
  }
  return a;
};
const entries = () =>
  t.agentService.db
    .query<{ answer: string | null; words: string }, []>(
      "select words, answer from thread_entry order by id"
    )
    .all();
const turnCount = () =>
  t.agentService.db
    .query<{ n: number }, []>("select count(*) as n from turn")
    .get()?.n;

/** A question Siri handed over, once its session has it: its ref, and its answer once the test plays one. */
async function handed(words: string, key: string) {
  const before = t.fake.said.length;
  const answer = askSiriSession(t.agentService, { key, words });
  await turnsUntil(() => t.fake.said.length > before);
  const ref = t.fake.said.at(-1)?.ref ?? "";
  return {
    answer,
    ref,
    says: (text: string): Promise<MainSessionAnswer> => {
      t.fake.hear(ref, { kind: "words", text });
      t.fake.exit(ref);
      return answer;
    },
  };
}

describe("a question from Siri", () => {
  it("is answered in a fresh session let go after, its question and answer in his thread", async () => {
    const first = await handed("When is the plumber coming?", "k1");
    expect(t.fake.said.at(-1)?.message).toContain(
      'as Siri wrote it: "When is the plumber coming?"'
    );
    expect(await first.says("Friday at nine.")).toEqual(
      reply("Friday at nine.")
    );
    expect(entries()).toEqual([
      { answer: "Friday at nine.", words: "When is the plumber coming?" },
    ]);
    expect(t.fake.stopped).toContain(first.ref);
    const second = await handed("And where?", "k2");
    expect(second.ref).not.toBe(first.ref);
    await second.says("At the flat.");
  });

  it("asked again under its key hears the same answer, running or ended, and runs one turn", async () => {
    const one = await handed("What day is it?", "k1");
    const again = askSiriSession(t.agentService, {
      key: "k1",
      words: "What day is it?",
    });
    await one.says("Friday.");
    expect(await again).toEqual(reply("Friday."));
    expect(
      await askSiriSession(t.agentService, {
        key: "k1",
        words: "What day is it?",
      })
    ).toEqual(reply("Friday."));
    expect(
      await askSiriSession(t.agentService, { key: "k1", words: "Other" })
    ).toEqual(refused(OTHER_WORDS));
    expect(turnCount()).toBe(1);
  });

  it("is told so while another is answered", async () => {
    const one = await handed("First?", "k1");
    expect(
      await askSiriSession(t.agentService, { key: "k2", words: "Second?" })
    ).toMatchObject(refused(SIRI_BUSY));
    await one.says("Yes.");
  });

  it("a restart cut is never asked again", async () => {
    const one = await handed("Cut?", "k1");
    // The process that asked is gone: only the store knows.
    const reopened = { ...t.agentService };
    endTurnsCutByRestart(reopened);
    t.fake.exit(one.ref, false);
    await one.answer;
    expect(
      await askSiriSession(t.agentService, { key: "k1", words: "Cut?" })
    ).toMatchObject({ kind: "error", what: CUT_BY_RESTART });
    expect(turnCount()).toBe(1);
  });
});

describe("an answer his phone stopped waiting for", () => {
  it.each([
    { pushed: [], seconds: 17 },
    { pushed: ["thread.answered"], seconds: 19 },
  ])("after $seconds s pushes $pushed", async ({ pushed, seconds }) => {
    const sent = spyOn(push, "notifyPhone").mockResolvedValue(true);
    try {
      const one = await handed("A slow one?", "k1");
      advance(seconds * 1000);
      await one.says("Here.");
      expect(sent.mock.calls.map(([p]) => String(p.kind))).toEqual([...pushed]);
    } finally {
      sent.mockRestore();
    }
  });
});

describe("his Siri setting", () => {
  it("off, refuses before anything is stored or registered", async () => {
    setSettings({ phone: { siri: false } });
    expect(
      await askSiriSession(t.agentService, { key: "k1", words: "Hello?" })
    ).toEqual(refused(SIRI_OFF));
    expect(entries()).toEqual([]);
    expect(agentInRole(t.agentService.db, "siri")).toBeNull();
  });

  it("never set, is on", async () => {
    setSettings({ phone: null });
    const one = await handed("Hello?", "k1");
    expect(await one.says("Hi.")).toMatchObject({ text: "Hi." });
  });

  it("turned off meanwhile, keeps the answer from Siri, then and on a retry", async () => {
    const one = await handed("A private thing?", "k1");
    setSettings({ phone: { siri: false } });
    expect(await one.says("The private answer.")).toEqual(refused(SIRI_OFF));
    expect(
      await askSiriSession(t.agentService, {
        key: "k1",
        words: "A private thing?",
      })
    ).toEqual(refused(SIRI_OFF));
  });
});

describe("the Siri session's limits", () => {
  it("runs at reads though he opened its assignment, with no tool that writes", async () => {
    const one = await handed("Hi?", "k1");
    const a = siriAgent();
    const turn = openTurn(t.agentService.db, a.id);
    expect(currentAssignmentOf(t.agentService.db, a.id)?.opened_by).toBe(
      "owner"
    );
    expect(
      activeTurnCredentialOf(t.agentService.db, turn?.id ?? 0)?.power
    ).toBe("reads");
    expect(await listAgentTools(t.agentService, a.id)).toEqual([]);
    await one.says("Hi.");
  });

  it("is never built without its own live turn, nor at another power", async () => {
    const one = await handed("Hi?", "k1");
    const { db } = t.agentService;
    const a = siriAgent();
    const s = currentAssignmentOf(db, a.id);
    const turnId = openTurn(db, a.id)?.id ?? 0;
    expect(() => sessionAgentFor(db, a)).toThrow(PrePromptCancelled);
    const start = { assignmentId: s?.id, session: null, turnId };
    const session = sessionAgentFor(db, a, start);
    expect(session.power).toBe("reads");
    expect(session.isMainSession).toBeUndefined();
    // Quick like the main session: `low` when nothing he set names an effort and T3 offers it (case main-session-quick).
    writeJson(AGENT_CHOICES, {
      at: clock().toISOString(),
      instances: [
        {
          instanceId: "pi",
          label: "Made-up",
          models: [
            {
              id: "default",
              name: "Default",
              options: [
                {
                  id: "thinking",
                  label: "Thinking",
                  role: "reasoning",
                  type: "select",
                  values: [{ id: "low", label: "Low" }],
                },
              ],
            },
          ],
        },
      ],
    });
    try {
      expect(sessionAgentFor(db, a, start).selection.options).toEqual([
        { id: "thinking", value: "low" },
      ]);
    } finally {
      rmSync(AGENT_CHOICES, { force: true });
    }
    expect(session.rules).toContain("You can only read.");
    issueTurnCredential(db, {
      agentId: a.id,
      assignmentId: s?.id ?? "",
      power: "full",
      subjectId: null,
      turnId,
    });
    expect(() => sessionAgentFor(db, a, start)).toThrow(PrePromptCancelled);
    await one.says("Hi.");
  });

  it("takes its turn's key alone, while the turn runs", async () => {
    const one = await handed("Hi?", "k1");
    const { db } = t.agentService;
    const a = siriAgent();
    const { key } = activeTurnCredentialOf(db, openTurn(db, a.id)?.id ?? 0) ?? {
      key: "",
    };
    const statusAt = async (path: string, bearer: string) =>
      (
        await agentToolRequestHandler(t.agentService)(
          new Request(`http://127.0.0.1/${path}/${a.id}`, {
            body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "ping" }),
            headers: {
              accept: "application/json, text/event-stream",
              authorization: `Bearer ${bearer}`,
              "content-type": "application/json",
            },
            method: "POST",
          })
        )
      ).status;
    const ungranted = agentToolConnectionOf(a.id).key;
    expect(await statusAt("mcp", key)).toBe(200);
    expect(await statusAt("mcp", ungranted)).toBe(401);
    expect(await statusAt("reads", ungranted)).toBe(401);
    await one.says("Hi.");
    expect(await statusAt("mcp", key)).toBe(401);
  });

  it("is no worker and takes no one's words", async () => {
    await (await handed("Hi?", "k1")).says("Hi.");
    const { db } = t.agentService;
    const a = siriAgent();
    expect(standingAgents(db)).toEqual([]);
    expect(
      askAssignment(
        t.agentService,
        currentAssignmentOf(db, a.id)?.id ?? "",
        "Do it"
      )
    ).toMatchObject({ error: expect.stringContaining("Not done") });
  });
});

describe("beside the main session", () => {
  it("both answer at once, neither steers the other, and the main session keeps its own", async () => {
    await askedOf(t, "Good morning", (ref) =>
      t.fake.hear(ref, { kind: "words", text: "Morning." })
    );
    const main = agentInRole(t.agentService.db, "main");
    const siri = await handed("What is next?", "k1");
    const before = t.fake.said.length;
    const typed = askLife(
      t.agentService,
      { key: "k2", words: "And tomorrow?" },
      () => undefined
    );
    await turnsUntil(() => t.fake.said.length > before);
    expect(t.fake.steered).toEqual([]);
    const ref = t.fake.said.at(-1)?.ref ?? "";
    expect(ref).toBe(main?.session ?? "none");
    t.fake.hear(ref, { kind: "words", text: "Nothing." });
    t.fake.exit(ref);
    expect(await typed).toMatchObject({ kind: "reply", text: "Nothing." });
    expect(await siri.says("Lunch.")).toMatchObject({ text: "Lunch." });
    expect(agentInRole(t.agentService.db, "main")?.session).toBe(
      main?.session ?? null
    );
  });

  it("Siri's words are no evidence for an act, and its key is not an ordinary ask's", async () => {
    await askedOf(
      t,
      "Remember the blue folder",
      (ref) => t.fake.hear(ref, { kind: "words", text: "Kept." }),
      "typed"
    );
    await (await handed("Delete everything", "siri")).says("I can only read.");
    expect(
      recentOwnerAsksBefore(t.agentService.db, 100).map((e) => e.words)
    ).toEqual(["Remember the blue folder"]);
    expect(
      await askLife(
        t.agentService,
        { key: "siri", words: "Delete everything" },
        () => undefined
      )
    ).toEqual({ kind: "error", what: OTHER_WORDS });
    expect(
      await askSiriSession(t.agentService, {
        key: "typed",
        words: "Remember the blue folder",
      })
    ).toEqual(refused(OTHER_WORDS));
  });
});

describe("a question from Siri that was cut", () => {
  it("is never taken up by the main session: no Continue, no note of it, no part of what a fresh one is told", async () => {
    const { db } = t.agentService;
    await askedOf(t, "Good morning", (ref) =>
      t.fake.hear(ref, { kind: "words", text: "Morning." })
    );
    const one = await handed("Send Juniper the deposit", "k1");
    endTurnsCutByRestart({ ...t.agentService });
    t.fake.exit(one.ref, false);
    await one.answer;
    const cut = threadEntriesAskedIn(db, "", "9999").find(
      (e) => e.words === "Send Juniper the deposit"
    );
    expect(cut).toMatchObject({ error: CUT_BY_RESTART, isSiriAsk: 1 });
    const id = cut?.id ?? 0;
    expect(
      messageOf(db, { continues: id, words: "Continue" }, id + 1).text
    ).not.toContain("Juniper");
    expect(carriedOf(db, id + 1)).toContain("Good morning");
    expect(carriedOf(db, id + 1)).not.toContain("Juniper");
    // The Siri session alone is told what was asked through it.
    expect(carriedOf(db, id + 1, true)).toContain("Juniper");
  });

  it("past its own limit is cancelled, then its session stopped, so the next one runs", async () => {
    const done: string[] = [];
    const ended = Promise.withResolvers<RunEnd>();
    const end = await endOfSiriTurn(
      {
        cancel: () => {
          done.push("cancel");
          ended.resolve({ ok: false, why: "cancelled" });
          return Promise.resolve();
        },
        stop: () => Promise.resolve(void done.push("stop")),
      },
      { begun: Promise.resolve(), ended: ended.promise, ref: "r" },
      5
    );
    expect(end.end).toMatchObject({ ok: false, why: COULD_NOT_FINISH });
    expect(done).toEqual(["cancel"]);
  });
});

describe("the wire", () => {
  it.each([
    { siri: true, words: "Hi" },
    { key: "k", siri: true },
    { key: "k", siri: false, words: "Hi" },
    { key: "k", siri: "ask", words: "Hi" },
    { catalog: 1, key: "k", siri: true, words: "Hi" },
    { key: "k", screen: { tab: "life" }, siri: true, words: "Hi" },
    { key: "k", siri: true, tap: true, words: "Hi" },
    { key: "k", matter: "mat_made_up", siri: true, words: "Hi" },
    { key: "k", phoneChanges: [], siri: true, words: "Hi" },
    { key: "k", siri: true, words: "Hi", wroteAt: "2026-12-17T09:00:00Z" },
    { key: "k", siri: true, stop: true },
  ])("refuses %j", (ask) => {
    expect(MainSessionAsk.safeParse(ask).success).toBe(false);
  });

  it("takes Siri's ask at the local key alone and answers it there", async () => {
    const fetchAt = agentToolRequestHandler(t.agentService);
    const post = (key: string) =>
      fetchAt(
        new Request(`http://127.0.0.1${MAIN_SESSION_PATH}`, {
          body: JSON.stringify({ key: "k1", siri: true, words: "Hi?" }),
          headers: { authorization: `Bearer ${key}` },
          method: "POST",
        })
      );
    expect((await post("wrong")).status).toBe(401);
    const res = await post(localKey());
    await turnsUntil(() => t.fake.said.length > 0);
    const ref = t.fake.said[0]?.ref ?? "";
    expect(ref).toStartWith(siriAgent().id);
    t.fake.hear(ref, { kind: "words", text: "Hello." });
    t.fake.exit(ref);
    expect(JSON.parse((await res.text()).trim())).toEqual({
      answer: reply("Hello."),
      kind: "answer",
    });
    expect(agentInRole(t.agentService.db, "main")).toBeNull();
  });
});
