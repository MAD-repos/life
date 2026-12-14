import { describe, expect, it, spyOn } from "bun:test";
import { rm } from "node:fs/promises";
import { clock, DAY, MIN } from "../../core/clock";
import { OWNER_ASKER } from "../../core/life-names";
import type { MessageAt } from "../../sources/shared/contract";
import { draftSourceLine, source } from "../../test-data/draft-sources";
import { fakeMessaging } from "../../test-data/messaging-fake";
import { answerSubmittedRequest } from "./answer-submitted-request";
import { openCardsByChat } from "./draft-contest";
import { editDraftByHand } from "./hand-edit";
import { isVisibleToOwner, recordDelivered } from "./owner-request-delivery";
import { isReplyCurrent } from "./proactive-reply";
import type { AgentChecks } from "./submit-owner-request";
import { submitOwnerRequest } from "./submit-owner-request";
import {
  OWNER_REQUESTS,
  SubmittedRequestEvent,
} from "./submitted-request-events";
import { isDroppedOf } from "./submitted-request-state";
import { agentQuestionVersionOf } from "./submitted-request-summary";
import {
  agentQuestionsNow,
  readSubmittedRequestById,
  readSubmittedRequestsForRefs,
} from "./submitted-requests";

const NOW = clock();
const trigger = "msg:telegram|room:1";

const checkAgent = async (): Promise<AgentChecks> => ({
  proactiveReply: { trigger, startedAt: NOW.toISOString() },
});
const card = {
  agent: "agt_0123456789ab",
  ask: "Reply about Friday",
  context: "[The change](life:msg:telegram|other:1)",
  deadline: new Date(NOW.getTime() + DAY).toISOString(),
  draft: {
    channel: "telegram",
    styleDigest: "none",
    text: "Friday works.",
    to: "room",
  },
  options: [
    { id: "send", label: "Send", outgoing: true },
    { id: "skip", label: "Skip" },
  ],
  question: "Confirm Friday?",
  title: "Dinner",
};
const ask = (
  agent = card.agent,
  chat = "room",
  seen?: string,
  onSilence?: string
): ReturnType<typeof submitOwnerRequest> =>
  submitOwnerRequest(
    "agent_service",
    { ...card, agent, onSilence },
    NOW,
    async () => ({ ...card.draft, chat }),
    { checkAgent, seen }
  );
const other = "agt_123456789abc";
const setup = async (
  afterSend?: () => void
): Promise<ReturnType<typeof fakeMessaging> & Disposable> => {
  await rm(OWNER_REQUESTS, { force: true });
  const chats = fakeMessaging([]);
  const rows = ["room", "other"].map((c) => draftSourceLine(c, "Test"));
  for (const r of rows) {
    chats.add(r.chat, { at: r.at, id: r.id, text: r.text });
  }
  const s = source("telegram", rows, false, undefined, () => {
    afterSend?.();
    return Promise.resolve(["sent-first"]);
  });
  s.messaging = chats.reads;
  s.messageAt = (): MessageAt => ({
    first: "2026-11-10T12:00:00.000Z",
    last: "2026-11-10T12:00:00.000Z",
  });
  const stub = spyOn(
    await import("../units/sources"),
    "enabledSources"
  ).mockReturnValue([s]);
  return { ...chats, [Symbol.dispose]: () => stub.mockRestore() };
};
const readCard = (
  id: string
): NonNullable<ReturnType<typeof readSubmittedRequestById>> => {
  const d = readSubmittedRequestById(id, NOW);
  if (!d) {
    throw new Error("missing proposal");
  }
  return d;
};
const send = (id: string): ReturnType<typeof answerSubmittedRequest> =>
  answerSubmittedRequest(id, ["send"], undefined, {
    now: NOW,
    via: "connector",
  });
const readStoredAsk = async (): Promise<
  ReturnType<typeof SubmittedRequestEvent.parse> & { kind: "asked" }
> => {
  const stored = SubmittedRequestEvent.parse(
    JSON.parse((await Bun.file(OWNER_REQUESTS).text()).split("\n")[0] ?? "")
  );
  if (stored.kind !== "asked") {
    throw new Error("no ask");
  }
  return stored;
};
describe("proactive-reply-evidence", () => {
  it("binds the card version, deletion index and chat visibility to its evidence", async () => {
    using fixture = await setup();
    fixture.reads.readChatKeyOf =
      (): ((key: string) => string) =>
      (key: string): string =>
        key === "alias" ? "room" : key;
    const { id } = await ask(other, "alias");

    expect(openCardsByChat(agentQuestionsNow(NOW)).size).toBe(0);
    recordDelivered(id, { verdict: "deliver" }, NOW);
    expect(openCardsByChat(agentQuestionsNow(NOW)).size).toBe(1);
    const d = readCard(id);
    expect(d.proactiveReply?.refs).toStrictEqual(["msg:telegram|other:1"]);
    expect(
      readSubmittedRequestsForRefs([trigger], NOW).map((x) => x.id)
    ).toStrictEqual([id]);
    expect(agentQuestionVersionOf(d)).not.toBe(
      agentQuestionVersionOf({ ...d, proactiveReply: undefined })
    );
  });
  it("revalidates persisted evidence after a restart", async () => {
    using chats = await setup();
    const { id } = await ask();
    recordDelivered(id, { verdict: "deliver" }, NOW);
    const stored = await readStoredAsk();
    expect(isReplyCurrent(stored)).toBe(true);
    chats.add("other", {
      at: NOW.toISOString(),
      id: "other:2",
      text: "Actually Saturday",
    });
    expect(isReplyCurrent(stored)).toBe(false);
    expect(openCardsByChat(agentQuestionsNow(NOW)).size).toBe(0);
    await expect(send(id)).rejects.toThrow("changed");
  });
});
const delayedHolder = (chat = "alias"): ReturnType<typeof submitOwnerRequest> =>
  submitOwnerRequest(
    "agent_service",
    { ...card, agent: other },
    NOW,
    async () => ({ ...card.draft, chat })
  );
const holdReply = async (
  fixture: Awaited<ReturnType<typeof setup>>
): Promise<string> => {
  fixture.reads.readChatKeyOf =
    (): ((key: string) => string) =>
    (key: string): string =>
      key === "alias" ? "room" : key;
  const { id } = await ask();
  recordDelivered(
    id,
    { verdict: "hold", until: new Date(NOW.getTime() + MIN).toISOString() },
    NOW
  );
  return id;
};
describe("proactive reply choices", () => {
  it("keeps a blocked bridge copy-only through editing and acknowledgement", async () => {
    let sends = 0;
    using fixture = await setup(() => {
      sends += 1;
    });
    const { id } = await submitOwnerRequest(
      "agent_service",
      {
        ...card,
        options: [
          { id: "done", label: "Sent it myself" },
          { id: "skip", label: "Skip" },
        ],
      },
      NOW,
      async () => ({
        ...card.draft,
        chat: fixture.reads.readChatKeyOf()("room"),
        sendBlocked: "Bridge offline",
      }),
      { checkAgent }
    );
    recordDelivered(id, { verdict: "deliver" }, NOW);
    const edited = editDraftByHand(
      id,
      { bubbles: [{ i: 0, text: "My words" }] },
      NOW
    );
    expect(readCard(edited).draft).toMatchObject({
      text: "My words",
      sendBlocked: "Bridge offline",
    });
    await expect(send(edited)).rejects.toThrow();
    await answerSubmittedRequest(edited, ["done"], undefined, { now: NOW });
    expect(readCard(edited).send).toBeUndefined();
    expect(sends).toBe(0);
  });
  it("refuses a sending choice disguised as an edit", async () => {
    using fixture = await setup();
    const options = card.options.map((o) =>
      o.id === "send" ? { ...o, label: "Edit" } : o
    );
    await expect(
      submitOwnerRequest(
        "agent_service",
        { ...card, options },
        NOW,
        async () => ({
          ...card.draft,
          chat: fixture.reads.readChatKeyOf()("room"),
        }),
        { checkAgent }
      )
    ).rejects.toThrow("Send");
  });
});
describe("proactive reply dismissal", () => {
  it("requires an explicit choice even to skip", async () => {
    using fixture = await setup();
    const key = fixture.reads.readChatKeyOf()("room");
    await expect(ask(other, key, undefined, "send")).rejects.toThrow(
      "outgoing"
    );
    await expect(ask(other, key, undefined, "skip")).rejects.toThrow(
      "no action on silence"
    );
    expect(readSubmittedRequestsForRefs([trigger], NOW)).toHaveLength(0);
  });

  it("refuses a delayed agent contest while the delivered reply awaits a choice", async () => {
    using fixture = await setup();
    const id = await holdReply(fixture);
    recordDelivered(id, { verdict: "deliver" }, NOW);
    await expect(delayedHolder()).rejects.toThrow("holds");
    await answerSubmittedRequest(id, ["skip"], undefined, { now: NOW });
    expect(agentQuestionsNow(NOW).map((d) => d.id)).toStrictEqual([id]);
  });
  it("skip is local and another agent cannot ask it again", async () => {
    using fixture = await setup();
    const id = await holdReply(fixture);
    await expect(ask(other)).rejects.toThrow("holds");
    await expect(delayedHolder()).rejects.toThrow("holds");
    recordDelivered(id, { verdict: "deliver" }, NOW);
    await answerSubmittedRequest(id, ["skip"], undefined, { now: NOW });
    expect(isDroppedOf(readCard(id))).toBe(false);
    await expect(ask(other, "alias")).rejects.toThrow("already answered");
    await expect(delayedHolder()).rejects.toThrow("already answered");
  });
  it("allows the delayed holder after a new message", async () => {
    using fixture = await setup();
    const { id } = await ask();
    recordDelivered(id, { verdict: "deliver" }, NOW);
    await answerSubmittedRequest(id, ["skip"], undefined, { now: NOW });
    fixture.add("room", {
      id: "room:2",
      at: NOW.toISOString(),
      text: "And Saturday?",
    });
    expect((await delayedHolder("room")).id).not.toBe(id);
  });
});

describe("proactive reply decisions", () => {
  it("rejects a mismatched chat and binds the preview to linked evidence", async () => {
    using chats = await setup();
    await expect(ask(other, "other")).rejects.toThrow("evidence");
    const preview = await ask(other, "room", "").catch((error) => error.digest);
    expect(typeof preview).toBe("string");
    chats.edit("other", "other:1", "Monday");
    const next = await ask(other, "room", preview).catch(
      (error) => error.digest
    );
    expect(next).not.toBe(preview);
  });
  it("preserves a hand edit but refuses Send when the trigger disappears", async () => {
    using chats = await setup();
    const { id } = await ask();
    recordDelivered(id, { verdict: "deliver" }, NOW);
    const edited = editDraftByHand(
      id,
      { bubbles: [{ i: 0, text: "My words" }] },
      NOW
    );
    chats.remove("room", "room:1");
    const d = readCard(edited);
    expect(isVisibleToOwner(d, NOW)).toBe(true);
    expect(d.draft?.text).toBe("My words");
    await expect(send(edited)).rejects.toThrow("changed");
    await expect(ask()).rejects.toThrow("evidence");
  });
});

describe("proactive reply send", () => {
  it("stops the remaining bubbles on a linked correction after the first send", async () => {
    let calls = 0;
    using chats = await setup(() => {
      calls += 1;
      chats.add("other", {
        id: "other:2",
        at: NOW.toISOString(),
        text: "The booking was cancelled.",
      });
    });
    const draft = {
      ...card.draft,
      text: undefined,
      bubbles: ["First", "Second"],
    };
    const { id } = await submitOwnerRequest(
      "agent_service",
      { ...card, draft },
      NOW,
      async () => ({ ...draft, chat: "room" }),
      { checkAgent }
    );
    recordDelivered(id, { verdict: "deliver" }, NOW);
    await send(id);
    expect(calls).toBe(1);
    expect(readCard(id).send).toMatchObject({
      kind: "send-failed",
      stopped: { sent: 1 },
    });
    expect(
      agentQuestionsNow(NOW).find((d) => d.remainderOf === id)?.draft?.text
    ).toBe("Second");
  });
});

describe("owner requests after Skip", () => {
  it("lets the owner request different words after Skip but keeps an active proposal exclusive", async () => {
    using fixture = await setup();
    const id = await holdReply(fixture);
    const draft = { ...card.draft, text: "A different topic." };
    const explicit = (): ReturnType<typeof submitOwnerRequest> =>
      submitOwnerRequest(
        OWNER_ASKER,
        { ...card, agent: undefined, draft },
        NOW,
        async () => ({ ...draft, chat: "alias" })
      );
    await expect(explicit()).rejects.toThrow("holds");
    recordDelivered(id, { verdict: "deliver" }, NOW);
    await answerSubmittedRequest(id, ["skip"], undefined, { now: NOW });
    await expect(delayedHolder()).rejects.toThrow("already answered");
    expect((await explicit()).id).not.toBe(id);
  });
});
