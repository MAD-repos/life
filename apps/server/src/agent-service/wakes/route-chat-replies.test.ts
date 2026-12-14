import { describe, expect, it, onTestFinished, spyOn } from "bun:test";
import { clock, HOUR, MIN } from "../../core/clock";
import {
  readSettings,
  SETTINGS,
  setSettings,
  writeSettings,
} from "../../core/settings";
import { SENT_BACK } from "../../events/events";
import { chatReadDepsNow } from "../../host/messaging/chat-fold";
import { OWNER_REQUESTS_VERSION } from "../../memory/owner-requests/submitted-request-events";
import { fakeMessaging } from "../../test-data/messaging-fake";
import { replyOfTurn } from "../owner-requests/chat-replies";
import { advance, on, setup } from "../test-support/test-agent-service";
import { pollMessages, readPeopleOnce } from "./agent-service-polls";
import { steerRunningTurns } from "./steer-running-turns";
import { wakeDue } from "./wake-due";

const CHAT = "Workshop";
const ask = {
  draft: { channel: "whatsapp", to: CHAT, text: "Tomorrow works." },
} as const;
const replyId = (id: string): string => `reply:msg:whatsapp|${id}`;
const SETTLED: number = HOUR / 2;
type Fixture = ReturnType<typeof setup> & {
  enable: (isOn: boolean) => void;
  id: string;
  incoming: (isMine?: boolean) => string;
  poll: () => Promise<void>;
};

const installChats = (): ReturnType<typeof fakeMessaging> => {
  const { sources } = chatReadDepsNow;
  onTestFinished(() => {
    chatReadDepsNow.sources = sources;
  });
  const chat = fakeMessaging([
    { chat: CHAT, isGroup: true, members: ["member"] },
  ]);
  chatReadDepsNow.sources = (): ReturnType<typeof sources> => [
    { label: "WhatsApp", name: "whatsapp", messaging: chat.reads },
  ];
  return chat;
};

const start = async (): Promise<Fixture> => {
  const s = setup();
  const before = readSettings().messaging;
  onTestFinished(() => setSettings({ messaging: before }));
  const enable = (isOn: boolean): void =>
    setSettings({ messaging: { ...before, agentReplies: isOn } });
  enable(true);
  const chat = installChats();
  const id = await s.waiting(HOUR + HOUR);
  const poll = async (): Promise<void> => {
    await pollMessages(s.agentService, readPeopleOnce());
  };
  await poll();
  return {
    ...s,
    id,
    enable,
    poll,
    incoming: (isMine = false): string => {
      advance(MIN);
      const key = s.write(CHAT);
      chat.add(CHAT, {
        at: clock().toISOString(),
        id: key,
        fromMe: isMine,
        text: "Private detail",
      });
      return key;
    },
  };
};

const wake = async (s: Fixture): Promise<void> => {
  advance(SETTLED);
  await wakeDue(s.agentService);
};
const origin = (s: Fixture): ReturnType<typeof replyOfTurn> =>
  replyOfTurn(s.agentService.db, on(s.agentService, s.id), ask);
const queueOne = async (s: Fixture): Promise<string> => {
  const id = s.incoming();
  await s.poll();
  return id;
};

describe("agent-reply-routing", () => {
  it("one group lead without chat words, only once handed", async () => {
    const s = await start();
    const first = s.incoming();
    const last = await queueOne(s);
    expect(s.eventRow(s.id, replyId(first))).toBeNull();
    expect(s.eventRow(s.id, replyId(last))?.handed).toBe(0);
    expect(await origin(s)).toBeUndefined();
    await wake(s);
    const packet = s.fake.said.at(-1)?.message;
    expect(packet).toContain("focused discussion");
    expect(packet).not.toContain("Private detail");
  });
  it("a worker can only draft while the group still needs a reply", async () => {
    const s = await start();
    const last = await queueOne(s);
    await wake(s);
    expect(await origin(s)).toMatchObject({ trigger: `msg:whatsapp|${last}` });
    s.incoming(true);
    await expect(origin(s)).rejects.toThrow("no longer");
  });
  it("respects explicit waits and ignores stale messages", async () => {
    const s = await start();
    const old = s.incoming();
    advance(HOUR);
    await s.poll();
    const watched = s.write();
    await s.poll();
    expect(s.eventRow(s.id, replyId(old))).toBeNull();
    expect(s.eventRow(s.id, replyId(watched))).toBeNull();
    expect(s.eventRow(s.id, watched)).not.toBeNull();
  });
});

describe("before the worker acts", () => {
  it.each([true, false])(
    "a reply or paused drafting cancels queued work (answered %s)",
    async (isAnswered) => {
      const s = await start();
      const id = await queueOne(s);
      if (isAnswered) {
        s.incoming(true);
      } else {
        s.enable(false);
      }
      await wake(s);
      expect(s.eventRow(s.id, replyId(id))?.consumed_at).toBeTruthy();
      expect(s.turns(s.id)).toHaveLength(1);
    }
  );
  it("mid-turn arrivals use the latest steer and cannot cross chats", async () => {
    const s = await start();
    s.write();
    await s.poll();
    await wake(s);
    const key = await queueOne(s);
    await steerRunningTurns(s.agentService);
    expect(s.fake.steered.at(-1)?.text).toContain("focused discussion");
    expect(await origin(s)).toStrictEqual({
      trigger: `msg:whatsapp|${key}`,
      startedAt: clock().toISOString(),
    });
    await expect(
      replyOfTurn(s.agentService.db, on(s.agentService, s.id), {
        draft: { ...ask.draft, to: "Wrong" },
      })
    ).rejects.toThrow("exact channel");
  });
});

const onlyRequestedWork = (since: string): void => {
  const before = readSettings();
  onTestFinished(() => writeSettings(SETTINGS, before));
  setSettings({
    agentService: { ...before.agentService, requestedWorkSince: since },
  });
};

describe("requested work with agent replies enabled", () => {
  it("a queued automatic reply cannot wake a worker with a current wait", async () => {
    const s = await start();
    const key = await queueOne(s);
    expect(s.eventRow(s.id, replyId(key))?.handed).toBe(0);
    onlyRequestedWork(new Date(clock().getTime() - HOUR).toISOString());
    await wake(s);
    expect(s.turns(s.id)).toHaveLength(1);
    expect(s.eventRow(s.id, replyId(key))?.handed).toBe(0);
  });

  it("a current wait admits only its matches and never seeds a standalone reply", async () => {
    const s = await start();
    onlyRequestedWork(new Date(clock().getTime() - HOUR).toISOString());
    const watched = s.write();
    const unrelated = await queueOne(s);
    expect(s.eventRow(s.id, watched)).not.toBeNull();
    expect(s.eventRow(s.id, replyId(unrelated))).toBeNull();
  });

  it("switching to requested work stops an automatic draft already in progress", async () => {
    const s = await start();
    const key = await queueOne(s);
    await wake(s);
    expect(await origin(s)).toMatchObject({ trigger: `msg:whatsapp|${key}` });
    onlyRequestedWork(clock().toISOString());
    await expect(origin(s)).rejects.toThrow("no longer");
  });
});

const returnedTurn = async (
  s: Fixture
): Promise<{ trigger: string; startedAt: string; refs: string[] }> => {
  const trigger = `msg:whatsapp|${await queueOne(s)}`;
  await wake(s);
  const startedAt = clock().toISOString();
  const id = "dec_123456789abc";
  const refs = ["msg:whatsapp|earlier"];
  const events = spyOn(
    await import("../../agent-service-reads/agent-reads"),
    "handedEvents"
  ).mockReturnValue([
    { name: SENT_BACK, payload: JSON.stringify({ id }), startedAt },
  ]);
  const request = spyOn(
    await import("../../memory/owner-requests/submitted-requests"),
    "readSubmittedRequestById"
  ).mockReturnValue({
    id,
    at: startedAt,
    asker: "agent_service",
    kind: "asked",
    schemaVersion: OWNER_REQUESTS_VERSION,
    context: "Reply",
    deadline: startedAt,
    links: [],
    onSilence: "wait",
    options: [],
    question: "Send?",
    title: "Reply",
    state: "withdrawn",
    draft: { ...ask.draft, chat: CHAT, to: "Mali" },
    proactiveReply: { trigger, refs, digest: "synthetic" },
  });
  onTestFinished(() => {
    events.mockRestore();
    request.mockRestore();
  });
  return { trigger, startedAt, refs };
};

describe("a returned automatic reply", () => {
  it("keeps its evidence and respects a pause even when addressed by name", async () => {
    const s = await start();
    const evidence = await returnedTurn(s);
    const byName = (to = "Mali"): ReturnType<typeof replyOfTurn> =>
      replyOfTurn(s.agentService.db, on(s.agentService, s.id), {
        draft: { ...ask.draft, to },
      });
    expect(await origin(s)).toStrictEqual(evidence);
    expect(await byName()).toStrictEqual(evidence);
    await expect(byName("Other alias")).rejects.toThrow("exact channel");
    onlyRequestedWork(evidence.startedAt);
    await expect(byName()).rejects.toThrow("paused");
  });
});
