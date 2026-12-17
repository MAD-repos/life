import { describe, expect, test } from "bun:test";
import type { MainSessionLine } from "../../wire/main-session-wire";
import {
  codexThinkingOf,
  itemUpdateOf,
} from "../runtimes/codex/codex-turn-watch";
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

const service = {} as AgentService;

test("a step he already sees is said once, until words come between", async () => {
  const said: MainSessionLine[] = [];
  const h = hearAnswer(
    service,
    1,
    undefined,
    (l) => {
      said.push(l);
    },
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
  expect(said.map((l) => l.kind)).toEqual(["step", "words", "step"]);
});

test("main-block-check-throws: a block whose check throws is dropped with its reason, and the words after it still reach him; repeated settings offers stay allowed", async () => {
  const said: MainSessionLine[] = [];
  const h = hearAnswer(
    service,
    1,
    undefined,
    (l) => {
      said.push(l);
    },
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

describe("public progress", () => {
  test("public activities use categories across providers, never argument text or shell titles", () => {
    const hidden = "private__read_payments";
    for (const [title, args, what] of [
      [
        "mcp__life__read_chat_history",
        { before: "2020-01-01", who: hidden },
        "earlier messages",
      ],
      ["fetch", { id: "file:sample" }, "the attachment"],
      [
        "forward_owner_ask_to_agent",
        { kind: "booking", agent: hidden },
        "your booking request",
      ],
      [
        "forward_owner_ask_to_agent",
        { kind: "question", agent: hidden },
        "for an update",
      ],
      ["read_people_and_organizations", { name: hidden }, "your contacts"],
      ["webSearch", {}, "the web"],
      ["Read", {}, "a file"],
      ["read", {}, "a file"],
      ["Bash", { command: hidden }, "a command"],
      ["grep", {}, "files"],
      [hidden, {}, "on your request"],
    ] as const) {
      expect(stepOf(title, args).what).toBe(what);
    }
    for (const [type, what] of [
      ["read", "a file"],
      ["search", "files"],
      ["listFiles", "a folder"],
      ["unknown", "a command"],
    ] as const) {
      const u = itemUpdateOf(
        {
          type: "commandExecution",
          id: "1",
          command: hidden,
          commandActions: [{ type, path: hidden }],
        },
        "in_progress"
      );
      expect(u?.kind === "working" && stepOf(u.title).what).toBe(what);
      expect(JSON.stringify(u)).not.toContain(hidden);
    }
  });
});

describe("concurrent work", () => {
  test("a parallel read stays active, late finishes and reasoning never erase or interrupt words", async () => {
    const said: MainSessionLine[] = [];
    const h = hearAnswer(
      service,
      1,
      undefined,
      (l) => {
        said.push(l);
      },
      () => undefined
    );
    const call = (id: string, title: string, state = "in_progress"): void =>
      h.hear({ id, title, state, kind: "working" });
    h.hear({ kind: "thinking" });
    h.hear({ kind: "words", text: "Earlier." });
    call("1", "read_day");
    call("2", "read_payments");
    call("2", "read_payments", "failed");
    h.hear({ kind: "words", text: "An answer." });
    call("1", "read_day", "completed");
    h.hear({ kind: "thinking" });
    expect(await h.text()).toBe("An answer.");
    expect(
      said.map((l) => (l.kind === "step" ? l.what : l.kind))
    ).toStrictEqual([
      "words",
      "your schedule",
      "your payments",
      "your schedule",
      "words",
    ]);
  });
});

describe("matter read progress", () => {
  test("matter-read-progress: show the scope and a failed lookup without exposing its arguments or claiming success", async () => {
    const lines: MainSessionLine[] = [];
    const h = hearAnswer(
      service,
      1,
      undefined,
      (l) => {
        lines.push(l);
      },
      () => undefined
    );
    const item = {
      type: "mcpToolCall",
      server: "life_connector",
      tool: "read_matters",
      id: "read",
      arguments: { state: "open", person: "hidden" },
    };
    for (const state of ["in_progress", "failed"]) {
      const update = itemUpdateOf(item, state);
      if (update) {
        h.hear(update);
      }
    }
    h.hear({ kind: "thinking" });
    expect(lines).toStrictEqual([
      { kind: "step", verb: "Reviewing", what: "open matters" },
      { kind: "step", verb: "Couldn’t load", what: "open matters" },
    ]);
    expect(stepOf("read_matters", { state: "closed" }).what).toBe(
      "closed matters"
    );
    expect(
      stepOf("change_directory_entry", {
        kind: "project",
        action: "add",
        name: "hidden",
      })
    ).toStrictEqual({ kind: "step", verb: "Creating", what: "a project" });
    expect(await h.text()).toBe("");
  });
});

const summaryStream = (): {
  h: ReturnType<typeof hearAnswer>;
  said: MainSessionLine[];
  summary: (delta: string, summaryIndex?: number, itemId?: string) => void;
  turn: Parameters<typeof codexThinkingOf>[0];
} => {
  const turn = {};
  const said: MainSessionLine[] = [];
  const h = hearAnswer(
    service,
    1,
    undefined,
    (line) => {
      said.push(line);
    },
    () => undefined
  );
  const summary = (delta: string, summaryIndex = 0, itemId = "r1"): void =>
    h.hear(
      codexThinkingOf(turn, "item/reasoning/summaryTextDelta", {
        delta,
        itemId,
        summaryIndex,
      })
    );
  return { h, said, summary, turn };
};

describe("provider summaries", () => {
  test("only complete public headings become activity, never raw reasoning, bodies or reply text", async () => {
    const { h, said, summary, turn } = summaryStream();
    h.hear(
      codexThinkingOf(turn, "item/reasoning/textDelta", {
        delta: "**Private**",
        itemId: "r1",
        summaryIndex: 0,
      })
    );
    summary("**Matching ");
    expect(said).toStrictEqual([]);
    summary("April invoices**\n\nBody text.");
    summary("**Another paragraph**");
    summary("**Incomplete", 1);
    summary(" heading**", 2);
    summary("**Unrelated", 0);
    summary(" item**", 0, "r2");
    summary("**https://example.org**", 0, "link");
    summary(
      "**This title carries far too much detail to be a useful activity line on the phone screen**",
      0,
      "long"
    );
    h.hear({
      id: "1",
      kind: "working",
      title: "read_day",
      state: "in_progress",
    });
    summary("**Still working**", 0, "during");
    h.hear({ id: "1", kind: "working", title: "read_day", state: "completed" });
    summary("**Checking the totals**", 0, "totals");
    h.hear({ kind: "words", text: "Twen" });
    summary("**Late heading**", 0, "late");
    h.hear({ kind: "words", text: "ty." });
    expect(await h.text()).toBe("Twenty.");
    expect(said.filter((l) => l.kind === "step")).toStrictEqual([
      {
        kind: "step",
        summary: true,
        verb: "Matching April invoices",
        what: "",
      },
      { kind: "step", verb: "Checking", what: "your schedule" },
      { kind: "step", summary: true, verb: "Checking the totals", what: "" },
    ]);
  });
});
