import { describe, expect, test } from "bun:test";
import { HOUR, MIN } from "../../core/clock";
import { OWNER_ASKER } from "../../core/life-names";
import { askFieldsProblemOf } from "./owner-request-problems";
import { submitOwnerRequest } from "./submit-owner-request";

// 17 Dec 2026: "send me a test notification" took four calls, each refusal naming one mistake. A refusal names them all.
const NOW = new Date("2026-12-17T10:41:00.000Z");
const TOO_SOON = new Date(NOW.getTime() + HOUR - MIN).toISOString();
const IN_TIME = new Date(NOW.getTime() + HOUR + HOUR).toISOString();
const OPTIONS = [
  { id: "ok", label: "Got it" },
  { id: "no", label: "Not now" },
];

const refusalOf = (
  request: Record<string, unknown>,
  held: Parameters<typeof submitOwnerRequest>[4] = {}
): Promise<string> =>
  submitOwnerRequest(OWNER_ASKER, request, NOW, undefined, held).then(
    (): string => "",
    (error: Error): string => error.message
  );

describe("a refused card", () => {
  test("missing its deadline and context is refused once, naming both", async () => {
    const why = await refusalOf({
      options: OPTIONS,
      question: "Did this notification reach you?",
      title: "Test notification",
    });
    expect(why).toStartWith("Not done:");
    expect(why).toContain("deadline");
    expect(why).toContain("`context` is required");
  });

  test("whose shape passes is refused once for every rule it breaks: deadline too near, no ?, blank context", async () => {
    const why = await refusalOf({
      deadline: TOO_SOON,
      options: OPTIONS,
      question: "Did this notification reach you",
      title: "Test notification",
    });
    for (const part of [
      "the deadline must be 1 hour to 14 days ahead",
      "`question` must end in a ?",
      "`context` is required",
    ]) {
      expect(why).toContain(part);
    }
  });

  test("of an agent names its missing `ask` and `recommended` beside the rest", async () => {
    const why = await refusalOf(
      {
        options: OPTIONS,
        question: "Did this notification reach you?",
        title: "Test",
      },
      { alsoRefuses: askFieldsProblemOf }
    );
    expect(why).toContain("`recommended`");
    expect(why).toContain("`context` is required");
    expect(why).toContain("deadline");
  });

  test("is still asked once whole: nothing loosened, nothing added", async () => {
    const why = await refusalOf({
      context: "He asked for a test.",
      deadline: IN_TIME,
      options: OPTIONS,
      question: "Did this notification reach you?",
      title: "Test notification",
    });
    expect(why).toBe("");
  });
});
