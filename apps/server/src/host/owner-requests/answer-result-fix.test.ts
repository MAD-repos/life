import { expect, spyOn, test } from "bun:test";
import type { InboxRequestForOwner } from "../../memory/owner-requests/owner-request-model";
import { expectWire } from "../../test-data/connector/wire-fixture";
import { answerWithResult } from "./answer-result";

// The Messages fix ask's At my Mac, answered from his phone: its whole answer as the phone decodes it (`AnswerResult`).

test("fix-at-mac-answer-decodes: the Messages fix's Show on my computer answers in the phone's AnswerResult shape: the check started, or Accessibility shown in Life's menu bar with the card left open", async () => {
  const ref = "fix:messages-automation/0.26.6 25B200";
  const listed = spyOn(
    await import("../../memory/owner-requests/owner-request-model"),
    "readRequestsForOwner"
  ).mockResolvedValue([
    {
      about: [],
      cardVersion: "0000000000000000",
      group: "fix",
      matter: null,
      pushId: "",
      ref,
    } as never,
  ] as InboxRequestForOwner[]);
  const check = spyOn(
    await import("../setup/mac-access"),
    "checkMessagesAutomation"
  ).mockResolvedValueOnce({
    at: new Date().toISOString(),
    kind: "messages-check",
  });
  check.mockResolvedValueOnce({
    at: new Date().toISOString(),
    computerHandoff: {
      acknowledgedAt: "2026-12-18T14:00:01.000Z",
      id: ref,
      nextStep: "Allow Life under Accessibility, then check Messages again",
      requestedAt: "2026-12-18T14:00:00.000Z",
      state: "shown",
      title: "Let Life react and reply in Messages again",
    },
    kind: "done-seen",
    line: "Shown in Life's menu bar on your computer: allow Life under Accessibility, then tap again.",
    state: "not_found",
  });
  const tap = (key: string) =>
    answerWithResult(
      ref,
      { cardVersion: "0000000000000000", options: ["show-on-computer"] },
      {
        answerKey: key,
        isHisPhone: true,
        reader: { clientId: "test", kind: "app" as const },
        report: () => undefined,
      }
    );
  try {
    // Every `done` line is an object (the phone's `AnswerResult.Line`): a plain sentence there failed his whole answer.
    const started = await tap("tap-mac-1");
    expect(started).toMatchObject({
      changed: { answer: "show-on-computer" },
      done: [{ kind: "messages-check" }],
      doneSeen: null,
      kind: "fix",
    });
    expectWire("answer_request_for_owner_fix_checking", started, true);
    const asked = await tap("tap-mac-2");
    expect(asked).toMatchObject({
      computerHandoff: { id: ref, state: "shown" },
      done: [{ kind: "done-seen" }],
      doneSeen: { state: "not_found" },
    });
    expectWire("answer_request_for_owner_fix_shown_on_computer", asked, true);
  } finally {
    check.mockRestore();
    listed.mockRestore();
  }
});
