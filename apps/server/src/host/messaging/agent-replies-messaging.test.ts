import { describe, expect, it, onTestFinished, spyOn } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Push } from "@life/push-relay/push";
import { MIN, SECOND } from "../../core/clock";
import { writeJson } from "../../core/files";
import { appendJsonl } from "../../core/jsonl";
import type { Deletions } from "../../memory/corrections/deletions";
import { messageRefOf, NO_DELETIONS } from "../../memory/corrections/deletions";
import { chatKeyOf } from "../../memory/owner-requests/draft-contest";
import type { SubmittedRequestForOwner } from "../../memory/owner-requests/submitted-request-events";
import { OWNER_REQUESTS_VERSION } from "../../memory/owner-requests/submitted-request-events";
import { chatRefOf } from "../../memory/refs/refs";
import { CORRECTIONS } from "../../memory/store/memory-paths";
import { Correction } from "../../records/correction";
import {
  chatMessage,
  fakeMessaging,
  fakePeople,
} from "../../test-data/messaging-fake";
import type { ChatPeople, ChatReadDeps, MessagingSource } from "./chat-fold";
import { chatFoldReader } from "./chat-fold";
import type { ChatListAnswer, ChatRow } from "./chat-list";
import { chatListReader } from "./chat-list";
import type { CallSource } from "./chat-page";
import { chatPageReader } from "./chat-page";
import type { SuggestionChat, SuggestionDeps } from "./quick-suggestions";
import {
  readSuggestionPushes,
  suggestionNeedOf,
  suggestionPushIdOf,
  suggestionsFor,
} from "./quick-suggestions";
import type { SuggestionSyncDeps } from "./suggestion-sync";
import { startQuickSuggestions } from "./suggestion-sync";
import { adaptMessageToChatLanguage } from "./translate-text";

const NOW: Date = new Date("2026-12-09T12:00:00.000Z");
const DIGEST_LENGTH = 64;
const DELAY_SECONDS = 75;
const HELD_MINUTES = 5;
const SETTLE_SECONDS = 60;
const TEN_MINUTES = 10;
const ELEVEN_MINUTES = 11;
const THIRTY_MINUTES = 30;
const ARRIVAL_DELAY_MS: number = DELAY_SECONDS * SECOND;
const HELD_LOOK_MS: number = HELD_MINUTES * MIN;
const SETTLE_MS: number = SETTLE_SECONDS * SECOND;
const TEN_MIN: number = TEN_MINUTES * MIN;
const ELEVEN_MIN: number = ELEVEN_MINUTES * MIN;
const THIRTY_MIN: number = THIRTY_MINUTES * MIN;
const CHAT = "33600000009@s.whatsapp.net";
const GROUP = "120363000000000009@g.us";
const REF: string = chatRefOf("whatsapp", CHAT);
const GROUP_REF: string = chatRefOf("whatsapp", GROUP);
const KEY: string =
  chatKeyOf({ draft: { channel: "whatsapp", chat: CHAT, to: CHAT } }) ?? "";
const PUSH_M2: string = suggestionPushIdOf(REF, messageRefOf("whatsapp", "m2"));
const NO_VALUE: null = JSON.parse("null");

const ago = (ms: number): string => new Date(NOW.getTime() - ms).toISOString();
const ahead = (ms: number): string =>
  new Date(NOW.getTime() + ms).toISOString();
const flush = (): Promise<void> =>
  new Promise<void>((resolve): void => {
    setImmediate(resolve);
  });

const withDir = async (
  prefix: string,
  run: (dir: string) => Promise<void>
): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  try {
    await run(dir);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
};

const chatWith = (more: Partial<SuggestionChat> = {}): SuggestionChat => ({
  isGroup: false,
  languages: ["th"],
  marks: undefined,
  matter: NO_VALUE,
  messages: [
    chatMessage({ at: ago(MIN), id: "m2", text: "Dinner tonight?" }),
    chatMessage({ at: ago(TEN_MIN), fromMe: true, id: "m1", text: "Hi" }),
  ],
  name: "Mali",
  notify: "on",
  ownerNames: ["Tom"],
  person: "person:mali",
  ref: REF,
  source: "whatsapp",
  ...more,
});

const makeCard = (
  more: Partial<SubmittedRequestForOwner> = {}
): SubmittedRequestForOwner => ({
  asker: "agent_service",
  at: ago(MIN),
  context: "Reply to Mali",
  deadline: ahead(THIRTY_MIN),
  draft: {
    channel: "whatsapp",
    chat: CHAT,
    text: "See you at 8",
    to: "Mali",
  },
  id: "dec_000000000010",
  kind: "asked",
  links: [],
  onSilence: "wait",
  options: [
    { id: "send", label: "Send", outgoing: true },
    { id: "skip", label: "Skip" },
  ],
  question: "Send this?",
  schemaVersion: OWNER_REQUESTS_VERSION,
  state: "open",
  title: "Reply to Mali",
  ...more,
});

const blockedNotSent = (at: string): SubmittedRequestForOwner["notSent"] => ({
  at,
  error: "someone wrote since",
  id: "dec_000000000010",
  kind: "send-failed",
  schemaVersion: OWNER_REQUESTS_VERSION,
  wrote: { at, by: "Mali", id: "m2", text: "Dinner tonight?" },
});

const STYLE: {
  digest: string;
  lines: { kind: "chat"; quotes: never[]; text: string; writer: "owner" }[];
} = {
  digest: "s1",
  lines: [{ kind: "chat", quotes: [], text: "Short.", writer: "owner" }],
};

const READY_REPLY: {
  needed: true;
  suggestions: { bubbles: string[]; translations: null }[];
} = {
  needed: true,
  suggestions: [{ bubbles: ["See you at 8"], translations: NO_VALUE }],
};

interface Timer {
  fn: () => void;
  ms: number;
  stopped: boolean;
}

const makeSyncHarness = (
  dir: string,
  over: {
    cards?: () => SubmittedRequestForOwner[];
    chat?: () => SuggestionChat;
    isBadMoment?: () => boolean;
  } = {}
): {
  d: SuggestionSyncDeps;
  fire: (ms: number) => Promise<void>;
  pushed: Push[];
  requestsForOwner: () => void;
  timers: Timer[];
} => {
  const timers: Timer[] = [];
  const pushed: Push[] = [];
  let onRequests: () => void = (): undefined => undefined;
  const d: SuggestionSyncDeps = {
    ask: (): Promise<unknown> => Promise.resolve(READY_REPLY),
    cards: (): readonly SubmittedRequestForOwner[] => over.cards?.() ?? [],
    chat: (): Promise<{ chat: SuggestionChat; key: string }> =>
      Promise.resolve({ chat: over.chat?.() ?? chatWith(), key: KEY }),
    dir,
    isBadMoment: (): Promise<boolean> =>
      Promise.resolve(over.isBadMoment?.() ?? false),
    later: (ms: number, fn: () => void): (() => void) => {
      const t: Timer = { fn, ms, stopped: false };
      timers.push(t);
      return (): void => {
        t.stopped = true;
      };
    },
    now: (): Date => NOW,
    onOwnerRequests: (fn: () => void): (() => void) => {
      onRequests = fn;
      return (): undefined => undefined;
    },
    owner: (): { languages: readonly string[]; translateInto: string } => ({
      languages: ["en"],
      translateInto: "en",
    }),
    push: (p: Push): Promise<true> => {
      pushed.push(p);
      return Promise.resolve(true);
    },
    pushes: join(dir, "pushes.json"),
    settleMs: (): number => SETTLE_MS,
    style: (): Promise<typeof STYLE> => Promise.resolve(STYLE),
    watched: (): Promise<false> => Promise.resolve(false),
    wokenSince: (): boolean => false,
  };
  const fire = async (ms: number): Promise<void> => {
    const due = timers.filter((x: Timer): boolean => x.ms === ms && !x.stopped);
    for (const t of due) {
      t.stopped = true;
      t.fn();
    }
    await flush();
  };
  return {
    d,
    fire,
    pushed,
    requestsForOwner: (): void => onRequests(),
    timers,
  };
};

const makeSuggestionDeps = (
  dir: string,
  state: { asks: number; chat: SuggestionChat; styleCalls: number }
): SuggestionDeps => ({
  ask: (): Promise<unknown> => {
    state.asks += 1;
    return Promise.resolve(READY_REPLY);
  },
  cards: (): readonly SubmittedRequestForOwner[] => [],
  chat: (): Promise<{ chat: SuggestionChat; key: string }> =>
    Promise.resolve({ chat: state.chat, key: KEY }),
  dir,
  now: (): Date => NOW,
  owner: (): { languages: readonly string[]; translateInto: string } => ({
    languages: ["en"],
    translateInto: "en",
  }),
  style: (): Promise<typeof STYLE> => {
    state.styleCalls += 1;
    return Promise.resolve(STYLE);
  },
});

const makeFoldFixture = (): {
  deps: ChatReadDeps;
  state: {
    cards: SubmittedRequestForOwner[];
    nowMs: number;
    stamp: string;
  };
} => {
  const wa = fakeMessaging([
    { chat: CHAT, members: ["+33600000009"] },
    {
      chat: GROUP,
      isGroup: true,
      members: ["+33600000009", "+33600000002"],
      name: "Crew",
    },
  ]);
  wa.add(CHAT, {
    at: ago(MIN),
    id: "m2",
    sender: "+33600000009",
    text: "Dinner?",
  });
  wa.add(GROUP, {
    at: ago(MIN),
    id: "g1",
    sender: "+33600000002",
    text: "Who is in?",
  });
  const state: {
    cards: SubmittedRequestForOwner[];
    nowMs: number;
    stamp: string;
  } = { cards: [], nowMs: NOW.getTime(), stamp: "d0" };
  const sources: MessagingSource[] = [
    { label: "WhatsApp", messaging: wa.reads, name: "whatsapp" },
  ];
  const deps: ChatReadDeps = {
    cards: (): SubmittedRequestForOwner[] => state.cards,
    chatPictures: (): Record<string, string> => ({}),
    deletions: (): Deletions => NO_DELETIONS,
    fileTexts: (): ReadonlyMap<
      string,
      { durationMs?: number; text?: string }
    > => new Map(),
    handlePictures: (): Record<string, Record<string, string>> => ({}),
    now: (): Date => new Date(state.nowMs),
    ownerRequestsStamp: (): string => state.stamp,
    people: (): Promise<ChatPeople> =>
      Promise.resolve(
        fakePeople(
          { "+33600000009": "person:mali" },
          { "person:mali": { name: "Mali" } }
        )
      ),
    peopleStamp: (): string => "p0",
    sources: (): MessagingSource[] => sources,
    sync: (_after: number, names: readonly string[]) => ({
      moved: [],
      reach: new Map(
        names.map((n: string): [string, { state: "unknown" }] => [
          n,
          { state: "unknown" },
        ])
      ),
      seq: 0,
    }),
  };
  return { deps, state };
};

const listRowsOf = (
  answer: ChatListAnswer
): Exclude<ChatListAnswer, { unchanged: true }> => {
  if ("unchanged" in answer) {
    throw new Error("expected changed chat list");
  }
  return answer;
};

const deliveredAndContestedCards = (
  proactiveReply?: SubmittedRequestForOwner["proactiveReply"]
): SubmittedRequestForOwner[] => [
  makeCard({
    agent: "agt_1",
    ask: "Reply",
    delivered: {
      at: ago(MIN),
      id: "dec_delivered",
      kind: "delivered",
      schemaVersion: OWNER_REQUESTS_VERSION,
      verdict: "deliver",
    },
    draft: {
      channel: "whatsapp",
      chat: CHAT,
      text: "Delivered reply",
      to: "Mali",
      translation: "Translated reply",
    },
    id: "dec_delivered",
    proactiveReply,
    state: "open",
  }),
  makeCard({
    agent: "agt_2",
    ask: "Contest",
    contests: "dec_delivered",
    draft: {
      channel: "whatsapp",
      chat: CHAT,
      text: "Contested reply",
      to: "Mali",
    },
    id: "dec_waiting",
    state: "waiting",
  }),
];

const withdrawnAndTypedCards = (): SubmittedRequestForOwner[] => [
  makeCard({ id: "dec_delivered", state: "withdrawn" }),
  makeCard({ agent: "agt_1", ask: "Held", id: "dec_held", state: "held" }),
  makeCard({
    draft: {
      channel: "whatsapp",
      chat: CHAT,
      text: "Typed reply",
      to: "Mali",
    },
    id: "dec_typed",
    origin: "typed",
    state: "open",
  }),
];

const rowDraftByRef = (
  answer: ChatListAnswer,
  ref: string
): ChatRow["draft"] | undefined =>
  listRowsOf(answer).chats.find((r): boolean => r.ref === ref)?.draft;

describe("agent-replies chat-open suppression", () => {
  it("suppresses open suggestions for 1:1 and group chats when on, keeps suggestionNeedOf ungated and translation working, and rolls back when off", async () => {
    await withDir("agent-replies-open-", async (dir: string): Promise<void> => {
      using flag = spyOn(
        await import("../../core/settings"),
        "isAgentRepliesOn"
      ).mockReturnValue(true);
      const state = { asks: 0, chat: chatWith(), styleCalls: 0 };
      const deps = makeSuggestionDeps(dir, state);
      const oneToOne = await suggestionsFor(REF, deps);
      state.chat = chatWith({
        isGroup: true,
        messages: [chatMessage({ at: ago(MIN), id: "g1", text: "Dinner?" })],
      });
      const group = await suggestionsFor(REF, deps);
      const adapted = await adaptMessageToChatLanguage(
        { chat: REF, into: "th", text: "See you at 8" },
        {
          ask: (): Promise<unknown> => Promise.resolve({ text: "เจอกัน" }),
          chat: deps.chat,
          style: (): Promise<typeof STYLE> => Promise.resolve(STYLE),
        }
      );
      flag.mockReturnValue(false);
      expect([
        suggestionNeedOf(chatWith(), [], KEY, NOW),
        oneToOne.state,
        group.state,
        state.styleCalls,
        adapted.text,
        (await suggestionsFor(REF, deps)).state,
        state.styleCalls,
      ]).toStrictEqual([undefined, "none", "none", 0, "เจอกัน", "ready", 1]);
    });
  });
});

const arriveAndFire = async (
  s: ReturnType<typeof makeSyncHarness>,
  q: ReturnType<typeof startQuickSuggestions>,
  ms: number
): Promise<void> => {
  q.arrived([REF]);
  await flush();
  await s.fire(ms);
};

const REMOVAL_LIMIT = 100;
const seedExtraPushes = (path: string): string[] => {
  const existing = readSuggestionPushes(path);
  const ids = Array.from({ length: REMOVAL_LIMIT }, (_, i) =>
    suggestionPushIdOf(REF, messageRefOf("whatsapp", `extra-${i}`))
  );
  writeJson(path, {
    ...existing,
    ...Object.fromEntries(ids.map((id) => [id, existing[PUSH_M2]])),
  });
  return ids;
};

describe("agent-replies sync push suppression", () => {
  it("drops held pushes during a bad moment when agent replies turn on", async () => {
    await withDir("agent-replies-held-", async (dir: string): Promise<void> => {
      let state = { isBad: true, isOn: false };
      using flag = spyOn(
        await import("../../core/settings"),
        "isAgentRepliesOn"
      ).mockImplementation((): boolean => state.isOn);
      const s = makeSyncHarness(dir, {
        isBadMoment: (): boolean => state.isBad,
      });
      const q = startQuickSuggestions(s.d);
      await arriveAndFire(s, q, ARRIVAL_DELAY_MS);
      state = { isBad: false, isOn: true };
      await s.fire(HELD_LOOK_MS);
      q.stop();
      expect([
        readSuggestionPushes(s.d.pushes),
        s.pushed,
        Boolean(flag),
      ]).toStrictEqual([{}, [], true]);
    });
  });

  it("retracts every shown suggestion in relay-sized batches when agent replies turn on", async () => {
    await withDir("retract-", async (dir: string): Promise<void> => {
      let isOn = false;
      using flag = spyOn(
        await import("../../core/settings"),
        "isAgentRepliesOn"
      ).mockImplementation((): boolean => isOn);
      const s = makeSyncHarness(dir);
      const q = startQuickSuggestions(s.d);
      await arriveAndFire(s, q, ARRIVAL_DELAY_MS);
      const ids = seedExtraPushes(s.d.pushes);
      isOn = true;
      await s.fire(HELD_LOOK_MS);
      q.stop();
      expect([
        s.pushed.slice(1),
        readSuggestionPushes(s.d.pushes),
        Boolean(flag),
      ]).toStrictEqual([
        [
          {
            kind: "requestsForOwner.removed",
            removed: [PUSH_M2, ...ids.slice(0, -1)],
          },
          { kind: "requestsForOwner.removed", removed: ids.slice(-1) },
        ],
        {},
        true,
      ]);
    });
  });
});

const blockedCard = (): SubmittedRequestForOwner =>
  makeCard({
    id: "dec_blocked_on",
    notSent: blockedNotSent(ago(0)),
    origin: "typed",
  });

const openArrivalTimers = (timers: Timer[]): Timer[] =>
  timers.filter(
    (t: Timer): boolean =>
      (t.ms === ARRIVAL_DELAY_MS || t.ms === 0) && !t.stopped
  );

const runBlockSuppression = async (
  s: ReturnType<typeof makeSyncHarness>,
  cards: SubmittedRequestForOwner[],
  rollback: () => void
): Promise<Timer[]> => {
  const q = startQuickSuggestions(s.d);
  q.arrived([REF, GROUP_REF]);
  cards.push(blockedCard());
  s.requestsForOwner();
  rollback();
  s.requestsForOwner();
  await flush();
  const active = openArrivalTimers(s.timers);
  q.stop();
  return active;
};

describe("agent-replies arrival and block suppression", () => {
  it("blocks 1:1 and group arrivals and blocks while on, and never replays old blocks on rollback", async () => {
    await withDir(
      "agent-replies-block-",
      async (dir: string): Promise<void> => {
        let isOn = true;
        const cards: SubmittedRequestForOwner[] = [];
        const chats = [chatWith(), chatWith({ isGroup: true, ref: GROUP_REF })];
        using flag = spyOn(
          await import("../../core/settings"),
          "isAgentRepliesOn"
        ).mockImplementation((): boolean => isOn);
        const s = makeSyncHarness(dir, {
          cards: (): SubmittedRequestForOwner[] => cards,
          chat: (): SuggestionChat => chats.shift() ?? chatWith(),
        });
        const remaining = await runBlockSuppression(s, cards, () => {
          isOn = false;
        });
        expect([remaining, Boolean(flag)]).toStrictEqual([[], true]);
      }
    );
  });
});

describe("agent-replies active-card suppression", () => {
  it("suppresses suggestions and retracts stale pushes under held, pending or contested agent requests when off", async () => {
    await withDir(
      "agent-replies-active-",
      async (dir: string): Promise<void> => {
        const cards: SubmittedRequestForOwner[] = [];
        const s = makeSyncHarness(dir, {
          cards: (): SubmittedRequestForOwner[] => cards,
        });
        const q = startQuickSuggestions(s.d);
        await arriveAndFire(s, q, ARRIVAL_DELAY_MS);
        cards.push(makeCard({ id: "dec_held_live", state: "held" }));
        s.requestsForOwner();
        await flush();
        q.stop();
        expect([
          suggestionNeedOf(chatWith(), cards, KEY, NOW),
          suggestionNeedOf(
            chatWith(),
            [makeCard({ contests: "dec_other", state: "waiting" })],
            KEY,
            NOW
          ),
          s.pushed.slice(1),
          readSuggestionPushes(s.d.pushes),
        ]).toStrictEqual([
          "A draft is on its way",
          "A draft is on its way",
          [{ kind: "requestsForOwner.removed", removed: [PUSH_M2] }],
          {},
        ]);
      }
    );
  });
});

describe("agent reply decisions in chat", () => {
  it("keeps approval and editing of attachments on the full card", async () => {
    const { deps, state } = makeFoldFixture();
    const page = chatPageReader(chatFoldReader(deps), (): CallSource[] => []);
    state.cards = deliveredAndContestedCards();
    const draft = state.cards[0]?.draft;
    if (!draft) {
      throw new Error("missing test draft");
    }
    draft.files = [
      {
        name: "report.pdf",
        mime: "application/pdf",
        size: 1,
        path: "/tmp/report.pdf",
        sha256: "0".repeat(DIGEST_LENGTH),
      },
    ];
    expect((await page({ chat: REF })).draft).toMatchObject({
      requestForOwner: "dec_delivered",
      options: [],
      bubbles: [],
      translations: NO_VALUE,
    });
  });

  it("preserves a choice that needs a note on the real chat page", async () => {
    const { deps, state } = makeFoldFixture();
    state.cards = deliveredAndContestedCards();
    const note = { id: "note", label: "Explain", takes: "note" } as const;
    state.cards[0]?.options.push(note);
    const page = chatPageReader(chatFoldReader(deps), (): CallSource[] => []);
    expect((await page({ chat: REF })).draft?.options.at(-1)).toMatchObject(
      note
    );
  });
});

const laterFixture = (): ReturnType<typeof makeFoldFixture> & {
  list: ReturnType<typeof chatListReader>;
  page: ReturnType<typeof chatPageReader>;
  later: (until: string) => void;
} => {
  const { deps, state } = makeFoldFixture();
  const fold = chatFoldReader(deps);
  const list = chatListReader(fold);
  const page = chatPageReader(fold, (): CallSource[] => []);
  state.cards = deliveredAndContestedCards();
  const later = (until: string): void =>
    appendJsonl(CORRECTIONS, Correction, [
      {
        at: NOW.toISOString(),
        kind: "deferred",
        ref: "dec_delivered",
        schemaVersion: 1,
        until,
      },
    ]);
  onTestFinished(() => later(NOW.toISOString()));
  return { deps, state, list, page, later };
};
describe("agent reply Later", () => {
  it("hides a deferred reply after restart and restores it on undo", async () => {
    const { deps, page, later } = laterFixture();
    later(ahead(MIN));
    const fresh = chatPageReader(chatFoldReader(deps), (): CallSource[] => []);
    expect((await fresh({ chat: REF })).draft).toBeNull();
    expect((await page({ chat: REF })).draft).toBeNull();
    later(NOW.toISOString());
    expect((await page({ chat: REF })).draft).not.toBeNull();
  });
  it("updates the list and page on defer and expiry with no request write", async () => {
    const { state, list, page, later } = laterFixture();
    const before = listRowsOf(await list({}, true));
    expect((await page({ chat: REF })).draft).not.toBeNull();
    later(ahead(MIN));
    const hidden = listRowsOf(await list({ ifNot: before.version }, true));
    expect(rowDraftByRef(hidden, REF)).toBeNull();
    expect((await page({ chat: REF })).draft).toBeNull();
    state.nowMs += MIN;
    expect((await page({ chat: REF })).draft).not.toBeNull();
    expect(
      rowDraftByRef(await list({ ifNot: hidden.version }, true), REF)
    ).not.toBeNull();
  });
});

describe("chat list and page pending draft timeout invalidation", () => {
  it("evicts an outdated reply from a warm list and page without a request log append", async () => {
    using current = spyOn(
      await import("../../memory/owner-requests/proactive-reply"),
      "isReplyVisible"
    ).mockReturnValue(true);
    const { deps, state } = makeFoldFixture();
    const fold = chatFoldReader(deps);
    const list = chatListReader(fold);
    const page = chatPageReader(fold, (): CallSource[] => []);
    state.cards = deliveredAndContestedCards({
      trigger: messageRefOf("whatsapp", "m2"),
      refs: [GROUP_REF],
      digest: "0".repeat(DIGEST_LENGTH),
    });
    const before = listRowsOf(await list({}, true));
    expect(rowDraftByRef(before, REF)?.requestForOwner).toBe("dec_delivered");
    current.mockReturnValue(false);
    expect([
      rowDraftByRef(await list({ ifNot: before.version }, true), REF),
      (await page({ chat: REF })).draft,
    ]).toStrictEqual([NO_VALUE, NO_VALUE]);
  });

  it("hides pending agent drafts until past PENDING_FOR, invalidating warm caches on clock transition", async () => {
    const { deps, state } = makeFoldFixture();
    const fold = chatFoldReader(deps);
    const list = chatListReader(fold);
    const page = chatPageReader(fold, (): CallSource[] => []);
    state.cards = [
      makeCard({ agent: "agt_1", ask: "Reply", id: "dec_pending" }),
    ];
    const pending = listRowsOf(await list({}, true));
    const pendingPage = await page({ chat: REF });
    state.nowMs = NOW.getTime() + ELEVEN_MIN;
    const timedOut = await list({ ifNot: pending.version }, true);
    expect([
      rowDraftByRef(pending, REF),
      pendingPage.draft,
      rowDraftByRef(timedOut, REF),
      (await page({ chat: REF })).draft?.requestForOwner,
    ]).toStrictEqual([
      NO_VALUE,
      NO_VALUE,
      { by: "agent", preview: "See you at 8", requestForOwner: "dec_pending" },
      "dec_pending",
    ]);
  });
});

describe("chat list and page held, contested and typed draft visibility", () => {
  it("hides contested and held agent drafts, keeps delivered drafts over contested ones, and preserves owner typed drafts", async () => {
    const { deps, state } = makeFoldFixture();
    const fold = chatFoldReader(deps);
    const list = chatListReader(fold);
    const page = chatPageReader(fold, (): CallSource[] => []);
    state.cards = deliveredAndContestedCards();
    const delivered = listRowsOf(await list({}, true));
    const deliveredPage = await page({ chat: REF });
    state.stamp = "d2";
    state.cards = withdrawnAndTypedCards();
    expect([
      rowDraftByRef(delivered, REF),
      deliveredPage.draft?.translations,
      rowDraftByRef(await list({ ifNot: delivered.version }, true), REF),
    ]).toStrictEqual([
      {
        by: "agent",
        preview: "Delivered reply",
        requestForOwner: "dec_delivered",
      },
      ["Translated reply"],
      { by: "agent", preview: "Typed reply", requestForOwner: "dec_typed" },
    ]);
  });
});

describe("chat list suggestion preview suppression", () => {
  it("hides all suggestion previews in list when on, moves version on toggle, and suppresses stale suggestions under held cards when off", async () => {
    const { deps, state } = makeFoldFixture();
    const suggested = new Map([
      [REF, { forMessage: messageRefOf("whatsapp", "m2"), preview: "1:1 sug" }],
      [
        GROUP_REF,
        { forMessage: messageRefOf("whatsapp", "g1"), preview: "Group sug" },
      ],
    ]);
    const list = chatListReader(chatFoldReader(deps), () => suggested);
    const before = listRowsOf(await list({}, true));
    using flag = spyOn(
      await import("../../core/settings"),
      "isAgentRepliesOn"
    ).mockReturnValue(true);
    const whileOn = listRowsOf(await list({ ifNot: before.version }, true));
    flag.mockReturnValue(false);
    state.stamp = "d-held";
    state.cards = [
      makeCard({ agent: "agt_1", ask: "Reply", id: "dec_held", state: "held" }),
    ];
    expect([
      rowDraftByRef(before, REF)?.by,
      rowDraftByRef(whileOn, REF),
      rowDraftByRef(whileOn, GROUP_REF),
      rowDraftByRef(await list({ ifNot: whileOn.version }, true), REF),
      rowDraftByRef(await list({}, true), GROUP_REF)?.by,
    ]).toStrictEqual([
      "suggestion",
      NO_VALUE,
      NO_VALUE,
      NO_VALUE,
      "suggestion",
    ]);
  });
});
