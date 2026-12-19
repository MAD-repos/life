import { afterEach, expect, setSystemTime, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import type { AssignmentRow } from "../../agent-service-reads/agent-service-read";
import { assignmentOf } from "../../agent-service-reads/agent-service-read";
import { clock, DAY } from "../../core/clock";
import { AGENT_SERVICE_ID } from "../../core/life-names";
import { STAY_ARRIVED } from "../../events/event-channels";
import { ENDS_WORK, PARKS_TURN } from "../../host/http/tools/shared-write";
import { appendOwnerInstruction } from "../../memory/ledger/apply-instruction";
import { INSTRUCTIONS } from "../../memory/ledger/instructions";
import { answerSubmittedRequest } from "../../memory/owner-requests/answer-submitted-request";
import { submitOwnerRequest } from "../../memory/owner-requests/submit-owner-request";
import { OWNER_REQUESTS } from "../../memory/owner-requests/submitted-request-events";
import { submittedRequestOf } from "../../memory/owner-requests/submitted-request-summary";
import { agentQuestionsNow } from "../../memory/owner-requests/submitted-requests";
import type { OpenedBy } from "../../records/registered-agent";
import {
  endAssignment,
  openAssignment,
  register,
} from "../assignments/assignment-writes";
import { firstTurnOf } from "../assignments/first-turns";
import { submitAgentRequest } from "../owner-requests/owner-request-asks";
import type { AgentService } from "../store/agent-service-writes";
import {
  advance,
  ahead,
  matterView,
  on,
  seeding,
  setup,
  setupWorker,
  withMatters,
} from "../test-support/test-agent-service";
import { refusalOf } from "./turn-refusal";

// An agent's cards (bundle A of v4): no plan card; every card writes `ask` and `recommended`; a plan is an
// optional body; his instructions refuse a draft; the same subject is never asked twice unanswered
// without a real change (on a matter: one of its sources; off one: `changed`).

afterEach(() => rmSync(INSTRUCTIONS, { force: true }));

/** The fields every agent's card writes. */
const FIELDS = { ask: "Decide it", recommended: "go" };

test("an agent's card is refused without `ask` or `recommended`, or with a `recommended` no option has; `edits` only with a draft, from any asker", async () => {
  const { agent, agentService } = setupWorker();
  const card = (over: Record<string, unknown> = {}) => ({
    ...FIELDS,
    context: "Kit quoted 80 €.",
    deadline: ahead(DAY),
    onSilence: null,
    options: [
      { id: "go", label: "Go" },
      { id: "no", label: "Not now" },
    ],
    question: "Go ahead?",
    title: "Mend the watch",
    ...over,
  });
  const refusals = await Promise.allSettled([
    submitAgentRequest(
      agentService,
      on(agentService, agent),
      card({ ask: undefined })
    ),
    submitAgentRequest(
      agentService,
      on(agentService, agent),
      card({ recommended: undefined })
    ),
    submitAgentRequest(
      agentService,
      on(agentService, agent),
      card({ recommended: "maybe" })
    ),
    submitOwnerRequest(AGENT_SERVICE_ID, {
      ...card({ edits: ["Warmer"] }),
      agent,
    }),
  ]);
  expect(
    refusals.map((r) => r.status === "rejected" && String(r.reason))
  ).toEqual([
    expect.stringContaining("a card writes `ask`:"),
    expect.stringContaining("a card writes `recommended`:"),
    expect.stringContaining("`recommended` is one of the options' ids"),
    expect.stringContaining("`edits` go only with a `draft`"),
  ]);
  const { id } = await submitAgentRequest(
    agentService,
    on(agentService, agent),
    card()
  );
  expect(agentQuestionsNow().find((d) => d.id === id)).toMatchObject(FIELDS);
  setSystemTime();
});

// Regression case `card-drop-for-good`: his card offered only "Send it" and "Not now" (a put-off), so nothing dropped it.
test("a card with no plain no gets Life's Drop; one whose asker gave its no (by its drop icon, never its id) gets none", async () => {
  const { agent, agentService } = setupWorker();
  const optionsOf = async (
    options: { icon?: "later" | "no"; id: string; label: string }[]
  ) => {
    const { id } = await submitAgentRequest(
      agentService,
      on(agentService, agent),
      {
        ...FIELDS,
        context: "What I read:\n- the chat",
        deadline: ahead(DAY),
        onSilence: null,
        options,
        question: `Pick ${options.map((o) => o.id).join(" ")}?`,
        recommended: options[0]?.id,
        title: `Card ${options.map((o) => o.id).join(" ")}`,
      }
    );
    return agentQuestionsNow()
      .find((x) => x.id === id)
      ?.options.map((o) => o.id);
  };
  expect(
    await optionsOf([
      { id: "send", label: "Send it" },
      { icon: "later", id: "not-now", label: "Not now" },
    ])
  ).toEqual(["send", "not-now", "drop"]);
  expect(
    await optionsOf([
      { id: "go", label: "Go" },
      { id: "decline", label: "No thanks" },
    ])
  ).toEqual(["go", "decline", "drop"]);
  expect(
    await optionsOf([
      { id: "keep", label: "Keep" },
      { icon: "no", id: "leave", label: "Leave it" },
    ])
  ).toEqual(["keep", "leave"]);
});

test("a plan is an optional body of any card: its steps and what they were gathered from reach his card", async () => {
  const { agent, agentService } = setupWorker();
  const plan = [
    {
      by: "agent",
      channel: "whatsapp",
      text: "Ask Kit for the quote",
      when: "today",
    },
    { by: "owner", channel: "payment", text: "Pay the deposit" },
  ];
  const { id } = await submitAgentRequest(
    agentService,
    on(agentService, agent),
    {
      ...FIELDS,
      context: "What I read:\n- Kit's quote, 80 €",
      deadline: ahead(DAY),
      gathered: { text: "From Kit's quote and two others" },
      onSilence: null,
      options: [
        { id: "go", label: "Book it" },
        { id: "no", label: "Not now" },
      ],
      plan,
      question: "Book the repair?",
      title: "Mend the watch",
    }
  );
  const d = agentQuestionsNow().find((x) => x.id === id);
  expect(d && submittedRequestOf(d)).toMatchObject({
    gathered: { text: "From Kit's quote and two others" },
    options: [{ id: "go" }, { id: "no" }, { id: "drop" }],
    plan,
  });
  await expect(
    submitOwnerRequest(AGENT_SERVICE_ID, {
      context: "x",
      deadline: ahead(DAY),
      gathered: { text: "From the quote" },
      onSilence: null,
      options: [
        { id: "go", label: "Go" },
        { id: "no", label: "Not now" },
      ],
      question: "Go?",
      title: "t",
    })
  ).rejects.toThrow("`gathered` goes with `plan`");
  setSystemTime();
});

test('how far Life goes is his words for the agent to follow, never a code refusal: a drafted card under "just tell me" goes', async () => {
  const { agent, agentService } = setupWorker();
  const s = assignmentOf(
    agentService.db,
    openAssignment(agentService, agent, {
      matter: "obs_test_kit",
      openedBy: "agent_service",
    })
  );
  if (!s) {
    throw new Error("no assignment");
  }
  const views = [matterView("mat_test_kit", ["obs_test_kit"])];
  const card = (over: Record<string, unknown> = {}) => ({
    ...FIELDS,
    context: "Kit asked for the deposit.",
    deadline: ahead(DAY),
    draft: { channel: "whatsapp", text: "Hi Kit", to: "person:kit" },
    onSilence: null,
    options: [
      { id: "go", label: "Send it", outgoing: true },
      { id: "no", label: "Not now" },
    ],
    question: "Pay the deposit?",
    subject: "obs_test_kit",
    title: "Mend the watch",
    ...over,
  });
  appendOwnerInstruction({
    said: "made-up words of his",
    scope: "the watch",
    text: "Just tell me",
  });
  // Its draft reaches the send path's own checks (the made-up chat has no archive here); no mode refuses it.
  const refusal = await withMatters(views, () =>
    submitAgentRequest(agentService, s, card())
  ).then(
    () => "",
    (error: unknown) => String(error)
  );
  expect(refusal).not.toContain("mode here");
});

const depositRequest = () => ({
  ...FIELDS,
  context: "Kit asked for the deposit.",
  deadline: ahead(DAY),
  onSilence: null,
  options: [
    { id: "go", label: "Go" },
    { id: "no", label: "Not now" },
  ],
  question: "Pay the deposit?",
  subject: "obs_test_kit",
  title: "Mend the watch",
});

test("the first turn points at his standing instructions, never a mode", () => {
  const { agent, agentService } = setupWorker();
  const s = assignmentOf(
    agentService.db,
    openAssignment(agentService, agent, {
      matter: "mat_test_kit",
      openedBy: "agent_service",
    })
  );
  if (!s) {
    throw new Error("no assignment");
  }
  expect(firstTurnOf(s)).toContain("standing instructions");
  expect(firstTurnOf(s)).not.toContain("mode here");
});

test("his `no-drafts` refuses a draft to that person; the same subject unanswered is asked again only with `changed`", async () => {
  const { agent, agentService } = setupWorker();
  const s = assignmentOf(
    agentService.db,
    openAssignment(agentService, agent, {
      matter: "obs_test_kit",
      openedBy: "agent_service",
    })
  );
  if (!s) {
    throw new Error("no assignment");
  }
  const views = [matterView("mat_test_kit", ["obs_test_kit"])];
  appendOwnerInstruction({
    effect: "no-drafts",
    said: "made-up words of his",
    scope: "person:kit",
    text: "Never draft to Kit",
  });
  const card = (over: Record<string, unknown> = {}) => ({
    ...depositRequest(),
    ...over,
  });
  await expect(
    withMatters(views, () =>
      submitAgentRequest(
        agentService,
        s,
        card({
          draft: { channel: "whatsapp", text: "Hi Kit", to: "person:kit" },
          options: [
            { id: "go", label: "Send it", outgoing: true },
            { id: "no", label: "Not now" },
          ],
        })
      )
    )
  ).rejects.toThrow("he asked Life to draft no replies here");
  const first = await withMatters(views, () =>
    submitAgentRequest(agentService, s, card())
  );
  await submitAgentRequest(agentService, s, {
    why: "made-up",
    withdraw: first.id,
  });
  await expect(
    withMatters(views, () => submitAgentRequest(agentService, s, card()))
  ).rejects.toThrow("ask again only with `changed`");
  await expect(
    withMatters(views, () =>
      submitAgentRequest(agentService, s, card({ changed: ["deadline"] }))
    )
  ).resolves.toMatchObject({ id: expect.any(String) });
  setSystemTime();
});

/** Two agents' assignments on one made-up matter, its sources (a test adds one), and a card on it. */
async function depositMatter() {
  const { agentService } = setup();
  const onKit = (brief: string, openedBy: OpenedBy = "agent_service") => {
    const agent = register(agentService, { brief, runtime: "fake" });
    const s = assignmentOf(
      agentService.db,
      openAssignment(agentService, agent, {
        matter: "obs_test_deposit",
        openedBy,
      })
    );
    if (!s) {
      throw new Error("no assignment");
    }
    return s;
  };
  type On = ReturnType<typeof onKit>;
  const views = [matterView("mat_test_deposit", ["obs_test_deposit"])];
  const sources = [{ at: "2026-11-18T08:00:00.000Z", ref: "msg:whatsapp|m1" }];
  const found = spyOn(
    await import("../../memory/matters/matter-index-reads"),
    "readMatterById"
  ).mockImplementation(() => ({ primary: sources[0], sources }) as never);
  const card = (over: Record<string, unknown> = {}) => ({
    ...FIELDS,
    context: "Kit asked for the deposit.",
    deadline: ahead(DAY),
    onSilence: null,
    options: [
      { id: "go", label: "Go" },
      { id: "no", label: "Not now" },
    ],
    question: "Pay the deposit?",
    subject: "obs_test_deposit",
    title: "Mend the watch",
    ...over,
  });
  return {
    agentService,
    ask: (s: On, over?: Record<string, unknown>) =>
      withMatters(views, () => submitAgentRequest(agentService, s, card(over))),
    first: onKit("Test brief: the watch"),
    onKit,
    found,
    newSource: () =>
      sources.push({
        at: "2026-11-19T08:00:00.000Z",
        ref: "msg:whatsapp|m2",
      }),
    second: onKit("Test brief: the deposit"),
    withdraw: (s: On, id: string) =>
      submitAgentRequest(agentService, s, { why: "made-up", withdraw: id }),
  };
}

test("a matter whose card lapsed unanswered is asked again, by any agent, only once one of its sources changed: `changed` alone is not enough", async () => {
  const { ask, first, found, newSource, second, withdraw } =
    await depositMatter();
  using _found = found;
  const asked = await ask(first);
  expect(
    agentQuestionsNow().find((d) => d.id === asked.id)?.sourceVersions
  ).toEqual(expect.any(String));
  advance(2 * DAY); // It lapses unanswered.
  await expect(ask(second, { changed: ["deadline"] })).rejects.toThrow(
    "none of its sources changed since"
  );
  // A redraft on his edit is his word, not a repeat.
  const redraft = await ask(second, { changed: ["edit:words"] });
  await withdraw(second, redraft.id);
  newSource();
  await expect(ask(second)).resolves.toMatchObject({ id: expect.any(String) });
  expect(found).toHaveBeenCalled();
  setSystemTime();
});

/** A running turn of `s` handed event `name` (an arrival, a matter's wake), as the agent service hands a waking event. */
const handedTurn = (
  agentService: AgentService,
  s: AssignmentRow,
  name: string
) => {
  const at = clock().toISOString();
  const db = seeding(agentService.db);
  db.run(
    "update turn set ended_at = ?1 where agent_id = ?2 and ended_at is null",
    [at, s.agent_id]
  );
  db.run(
    "insert into event (assignment_id, event_id, name, payload, received_at) values (?, ?, ?, '{}', ?)",
    [s.id, `${name}:${at}`, name, at]
  );
  db.run(
    "insert into turn (agent_id, assignment_id, cause, started_at, begun_at) values (?, ?, 'event', ?, ?)",
    [s.agent_id, s.id, at, at]
  );
  db.run(
    "insert into turn_input (turn_id, source, ref, handed_at, applied_at) values ((select max(id) from turn), 'event', ?, ?, ?)",
    [`${name}:${at}@${at}`, at, at]
  );
};

test("the arrival his own wait asked for lets its agent replace its unanswered card; no such news, his Drop, or work he never opened, still refuses", async () => {
  const { agentService, ask, found, onKit, withdraw } = await depositMatter();
  using _found = found;
  const kit = onKit("Test brief: the post office", "owner");
  const unasked = onKit("Test brief: the books");
  seeding(agentService.db).run(
    "update assignment set wait_is_default = 0, wait_until = ? where id = ?",
    [ahead(DAY), kit.id]
  );
  const earlier = await ask(kit);
  await withdraw(kit, earlier.id);
  // No new event: his silence on the withdrawn card still stands.
  await expect(ask(kit)).rejects.toThrow("none of its sources changed since");
  // An arrival on work he never opened is no news he asked for.
  await withdraw(unasked, (await ask(unasked)).id);
  handedTurn(agentService, unasked, STAY_ARRIVED);
  await expect(ask(unasked)).rejects.toThrow(
    "none of its sources changed since"
  );
  handedTurn(agentService, kit, STAY_ARRIVED);
  const replaced = await ask(kit);
  expect(agentQuestionsNow().find((d) => d.id === replaced.id)?.state).toBe(
    "open"
  );
  // His Drop holds even on the next arrival he asked for.
  await answerSubmittedRequest(replaced.id, ["no"]);
  handedTurn(agentService, kit, "matter.woke");
  await expect(ask(kit)).rejects.toThrow("he dropped a card on this matter");
  // Its Drop would refuse the next case's cards on the same made-up matter.
  rmSync(OWNER_REQUESTS, { force: true });
  setSystemTime();
});

test("a matter whose card he dropped is asked again, by another agent, only once one of its sources changed: neither his edit nor `changed` is enough", async () => {
  const { ask, first, found, newSource, second } = await depositMatter();
  using _found = found;
  // His Drop: Life's own, on a card whose asker gave no plain no.
  await answerSubmittedRequest((await ask(first)).id, ["drop"]);
  for (const changed of [undefined, ["edit:words"], ["deadline"]]) {
    // biome-ignore lint/performance/noAwaitInLoops: `withMatters` holds one view at a time
    await expect(ask(second, { changed })).rejects.toThrow(
      "he dropped a card on this matter"
    );
  }
  newSource();
  await expect(ask(second)).resolves.toMatchObject({ id: expect.any(String) });
  setSystemTime();
});

test("an assignment woken on an arrival that needs nothing finishes with no card, asking and sending nothing", async () => {
  const { agent, agentService } = setupWorker();
  const id = openAssignment(agentService, agent, {
    matter: "obs_test_thanks",
    openedBy: "agent_service",
  });
  const s = assignmentOf(agentService.db, id);
  if (!s) {
    throw new Error("no assignment");
  }
  const before = agentQuestionsNow().length;
  for (const rules of [ENDS_WORK, PARKS_TURN]) {
    expect(
      refusalOf(agentService, rules, {}, { cause: "event" } as never, null, s)
    ).toBeNull();
  }
  await endAssignment(agentService, s, "a thanks: nothing to do");
  expect(assignmentOf(agentService.db, id)?.closed_at).not.toBeNull();
  expect(agentQuestionsNow()).toHaveLength(before);
  setSystemTime();
});

// His phone showed a plan as a wall of text (22 Nov 2026): the plan written as a numbered list in `context`, its own
// options, no `plan`. Any card, from any asker, that writes steps as a numbered list is refused with how to resend it.
test("a plan written as a numbered list in `context` is refused on any card; quotes and code are not steps", async () => {
  const { agent, agentService } = setupWorker();
  const card = (context: string) => ({
    context,
    deadline: ahead(DAY),
    onSilence: null,
    options: [
      { id: "go", label: "Go" },
      { id: "no", label: "Not now" },
    ],
    question: "Go ahead?",
    title: "Mend the watch",
  });
  const asText =
    "What I found:\n- Kit quoted 80 €.\n\nPlan, in order:\n1. Ask Kit for the quote.\n2. Pay the deposit.";
  const refused = await Promise.allSettled([
    submitAgentRequest(agentService, on(agentService, agent), {
      ...card(asText),
      ...FIELDS,
    }),
    submitOwnerRequest(AGENT_SERVICE_ID, { ...card(asText), agent }),
  ]);
  expect(
    refused.map((r) => r.status === "rejected" && String(r.reason))
  ).toEqual(
    refused.map(() =>
      expect.stringContaining(
        "a numbered list in `context` is a plan as text: give its steps as `plan`"
      )
    )
  );
  const quoted =
    "> 1. Bring the watch\n> 2. Pay at pickup\n*Kit*\n\n```\n1. a\n2. b\n```";
  await expect(
    submitOwnerRequest(AGENT_SERVICE_ID, { ...card(quoted), agent })
  ).resolves.toMatchObject({ id: expect.any(String) });
  setSystemTime();
});

// Cards that added to his load (22 Nov 2026): a close card that said it had not checked, a card naming the Personal
// agent and refs, contexts longer than what he needs. Refused for any asker; someone else's quoted words never count.
test("a card that says it did not check, shows Life's inside or runs long is refused; quotes and link targets aside", async () => {
  const { agent } = setupWorker();
  const card = (context: string, title = "Mend the watch") => ({
    context,
    deadline: ahead(DAY),
    onSilence: null,
    options: [
      { id: "close", label: "Close it" },
      { id: "keep", label: "Keep it open" },
    ],
    question: "Close the watch repair?",
    title,
  });
  // Honest uncertainty is allowed; internal IDs/plumbing and overly long context are still refused.
  await expect(
    submitOwnerRequest(AGENT_SERVICE_ID, {
      ...card("Not verified: whether Kit was paid."),
      agent,
    })
  ).resolves.toMatchObject({ id: expect.any(String) });
  await expect(
    submitOwnerRequest(AGENT_SERVICE_ID, {
      ...card("I didn't open the mail thread past 18 Nov."),
      agent,
    })
  ).resolves.toMatchObject({ id: expect.any(String) });
  const refusals = await Promise.allSettled([
    submitOwnerRequest(AGENT_SERVICE_ID, {
      ...card("Kit fixed it.", "Personal agent: close the watch"),
      agent,
    }),
    submitOwnerRequest(AGENT_SERVICE_ID, {
      ...card("See obs_5bdeee7a8a60."),
      agent,
    }),
    submitOwnerRequest(AGENT_SERVICE_ID, {
      ...card("Kit fixed it. ".repeat(100)),
      agent,
    }),
  ]);
  expect(
    refusals.map((r) => r.status === "rejected" && String(r.reason))
  ).toEqual([
    expect.stringContaining('"Personal agent" is Life\'s inside'),
    expect.stringContaining('"obs_5bdeee7a8a60" is Life\'s inside'),
    expect.stringContaining("`context` holds 1400 characters"),
  ]);
  const quoted =
    "Kit fixed it ([his message](https://example.com/obs_5bdeee7a8a60)) and Anna didn't read it yet; the bank couldn't verify the first transfer.\n> Not verified yet, said the shop\n*Kit*";
  await expect(
    submitOwnerRequest(AGENT_SERVICE_ID, { ...card(quoted), agent })
  ).resolves.toMatchObject({ id: expect.any(String) });
  setSystemTime();
});
