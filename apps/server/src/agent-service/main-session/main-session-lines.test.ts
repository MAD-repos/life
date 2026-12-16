import { expect, test } from "bun:test";
import type { MainSessionLine } from "../../wire/main-session-wire";
import type { AgentService } from "../store/agent-service-writes";
import { checkedBlockOf, hearAnswer, stepOf } from "./main-session-lines";

test("a search step never shows its query (it may hold an address or a number)", () => {
  expect(
    stepOf("mcp__life__search", { query: "ana@example.com +33600000000" })
  ).toEqual({ kind: "step", verb: "Searching", what: "your life" });
  expect(stepOf("web_search", { query: "ana@example.com" })).toEqual({
    kind: "step",
    verb: "Searching",
    what: "the web",
  });
});

test("a step he already sees is said once, until words come between", async () => {
  const said: MainSessionLine[] = [];
  const h = hearAnswer(
    {} as AgentService,
    1,
    undefined,
    (l) => said.push(l),
    () => undefined
  );
  const call = (id: string, state: string) =>
    h.hear({
      id,
      kind: "working",
      state,
      title: "mcp__life__read_chat_history",
    });
  call("1", "pending");
  call("1", "in_progress");
  h.hear({ kind: "thinking" });
  call("2", "in_progress");
  h.hear({ kind: "words", text: "Kit wrote twice." });
  await h.text();
  call("3", "in_progress");
  expect(said.map((l) => l.kind)).toEqual([
    "step",
    "thinking",
    "words",
    "step",
  ]);
});

test("main-block-check-throws: a block whose check throws is dropped with its reason, and the words after it still reach him; repeated settings offers stay allowed", async () => {
  const said: MainSessionLine[] = [];
  const h = hearAnswer(
    {} as AgentService,
    1,
    undefined,
    (l) => said.push(l),
    () => undefined
  );
  // Settings offer blocks are no longer suppressed permanently after first appearance.
  h.hear({
    kind: "words",
    text: '```life:settings\n{"offer":{"key":"quiet","label":"Keep Sam quiet?"}}\n```\nKit wrote twice.',
  });
  expect(await h.text()).toContain("Kit wrote twice.");
  expect(said.some((l) => l.kind === "block" && l.type === "settings")).toBe(
    true
  );
  // A block check that throws on a bad reads dependency returns `check: ...` without losing words.
  const c = await checkedBlockOf(
    {} as AgentService["db"],
    {
      json: '["life:matter_000000000001"]',
      kind: "items",
    },
    false,
    undefined,
    {
      book: () => {
        throw new Error("boom");
      },
    } as never
  );
  expect("why" in c && c.why.startsWith("check: ")).toBe(true);
});
