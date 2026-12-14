import { describe, expect, it, onTestFinished, spyOn } from "bun:test";
import { rm } from "node:fs/promises";
import { runtimeFallbackOf } from "../../agent-service-reads/move-read";
import { clock, HOUR, MIN } from "../../core/clock";
import { appendJsonl } from "../../core/jsonl";
import {
  readSettings,
  SETTINGS,
  setSettings,
  writeSettings,
} from "../../core/settings";
import {
  MAIN_QUESTION,
  OWNER_REQUEST_REVISION_ASKED,
  SENT_BACK,
} from "../../events/events";
import { chatReadDepsNow } from "../../host/messaging/chat-fold";
import { changeLocalChatState } from "../../host/messaging/chat-marks";
import {
  pushNewRequestsForOwner,
  SEEN,
} from "../../host/owner-requests/owner-request-push";
import { appendOwnerInstruction } from "../../memory/ledger/apply-instruction";
import { INSTRUCTIONS } from "../../memory/ledger/instructions";
import {
  deliveryOf,
  recordDelivered,
} from "../../memory/owner-requests/owner-request-delivery";
import { askedOrPreviewOf } from "../../memory/owner-requests/owner-request-preview";
import { askRevision } from "../../memory/owner-requests/owner-request-revision";
import {
  OWNER_REQUESTS,
  OWNER_REQUESTS_VERSION,
  SubmittedRequestDetails,
} from "../../memory/owner-requests/submitted-request-events";
import { readSubmittedRequestById } from "../../memory/owner-requests/submitted-requests";
import { fakeMessaging } from "../../test-data/messaging-fake";
import { readAgentTurnContext } from "../assignments/agent-packet";
import { replyOfTurn } from "../owner-requests/chat-replies";
import { checkPendingOwnerRequests } from "../owner-requests/gate";
import { submitAgentRequest } from "../owner-requests/owner-request-asks";
import { queue } from "../store/agent-service-writes";
import { fakeRuntime } from "../test-support/fake-runtime";
import {
  advance,
  ahead,
  on,
  seeding,
  setup,
} from "../test-support/test-agent-service";
import { pollMessages, readPeopleOnce } from "./agent-service-polls";
import { steerRunningTurns } from "./steer-running-turns";
import { wakeDue } from "./wake-due";

const CHAT = "Workshop";
const DIGEST_LENGTH = 64;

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
const origin = (
  s: Fixture,
  to: string = CHAT
): ReturnType<typeof replyOfTurn> =>
  replyOfTurn(s.agentService.db, on(s.agentService, s.id), {
    channel: "whatsapp",
    chat: to,
  });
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

const startBusy = async (): Promise<Fixture> => {
  const s = await start();
  s.write();
  await s.poll();
  await wake(s);
  return s;
};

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
    const s = await startBusy();
    const key = await queueOne(s);
    await steerRunningTurns(s.agentService);
    expect(s.fake.steered.at(-1)?.text).toContain("focused discussion");
    expect(await origin(s)).toStrictEqual({
      trigger: `msg:whatsapp|${key}`,
      startedAt: clock().toISOString(),
    });
    expect(await origin(s, "Test Ana")).toBeUndefined();
    await expect(origin(s, "Wrong")).rejects.toThrow("exact channel");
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
  s: Fixture,
  hasOtherLead = false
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
    ...(hasOtherLead
      ? [
          {
            name: "chat.unanswered",
            startedAt,
            payload: JSON.stringify({
              source: "whatsapp",
              chat: "Elsewhere",
              id: "m2",
              at: startedAt,
              person: "person:other",
            }),
          },
        ]
      : []),
  ]);
  onTestFinished(() => events.mockRestore());
  await mockReturn(id, trigger, startedAt, refs);
  return { trigger, startedAt, refs };
};

const proposal = (
  id: string,
  trigger: string,
  startedAt: string,
  refs: string[]
): SubmittedRequestDetails => ({
  id,
  at: startedAt,
  asker: "agent_service",
  kind: "asked",
  schemaVersion: OWNER_REQUESTS_VERSION,
  context: "Reply",
  deadline: ahead(HOUR + HOUR),
  links: [],
  onSilence: JSON.parse("null"),
  options: [
    { id: "send", label: "Send", outgoing: true },
    { id: "skip", label: "Skip" },
  ],
  question: "Send?",
  title: "Reply",
  draft: {
    channel: "whatsapp",
    text: "Tomorrow works.",
    chat: CHAT,
    to: "Mali",
  },
  proactiveReply: { trigger, refs, digest: "0".repeat(DIGEST_LENGTH) },
});
const mockReturn = async (
  id: string,
  trigger: string,
  startedAt: string,
  refs: string[]
): Promise<void> => {
  const request = spyOn(
    await import("../../memory/owner-requests/submitted-requests"),
    "readSubmittedRequestById"
  ).mockReturnValue({
    ...proposal(id, trigger, startedAt, refs),
    state: "sent_back",
  });
  onTestFinished(() => request.mockRestore());
};

const queueReturn = async (
  s: Fixture,
  original = "original"
): Promise<string> => {
  const id = "dec_123456789abc";
  const eventId = "queued-return";
  await mockReturn(id, `msg:whatsapp|${original}`, clock().toISOString(), []);
  queue(s.agentService.db, SENT_BACK, [
    { assignment: on(s.agentService, s.id).id, eventId, payload: { id } },
  ]);
  return eventId;
};

const deliverProposal = (
  s: Fixture,
  id: string
): { prior: SubmittedRequestDetails; trigger: string } => {
  const trigger = `msg:whatsapp|${s.incoming()}`;
  const prior = proposal(id, trigger, clock().toISOString(), []);
  onTestFinished(() => rm(OWNER_REQUESTS, { force: true }));
  appendJsonl(OWNER_REQUESTS, SubmittedRequestDetails, [prior]);
  recordDelivered(prior.id, { verdict: "deliver" });
  return { prior, trigger };
};

describe("agent-reply-routing: returns queued before opt-out", () => {
  it("keeps the owner's explicit revision of a delivered draft after opt-out", async () => {
    const s = await start();
    const { prior, trigger } = deliverProposal(s, "dec_998877665544");
    s.enable(false);
    const words = "Make it shorter";
    askRevision(prior.id, words);
    const assignment = on(s.agentService, s.id);
    queue(s.agentService.db, OWNER_REQUEST_REVISION_ASKED, [
      {
        assignment: assignment.id,
        eventId: "change",
        payload: { id: prior.id, revision: { at: ahead(0), words } },
      },
    ]);
    await wake(s);
    expect(
      await replyOfTurn(s.agentService.db, assignment, prior.draft, prior.id)
    ).toMatchObject({ trigger, startedAt: clock().toISOString() });
  });

  it("does not wake an idle worker to reassess a draft", async () => {
    const s = await start();
    const id = await queueReturn(s);
    s.enable(false);
    await wake(s);
    expect(s.turns(s.id)).toHaveLength(1);
    expect(s.eventRow(s.id, id)?.consumed_at).toBeTruthy();
  });

  it("does not steer a busy worker or lose an explicit wait", async () => {
    const s = await startBusy();
    const id = await queueReturn(s);
    s.enable(false);
    const watched = s.write();
    await s.poll();
    await steerRunningTurns(s.agentService);
    expect(s.fake.steered.at(-1)?.text).toContain(watched);
    expect(s.fake.steered.at(-1)?.text).not.toContain(SENT_BACK);
    expect(s.eventRow(s.id, id)?.consumed_at).toBeTruthy();
  });
});

const archiveChat = (): void => {
  const setArchived = (isArchived: boolean): void => {
    changeLocalChatState(
      { chats: [{ chat: "chat:whatsapp|Workshop" }], archived: isArchived },
      { from: "typed", said: "Archive" }
    );
  };
  onTestFinished(() => setArchived(false));
  setArchived(true);
};

describe("agent-reply-routing: eligibility can change during a return", () => {
  it("keeps a fresh lead when the prior proposal still holds the chat at poll time", async () => {
    const s = await start();
    const { prior } = deliverProposal(s, "dec_123456789abc");
    expect(readSubmittedRequestById(prior.id)?.state).toBe("open");
    const latest = await queueOne(s);
    expect(s.eventRow(s.id, replyId(latest))?.handed).toBe(0);
    expect(readSubmittedRequestById(prior.id)?.state).toBe("sent_back");
  });
  it("drops a return taken over by a watch", async () => {
    const s = await start();
    const id = await queueReturn(s, s.incoming());
    seeding(s.agentService.db).run(
      "update assignment set wait_events = ? where agent_id = ?",
      [JSON.stringify([{ chat: CHAT }]), s.id]
    );
    await wake(s);
    expect(s.eventRow(s.id, id)?.consumed_at).toBeTruthy();
    expect(s.turns(s.id)).toHaveLength(1);
  });
  it("hands a current returned draft to the original worker", async () => {
    const s = await start();
    const original = s.incoming();
    await queueReturn(s, original);
    await wake(s);
    expect(s.fake.said.at(-1)?.message).toContain(SENT_BACK);
    expect(await origin(s)).toMatchObject({
      trigger: `msg:whatsapp|${original}`,
    });
  });
  it("drops an automatic return if the chat was archived before wake", async () => {
    const s = await start();
    const event = await queueReturn(s, s.incoming());
    archiveChat();
    await wake(s);
    expect(s.eventRow(s.id, event)?.consumed_at).toBeTruthy();
    expect(s.turns(s.id)).toHaveLength(1);
  });
  it("an archived chat cannot receive a replacement after dispatch", async () => {
    const s = await start();
    await returnedTurn(s);
    archiveChat();
    await expect(origin(s)).rejects.toThrow("no longer");
  });
});

describe("a returned automatic reply", () => {
  it("keeps the returned evidence alongside a lead from a different chat", async () => {
    const s = await start();
    const evidence = await returnedTurn(s, true);
    expect(await origin(s)).toStrictEqual(evidence);
    await expect(origin(s, "Wrong")).rejects.toThrow("exact channel");
  });
  it("keeps its evidence and respects a pause at the resolved room", async () => {
    const s = await start();
    const evidence = await returnedTurn(s);
    expect(await origin(s)).toStrictEqual(evidence);
    await expect(origin(s, "Mali")).rejects.toThrow("exact channel");
    await expect(origin(s, "Other alias")).rejects.toThrow("exact channel");
    onlyRequestedWork(evidence.startedAt);
    await expect(origin(s)).rejects.toThrow("paused");
  });
});

describe("resolved draft ownership", () => {
  it("a name resolving to the paused lead cannot borrow unrelated owner input", async () => {
    const s = await start();
    const id = await queueOne(s);
    await wake(s);
    const startedAt = clock().toISOString();
    using events = spyOn(
      await import("../../agent-service-reads/agent-reads"),
      "handedEvents"
    ).mockReturnValue([
      { name: MAIN_QUESTION, payload: "{}", startedAt },
      {
        name: "chat.unanswered",
        startedAt,
        payload: JSON.stringify({
          id,
          at: startedAt,
          source: "whatsapp",
          chat: CHAT,
          person: "person:worker",
        }),
      },
    ]);
    using resolve = spyOn(
      await import("../../memory/owner-requests/draft-ask"),
      "resolveDraft"
    ).mockResolvedValue({
      channel: "whatsapp",
      to: "Other name",
      chat: CHAT,
      text: "Tomorrow works.",
    });
    onlyRequestedWork(startedAt);
    await expect(submitByName(s)).rejects.toThrow("no longer");
    expect([events.mock.calls.length, resolve.mock.calls.length]).toStrictEqual(
      [1, 1]
    );
  });
});

const submitByName = (s: Fixture): ReturnType<typeof submitAgentRequest> =>
  submitAgentRequest(s.agentService, on(s.agentService, s.id), {
    ask: "Reply",
    context: "Discussed in chat",
    deadline: ahead(HOUR + HOUR),
    draft: {
      channel: "whatsapp",
      to: "Friendly name",
      styleDigest: "none",
      text: "Tomorrow works.",
    },
    options: [
      { id: "send", label: "Send", outgoing: true },
      { id: "skip", label: "Skip" },
    ],
    question: "Send this?",
    title: "Reply",
    recommended: "send",
  });

const askQuestion = (
  s: Fixture,
  seen?: string | null
): ReturnType<typeof submitAgentRequest> =>
  submitAgentRequest(
    s.agentService,
    on(s.agentService, s.id),
    {
      ask: "Choose a day",
      context: "A date is missing.",
      deadline: ahead(HOUR),
      question: "Can you make Friday?",
      title: "Dinner date",
      recommended: "yes",
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
    },
    seen
  );

describe("agent-reply-routing: a clarification without a draft", () => {
  it("respects a pause on preview and on submission after preview", async () => {
    const s = await start();
    await queueOne(s);
    await wake(s);
    const preview = await askedOrPreviewOf(askQuestion(s, JSON.parse("null")));
    if (!("previewed" in preview)) {
      throw new Error("Expected preview");
    }
    onlyRequestedWork(clock().toISOString());
    await expect(askQuestion(s, JSON.parse("null"))).rejects.toThrow(
      "no longer"
    );
    await expect(askQuestion(s, preview.previewed)).rejects.toThrow(
      "no longer"
    );
  });
  it("applies a new channel instruction even on an owner-opened assignment", async () => {
    const s = await start();
    await queueOne(s);
    await wake(s);
    onTestFinished(() => rm(INSTRUCTIONS, { force: true }));
    appendOwnerInstruction({
      effect: "out",
      scope: "channel:whatsapp",
      said: "Leave WhatsApp alone",
      text: "No automatic requests here.",
    });
    await expect(askQuestion(s)).rejects.toThrow("no longer");
  });
  it("respects a newly archived conversation on a returned lead", async () => {
    const s = await start();
    await returnedTurn(s);
    archiveChat();
    await expect(askQuestion(s)).rejects.toThrow("no longer");
  });
  it("keeps an independent question in a mixed turn", async () => {
    const s = await startBusy();
    await queueOne(s);
    await steerRunningTurns(s.agentService);
    s.enable(false);
    expect((await askQuestion(s)).id).toBeTruthy();
  });
});

const withProvider = async (runtime: "pi" | "claude"): Promise<Fixture> => {
  const s = await start();
  const claude = fakeRuntime();
  claude.blocked = "Unavailable";
  s.agentService.runtimes.claude = claude.runtime;
  s.agentService.runtimes.pi = s.fake.runtime;
  seeding(s.agentService.db).run(
    "update agent set session = null, runtime = ? where id = ?",
    [runtime, s.id]
  );
  return s;
};

describe("agent-reply-routing: use only the selected runtime", () => {
  it("a switch to fallback drops a queued lead but preserves an explicit wait", async () => {
    const s = await withProvider("claude");
    const watched = s.write();
    const key = await queueOne(s);
    await wake(s);
    expect(runtimeFallbackOf(s.agentService.db, s.id)).toBe("claude");
    expect(s.fake.said.at(-1)?.message).toContain(watched);
    expect(s.fake.said.at(-1)?.message).not.toContain(key);
    expect(s.eventRow(s.id, replyId(key))?.consumed_at).toBeTruthy();
    expect(s.eventRow(s.id, replyId(await queueOne(s)))).toBeNull();
  });
  it("a returned draft cannot enter the fallback context or steer it", async () => {
    const s = await withProvider("claude");
    s.write();
    await s.poll();
    await wake(s);
    const event = await queueReturn(s, s.incoming());
    const packet = await readAgentTurnContext(
      s.agentService,
      on(s.agentService, s.id),
      false
    );
    expect(packet).not.toContain(SENT_BACK);
    await steerRunningTurns(s.agentService);
    expect(s.eventRow(s.id, event)?.consumed_at).toBeTruthy();
    expect(s.fake.steered).toHaveLength(0);
  });
  it("allows an explicitly selected built-in runtime", async () => {
    const s = await withProvider("pi");
    const key = await queueOne(s);
    await wake(s);
    expect(s.fake.said.at(-1)?.message).toContain(key);
    expect(await origin(s)).toMatchObject({ trigger: `msg:whatsapp|${key}` });
  });
});

const waitingProposal = async (s: Fixture): Promise<string> => {
  await rm(OWNER_REQUESTS, { force: true });
  const id = "dec_987654321012";
  const prior = proposal(
    id,
    `msg:whatsapp|${s.incoming()}`,
    clock().toISOString(),
    []
  );
  onTestFinished(() => rm(OWNER_REQUESTS, { force: true }));
  appendJsonl(OWNER_REQUESTS, SubmittedRequestDetails, [
    { ...prior, ask: "Reply", agent: s.id },
  ]);
  const moment = spyOn(
    await import("../../host/owner-requests/owner-state"),
    "ownerMomentNow"
  ).mockResolvedValue({ line: "Available" });
  onTestFinished(() => moment.mockRestore());
  const valid = spyOn(
    await import("../../memory/owner-requests/proactive-reply"),
    "isReplyVisible"
  ).mockReturnValue(true);
  onTestFinished(() => valid.mockRestore());
  return id;
};

const archivePending = (id: string, isHeld: boolean): void => {
  if (isHeld) {
    recordDelivered(id, { verdict: "hold", until: ahead(MIN) });
  }
  archiveChat();
  advance(SETTLED);
};

describe("agent-reply-routing: delivery needs a current chat", () => {
  it.each([false, true])(
    "archive prevents first presentation even after timeout (held %s)",
    async (held) => {
      const s = await start();
      const id = await waitingProposal(s);
      archivePending(id, held);
      using gate = spyOn(
        await import("../../memory/runs/run"),
        "begin"
      ).mockRejectedValue(new Error("offline"));
      const current = readSubmittedRequestById(id);
      expect(current && deliveryOf(current).state).toBe("pending");
      await checkPendingOwnerRequests(s.agentService);
      expect(gate).not.toHaveBeenCalledWith("agent-service-gate", "instant", {
        requestForOwner: id,
      });
      expect(readSubmittedRequestById(id)?.state).toBe("sent_back");
    }
  );
  it("delivers a still eligible reply when a long hold ends", async () => {
    const s = await start();
    const id = await waitingProposal(s);
    recordDelivered(id, { verdict: "hold", until: ahead(HOUR) });
    advance(HOUR + MIN);
    await checkPendingOwnerRequests(s.agentService);
    expect(readSubmittedRequestById(id)?.delivered?.verdict).toBe("deliver");
  });
  it("checks archive again when the gate call fails", async () => {
    const s = await start();
    const id = await waitingProposal(s);
    using gate = spyOn(
      await import("../../memory/runs/run"),
      "begin"
    ).mockImplementation(() => {
      archiveChat();
      return Promise.reject(new Error("offline"));
    });
    await checkPendingOwnerRequests(s.agentService);
    expect(gate).toHaveBeenCalledWith("agent-service-gate", "instant", {
      requestForOwner: id,
    });
    expect(readSubmittedRequestById(id)?.state).toBe("sent_back");
  });
});

const deliveredForPush = async (s: Fixture): Promise<string> => {
  const current = spyOn(
    await import("../../memory/owner-requests/proactive-reply"),
    "isReplyCurrent"
  ).mockReturnValue(true);
  onTestFinished(() => current.mockRestore());
  onTestFinished(() => rm(SEEN, { force: true }));
  await pushNewRequestsForOwner();
  const id = await waitingProposal(s);
  recordDelivered(id, { verdict: "deliver" });
  return id;
};

describe("agent-reply-routing: push rechecks the chat", () => {
  it.each([true, false])(
    "keeps delivered requests and only pushes unarchived ones (archived %s)",
    async (archived) => {
      const s = await start();
      using push = spyOn(
        await import("../../sources/voice-server/voice-server-push"),
        "notifyPhone"
      ).mockResolvedValue(true);
      const id = await deliveredForPush(s);
      if (archived) {
        archiveChat();
      }
      await pushNewRequestsForOwner();
      expect(readSubmittedRequestById(id)?.state).toBe("open");
      expect(push).toHaveBeenCalledTimes(archived ? 0 : 1);
    }
  );
});
