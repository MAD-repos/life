import { beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { MIN } from "../../core/clock";
import { OWNER_ASKER } from "../../core/life-names";
import { askFieldsProblemOf } from "./owner-request-problems";
import { submitOwnerRequest } from "./submit-owner-request";
import { OWNER_REQUESTS } from "./submitted-request-events";

// 17 Dec 2026: "send me a test notification" took four calls, each refusal naming one mistake. A refusal names them all.
const NOW = new Date("2026-12-17T10:41:00.000Z");
const options = [
  { id: "ok", label: "Got it" },
  { id: "no", label: "Not now" },
];
beforeEach(() => rmSync(OWNER_REQUESTS, { force: true }));

const refusalOf = (request: Record<string, unknown>, held = {}) =>
  submitOwnerRequest(OWNER_ASKER, request, NOW, undefined, held).then(
    () => "",
    (e: Error) => e.message
  );

test("a card missing its deadline and context is refused once, naming both", async () => {
  const why = await refusalOf({
    options,
    question: "Did this notification reach you?",
    title: "Test notification",
  });
  expect(why).toStartWith("Not done:");
  expect(why).toContain("deadline");
  expect(why).toContain("`context` is required");
});

test("a card whose shape passes is refused once for every rule it breaks: deadline too near, no ?, blank context", async () => {
  const why = await refusalOf({
    deadline: new Date(NOW.getTime() + 34 * MIN).toISOString(),
    options,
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

test("an agent's missing `ask` and `recommended` come in the same refusal as the rest", async () => {
  const why = await refusalOf(
    { options, question: "Did this notification reach you?", title: "Test" },
    { alsoRefuses: askFieldsProblemOf }
  );
  expect(why).toContain("`recommended`");
  expect(why).toContain("`context` is required");
  expect(why).toContain("deadline");
});

test("a whole card is still asked: nothing loosened, nothing added", async () => {
  const why = await refusalOf({
    context: "He asked for a test.",
    deadline: new Date(NOW.getTime() + 2 * 60 * MIN).toISOString(),
    options,
    question: "Did this notification reach you?",
    title: "Test notification",
  });
  expect(why).toBe("");
});
