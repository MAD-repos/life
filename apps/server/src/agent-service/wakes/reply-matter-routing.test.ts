import {
  afterEach,
  describe,
  expect,
  test as it,
  mock,
  onTestFinished,
  setSystemTime,
  spyOn,
} from "bun:test";
import { rmSync } from "node:fs";
import { queuedEvents } from "../../agent-service-reads/agent-service-read";
import { activeAssignmentOfMatter } from "../../agent-service-reads/matter-wake-reads";
import { requestedWakeOf } from "../../agent-service-reads/requested-work";
import { clock, MIN } from "../../core/clock";
import {
  readSettings,
  SETTINGS,
  setSettings,
  writeSettings,
} from "../../core/settings";
import { MATTER_WOKE } from "../../host/matters/matter-waits";
import {
  CHAT_MARKS,
  changeLocalChatState,
} from "../../host/messaging/chat-marks";
import { deliveriesFileOf } from "../../memory/matters/matter-delivery";
import { indexFileOf } from "../../memory/matters/matter-index";
import { chatRefOf } from "../../memory/refs/refs";
import { MATTER_LOG } from "../../memory/store/memory-paths";
import type { Unit } from "../../records/unit";
import { fakeMessaging } from "../../test-data/messaging-fake";
import { seedMatterEvents } from "../../test-data/test-matters";
import { tick } from "../agent-service-cycle";
import {
  advance,
  ahead,
  flush,
  setup,
} from "../test-support/test-agent-service";
import { readPeopleOnce } from "./agent-service-polls";
import {
  isUnaskedReplyAssignmentOf,
  pollMatterWakes,
  routeMatterWakes,
} from "./arrival-route";
import { steerRunningTurns } from "./steer-running-turns";

// Draft my replies (`messaging.agentReplies`) is his standing ask for reply-owed matters (`reply:<chat>`): under
// requests-only it alone lets the observer's reply matters through, and nothing else.

// Spied on for the chat's listing (one-to-one or a group) as its source gives it.
const chatMarks = await import("../../host/messaging/chat-marks");

// Seeded where `requestedWakeOf` reads matters: the one log.
const REPLY_FILE = MATTER_LOG;
const ID = "matter_00000000d101";
const GOAL = "The owner has answered Ana about being back in town";

afterEach(() => {
  mock.restore();
  setSystemTime();
  for (const f of [
    REPLY_FILE,
    indexFileOf(REPLY_FILE),
    CHAT_MARKS,
    deliveriesFileOf(REPLY_FILE),
    MATTER_LOG,
    deliveriesFileOf(MATTER_LOG),
  ]) {
    rmSync(f, { force: true });
  }
});

/** A reply matter the observer inferred, with fresh news, polled under the settings given. */
async function pollReplyNews(o: {
  agentReplies: boolean;
  group?: boolean;
  matterKey?: string;
  muted?: boolean;
  noChannel?: boolean;
  /** News from before he switched to requests-only. */
  oldNews?: boolean;
  /** Who wrote it (default: someone he knows). */
  people?: string[];
  requestsOnly: boolean;
  stepKind?: "to_do" | "todo_item";
}) {
  const before = readSettings();
  onTestFinished(() => writeSettings(SETTINGS, before));
  // The chat as its source lists it: one-to-one with Ana unless a group.
  const line = fakeMessaging([
    o.group
      ? { chat: "!chatKai", isGroup: true, members: ["ana", "stranger"] }
      : { chat: "!chatKai", members: ["ana"] },
  ]);
  line.add("!chatKai", { at: clock().toISOString(), id: "line:!chatKai/7" });
  spyOn(chatMarks, "messagingNow").mockImplementation((source) =>
    source === "line" ? line.reads : undefined
  );
  const s = setup();
  await s.waiting();
  advance(MIN);
  setSettings({
    agentService: {
      ...before.agentService,
      ...(o.requestsOnly ? { requestedWorkSince: ahead(0) } : {}),
    },
    messaging: { ...before.messaging, agentReplies: o.agentReplies },
  });
  if (o.muted) {
    changeLocalChatState(
      {
        chats: [{ chat: chatRefOf("line", "!chatKai") }],
        mutedUntil: "always",
      },
      { from: "typed", said: "mute this chat" }
    );
  }
  advance(MIN);
  const id = ID;
  const at = new Date(
    clock().getTime() - (o.oldNews === true ? 3 * MIN : 0)
  ).toISOString();
  const ref = "msg:line|line:!chatKai/7";
  const [stored] = seedMatterEvents(
    [
      {
        at,
        delivery: "private",
        evidence: "strong",
        goal: GOAL,
        id,
        impact: "low",
        matterKey: o.matterKey ?? "reply:!chatKai",
        origin: "inferred",
        people: o.people ?? ["person:test-ana"],
        primary: o.noChannel
          ? { at, quote: "A line", ref }
          : { at, channel: "line", quote: "A line", ref },
        steps: [{ kind: o.stepKind ?? "to_do", ref }],
        title: "Back in town",
      },
    ],
    REPLY_FILE
  );
  const unit = {
    date: "2026-11-18",
    end: at,
    hash: "0123456789abcdef",
    id: "unit_0000000000a1",
    key: "Test Ana",
    people: ["unknown:Ana"],
    refs: ["line:!chatKai/7"],
    schemaVersion: 1,
    source: "line",
    start: at,
    stats: { chars: 10, fromMe: 0, items: 1 },
    title: "Ana",
  } as Unit;
  await pollMatterWakes(s.agentService, readPeopleOnce(), {
    matterFile: REPLY_FILE,
    storedMatters: stored ? [{ ...stored, delivered: undefined }] : [],
    units: [unit],
    wakes: [],
  });
  const asg = activeAssignmentOfMatter(s.agentService.db, id);
  return {
    admitted: asg ? requestedWakeOf(s.agentService.db, asg).events : [],
    asg,
    s,
    woken: asg ? queuedEvents(s.agentService.db, asg.id) : [],
  };
}

it("reply-matter-asked: under requests-only, his Draft my replies gives a reply matter a worker as work he asked for", async () => {
  const { admitted, asg, woken } = await pollReplyNews({
    agentReplies: true,
    requestsOnly: true,
  });
  expect(admitted.map((e) => e.name)).toEqual([MATTER_WOKE]);
  // Still Life's inference, never his words: the dispatch's trust boundary keeps reading it.
  expect([asg?.opened_by, asg?.said]).toEqual(["agent_service", null]);
  expect(woken.map((e) => e.name)).toEqual([MATTER_WOKE]);
});

for (const requestsOnly of [true, false]) {
  it(`reply-matter-off: with Draft my replies off, a reply matter gets no worker (requests-only ${requestsOnly})`, async () => {
    const { asg } = await pollReplyNews({ agentReplies: false, requestsOnly });
    expect(asg).toBeUndefined();
  });
}

it("reply-matter-only: Draft my replies lets no other inferred matter through requests-only", async () => {
  const { asg } = await pollReplyNews({
    agentReplies: true,
    matterKey: "confirm:ana",
    requestsOnly: true,
  });
  expect(asg).toBeUndefined();
});

it("reply-matter-muted-routes: a reply matter in a muted chat still routes because mute is observer context, not a routing gate", async () => {
  const { asg } = await pollReplyNews({
    agentReplies: true,
    muted: true,
    requestsOnly: false,
  });
  expect(asg).toBeDefined();
});

it("reply-matter-switched-off: turning Draft my replies off stops wakes to a reply matter's worker", async () => {
  const { asg, s } = await pollReplyNews({
    agentReplies: true,
    requestsOnly: false,
  });
  const at = clock().toISOString();
  const wakeOf = (n: number) => ({
    at,
    eventId: `${ID}:news:line:!chatKai/${n}`,
    matter: ID,
    source: { at, channel: "line", sourceRef: `msg:line|line:!chatKai/${n}` },
    why: "news" as const,
  });
  const route = (n: number) =>
    routeMatterWakes(s.agentService, [wakeOf(n)], {
      isOwnerHolding: () => false,
      matterFile: MATTER_LOG,
      matterNow: (id) => id,
    }).queued.length;
  expect(asg).toBeDefined();
  expect(route(8)).toBe(1);
  setSettings((now) => ({
    messaging: { ...now.messaging, agentReplies: false },
  }));
  expect(route(9)).toBe(0);
});

for (const isOn of [true, false]) {
  it(`reply-matter-dispatch-rechecks: a wake queued before Draft my replies went off is ${isOn ? "delivered while on" : "not delivered"}`, async () => {
    const { asg, s, woken } = await pollReplyNews({
      agentReplies: true,
      requestsOnly: false,
    });
    expect([Boolean(asg), woken.length]).toEqual([true, 1]);
    if (!isOn) {
      setSettings((now) => ({
        messaging: { ...now.messaging, agentReplies: false },
      }));
    }
    const runs = s.fake.said.length;
    advance(MIN);
    await tick(s.agentService, false);
    expect(s.fake.said.length > runs).toBe(isOn);
  });
}

it("reply-matter-no-channel: a reply matter whose chat can't be checked gets no worker", async () => {
  const { asg } = await pollReplyNews({
    agentReplies: true,
    noChannel: true,
    requestsOnly: false,
  });
  expect(asg).toBeUndefined();
});

for (const isOn of [true, false]) {
  it(`reply-matter-steer-rechecks: a reply wake for a running worker ${isOn ? "steers it while on" : "never steers it once switched off"}`, async () => {
    const { s } = await pollReplyNews({
      agentReplies: true,
      requestsOnly: false,
    });
    advance(MIN);
    await tick(s.agentService, false);
    await flush();
    const at = clock().toISOString();
    routeMatterWakes(
      s.agentService,
      [
        {
          at,
          eventId: `${ID}:news:line:!chatKai/8`,
          matter: ID,
          source: {
            at,
            channel: "line",
            sourceRef: "msg:line|line:!chatKai/8",
          },
          why: "news",
        },
      ],
      {
        isOwnerHolding: () => false,
        matterFile: MATTER_LOG,
        matterNow: (id) => id,
      }
    );
    if (!isOn) {
      setSettings((now) => ({
        messaging: { ...now.messaging, agentReplies: false },
      }));
    }
    await steerRunningTurns(s.agentService);
    expect(s.fake.steered.length > 0).toBe(isOn);
  });
}

it("reply-matter-group-chat-routes: a reply matter in a group chat gets a worker when the observer opened it", async () => {
  const { asg } = await pollReplyNews({
    agentReplies: true,
    group: true,
    requestsOnly: false,
  });
  expect(asg).toBeDefined();
});

it("reply-matter-owner-opened-stays: his own assignment on a reply matter is never refused when Draft my replies is off; Life's is", async () => {
  const { asg } = await pollReplyNews({
    agentReplies: true,
    requestsOnly: false,
  });
  setSettings((now) => ({
    messaging: { ...now.messaging, agentReplies: false },
  }));
  expect(
    [
      { matter_id: asg?.matter_id ?? null, opened_by: "owner" as const },
      {
        matter_id: asg?.matter_id ?? null,
        opened_by: "agent_service" as const,
      },
    ].map(isUnaskedReplyAssignmentOf)
  ).toEqual([false, true]);
});

describe("reply matter trust", () => {
  it("reply-matter-stranger-dispatches-read-only: an unknown sender's reply matter gets a worker that runs with power reads", async () => {
    const { asg, s } = await pollReplyNews({
      agentReplies: true,
      people: [],
      requestsOnly: false,
      stepKind: "to_do",
    });
    expect(asg).toBeDefined();
    const runs = s.fake.said.length;
    advance(MIN);
    await tick(s.agentService, false);
    expect(s.fake.said.length).toBeGreaterThan(runs);
    expect(s.fake.said.at(-1)?.power).toBe("reads");
  });

  it("reply-matter-known-dispatches-full: a known person's reply matter gets a worker that runs with power full", async () => {
    const { asg, s } = await pollReplyNews({
      agentReplies: true,
      requestsOnly: false,
      stepKind: "to_do",
    });
    expect(asg).toBeDefined();
    const runs = s.fake.said.length;
    advance(MIN);
    await tick(s.agentService, false);
    expect(s.fake.said.length).toBeGreaterThan(runs);
    expect(s.fake.said.at(-1)?.power).toBe("full");
  });

  it("reply-matter-no-backlog: under requests-only, a reply from before the switch gets no worker", async () => {
    const { asg } = await pollReplyNews({
      agentReplies: true,
      oldNews: true,
      requestsOnly: true,
    });
    expect(asg).toBeUndefined();
  });
});
