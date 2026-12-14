import { describe, expect, it, spyOn } from "bun:test";
import type { SubmittedRequestForOwner } from "../../../memory/owner-requests/submitted-request-events";
import { OWNER_REQUESTS_VERSION } from "../../../memory/owner-requests/submitted-request-events";
import {
  BEN,
  deps,
  model,
  REF,
  toolAnswerOf,
  useMessagingToolsSetup,
} from "../../../test-data/messaging-tools-test-harness";
import {
  suggestionPushIdOf,
  suggestionsFor,
} from "../../messaging/quick-suggestions";
import { recordSuggestionPush } from "../../messaging/suggestion-sync";
import { messagingToolsOf } from "./messaging-tools";

const makeHeldBenCard = (): SubmittedRequestForOwner => ({
  asker: "agent_service",
  at: "2026-12-09T11:55:00.000Z",
  context: "Reply to Ben",
  deadline: "2026-12-10T11:55:00.000Z",
  draft: { channel: "whatsapp", chat: BEN, text: "Sure", to: "Ben" },
  id: "dec_000000000077",
  kind: "asked",
  links: [],
  onSilence: "wait",
  options: [{ id: "send", label: "Send", outgoing: true }],
  question: "Send?",
  schemaVersion: OWNER_REQUESTS_VERSION,
  state: "held",
  title: "Reply to Ben",
});

const seedSuggestionPush = async (): Promise<string> => {
  const made = await suggestionsFor(REF, model().suggestions);
  if (made.state !== "ready" || made.file === undefined) {
    throw new Error("not made");
  }
  await recordSuggestionPush(made, made.file, deps.now(), model().pushes);
  return suggestionPushIdOf(REF, made.forMessage);
};

describe("messaging tools suppression under agent replies", () => {
  useMessagingToolsSetup();

  it("suppresses read_quick_suggestions (chat and pushId) and chat list previews when on, keeps translation, and rolls back when off", async () => {
    const pushId = await seedSuggestionPush();
    using flag = spyOn(
      await import("../../../core/settings"),
      "isAgentRepliesOn"
    ).mockReturnValue(true);
    expect(
      await toolAnswerOf("read_quick_suggestions", { chat: REF })
    ).toMatchObject({ state: "none", why: "Agent replies are on" });
    expect(
      await toolAnswerOf("read_quick_suggestions", { pushId })
    ).toStrictEqual({
      chat: { name: "Ben", ref: REF, source: "whatsapp" },
      state: "gone",
    });
    expect(
      (await toolAnswerOf("read_chat_list", {})).chats[0].draft
    ).toBeNull();
    expect(
      await toolAnswerOf("adapt_message_to_chat_language", {
        chat: REF,
        into: "th",
        text: "I sent it",
      })
    ).toStrictEqual({ text: "ส่งให้แล้วนะครับ" });
    flag.mockReturnValue(false);
    expect(
      (await toolAnswerOf("read_quick_suggestions", { pushId })).state
    ).toBe("ready");
  });
});

describe("messaging tools active-card suppression", () => {
  useMessagingToolsSetup();

  it("suppresses read_quick_suggestions by pushId when an already-active held agent card exists for the chat", async () => {
    const pushId = await seedSuggestionPush();
    const tools = messagingToolsOf(deps, undefined, {
      ...model(),
      suggestions: {
        ...model().suggestions,
        cards: (): readonly SubmittedRequestForOwner[] => [makeHeldBenCard()],
      },
    });
    const readSug = tools.find(
      (t): boolean => t.name === "read_quick_suggestions"
    );
    if (readSug === undefined) {
      throw new Error("missing tool");
    }
    const answer = await Reflect.apply(readSug.run, readSug, [{ pushId }, {}]);
    expect(answer).toStrictEqual({
      chat: { name: "Ben", ref: REF, source: "whatsapp" },
      state: "gone",
    });
  });
});
