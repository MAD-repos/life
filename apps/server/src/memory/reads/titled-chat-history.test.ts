import { describe, expect, it, setSystemTime } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DAY } from "../../core/clock";
import type { SourceEvent } from "../../records/source";
import type { ChatTakes, Descriptor } from "../../sources/shared/contract";
import { fakeMessaging } from "../../test-data/messaging-fake";
import type { TitledChat } from "../people/person-units";
import { readChatsTitled, readChatUnits } from "../people/person-units";
import { readPeople } from "../people/read-people";
import { reindex } from "../search/index-writer";
import { CORRECTIONS, INDEX, UNITS } from "../store/memory-paths";
import { messageUnits } from "../units/build-units";
import { PAGE } from "./chat-events";
import { readChatsPage, readTitledChatLines } from "./words";

const NOW_ISO = "2026-12-07T12:00:00.000Z";
const HOUR_MS = 3_600_000;
const OLD_DAYS_AGO = 210;
const EXTRA_OVER_PAGE = 5;
const BEFORE_CURSOR_RE = /`before` (?<cursor>[^\s)]+)/u;

const msg = (o: {
  at: string;
  chat: string;
  chatName: string;
  id: string;
  source: "messenger" | "whatsapp";
  text: string;
}): SourceEvent => ({
  at: o.at,
  chat: o.chat,
  chatName: o.chatName,
  fromMe: false,
  id: o.id,
  sender: "Sam Porter",
  source: o.source,
  text: o.text,
});

const sourceOver =
  (events: SourceEvent[]) =>
  (from: Date, to?: Date): SourceEvent[] =>
    events.filter(
      (e) =>
        e.at >= from.toISOString() &&
        (to === undefined || e.at < to.toISOString())
    );

const writeIndexedUnits = async (events: SourceEvent[]): Promise<void> => {
  await rm(UNITS, { force: true, recursive: true });
  await rm(INDEX, { force: true });
  const units = messageUnits(events, (await readPeople()).resolve).map(
    (b) => b.unit
  );
  await mkdir(UNITS, { recursive: true });
  await mkdir(dirname(INDEX), { recursive: true });
  const byDay = Map.groupBy(units, (u) => u.date);
  await Promise.all(
    [...byDay].map(([day, list]) =>
      writeFile(
        join(UNITS, `${day}.jsonl`),
        list.map((u) => `${JSON.stringify(u)}\n`).join("")
      )
    )
  );
  await reindex();
};

const withIndexed = async (
  events: SourceEvent[],
  run: () => Promise<void>,
  nowIso = NOW_ISO
): Promise<void> => {
  setSystemTime(new Date(nowIso));
  try {
    await writeIndexedUnits(events);
    await run();
  } finally {
    setSystemTime();
    await rm(UNITS, { force: true, recursive: true });
    await rm(INDEX, { force: true });
  }
};

const SEND_LIMIT_MS = 1000;
const CHAT_TAKES: ChatTakes = {
  edit: false,
  file: true,
  mentions: false,
  reaction: false,
  readReceipts: false,
  reply: true,
  typing: false,
  unsend: false,
};

const sendableDescriptor = (
  name: "messenger" | "whatsapp",
  label: string,
  heldChats: readonly string[],
  messaging?: Descriptor["messaging"]
): Descriptor => ({
  kind: "chat",
  label,
  ...(messaging === undefined ? {} : { messaging }),
  name,
  send: {
    block: (): Promise<undefined> => Promise.resolve(undefined),
    holds: (ids: readonly string[]): string[] =>
      ids.filter((id) => heldChats.includes(id)),
    limitMs: (): number => SEND_LIMIT_MS,
    refusal: (): Promise<undefined> => Promise.resolve(undefined),
    send: (): Promise<string[]> => Promise.resolve(["sent_1"]),
    takes: (): ChatTakes => CHAT_TAKES,
  },
  silentAfter: 0,
});

describe("titled chat full-history reads (babysit-2026-12-09-titled-chat-history)", () => {
  it("finds older titled chats beyond 7 days without from and lists every matched chat in header", async () => {
    const now = Date.parse(NOW_ISO);
    const waEvent = msg({
      at: new Date(now - 2 * DAY).toISOString(),
      chat: "!wa-stable",
      chatName: "Harbor Stable",
      id: "wa-1",
      source: "whatsapp",
      text: "Recent update",
    });
    const msgrEvent = msg({
      at: new Date(now - OLD_DAYS_AGO * DAY).toISOString(),
      chat: "!msgr-stable",
      chatName: "Harbor Stable",
      id: "ms-1",
      source: "messenger",
      text: "Earlier booking",
    });
    const sources = {
      messenger: sourceOver([msgrEvent]),
      whatsapp: sourceOver([waEvent]),
    };
    await withIndexed([waEvent, msgrEvent], async () => {
      const page =
        (await readChatsPage({ who: "Harbor Stable" }, sources)) ?? "";
      expect(page).toContain("From the first to ");
      expect(page).not.toContain("no `from`");
      expect(page).toContain("[id wa-1]");
      expect(page).toContain("[id ms-1]");
      expect(page).toContain(
        '(matched chat: whatsapp !wa-stable "Harbor Stable"'
      );
      expect(page).toContain(
        '(matched chat: messenger !msgr-stable "Harbor Stable"'
      );
      const emptyRange =
        (await readChatsPage(
          { from: "2020-01-01", to: "2020-01-02", who: "Harbor Stable" },
          sources
        )) ?? "";
      expect(emptyRange).toContain("matched chat: messenger !msgr-stable");
      expect(emptyRange).not.toContain("don't know");
    });
  });
});

describe("titled chat pagination (babysit-2026-12-09-titled-chat-history)", () => {
  it("keeps older matched chat in header when a newer chat fills a page and pages back with before", async () => {
    const now = Date.parse(NOW_ISO);
    const oldEvent = msg({
      at: new Date(now - OLD_DAYS_AGO * DAY).toISOString(),
      chat: "!msgr-stable",
      chatName: "Harbor Stable",
      id: "ms-old",
      source: "messenger",
      text: "Sendable older thread",
    });
    const busyCount = PAGE + EXTRA_OVER_PAGE;
    const busyEvents = Array.from({ length: busyCount }, (_, i) =>
      msg({
        at: new Date(now - 2 * DAY - (busyCount - i) * HOUR_MS).toISOString(),
        chat: "!wa-stable",
        chatName: "Harbor Stable",
        id: `wa-${i}`,
        source: "whatsapp",
        text: `Note ${i}`,
      })
    );
    const sources = {
      messenger: sourceOver([oldEvent]),
      whatsapp: sourceOver(busyEvents),
    };
    await withIndexed([oldEvent, ...busyEvents], async () => {
      const firstPage =
        (await readChatsPage({ who: "Harbor Stable" }, sources)) ?? "";
      expect(firstPage).toContain("matched chat: messenger !msgr-stable");
      const cursor = BEFORE_CURSOR_RE.exec(firstPage)?.groups?.cursor;
      expect(cursor).toBeDefined();
      const secondPage =
        (await readChatsPage(
          { before: cursor, who: "Harbor Stable" },
          sources
        )) ?? "";
      expect(secondPage).toContain("[id ms-old]");
    });
  });
});

describe("titled chat sendability and source isolation (babysit-2026-12-09-titled-chat-history)", () => {
  it("shows sendability per matched chat source and isolates identical keys across sources", async () => {
    const now = Date.parse(NOW_ISO);
    const waEvent = msg({
      at: new Date(now - 2 * DAY).toISOString(),
      chat: "!shared-key",
      chatName: "Harbor Stable",
      id: "same-wa",
      source: "whatsapp",
      text: "WA side",
    });
    const msEvent = msg({
      at: new Date(now - OLD_DAYS_AGO * DAY).toISOString(),
      chat: "!shared-key",
      chatName: "Harbor Stable",
      id: "same-ms",
      source: "messenger",
      text: "Messenger side",
    });
    await withIndexed([waEvent, msEvent], () => {
      const titled: TitledChat[] = readChatsTitled("Harbor Stable", [
        "whatsapp",
        "messenger",
      ]);
      expect(titled).toHaveLength(2);
      const onlyMsgrUnits = readChatUnits(
        [{ key: "!shared-key", source: "messenger" }],
        { count: 10 }
      );
      expect(onlyMsgrUnits.map((u) => u.source)).toStrictEqual(["messenger"]);
      expect(readChatUnits([], { count: 10 })).toStrictEqual([]);
      expect(readChatUnits(titled, { count: 0 })).toStrictEqual([]);
      const lines = readTitledChatLines(titled, [
        sendableDescriptor("messenger", "Messenger", ["!shared-key"]),
        sendableDescriptor("whatsapp", "WhatsApp", []),
      ]);
      expect(lines.find((l) => l.includes("messenger !shared-key"))).toContain(
        "(Messenger:"
      );
      expect(
        lines.find((l) => l.includes("whatsapp !shared-key"))
      ).not.toContain("(WhatsApp:");
      return Promise.resolve();
    });
  });
});

const makeLiveStableFixture = (): {
  events: SourceEvent[];
  liveDesc: Descriptor;
} => {
  const oldAt = "2026-05-14T08:30:00.000Z";
  const afterAt = "2026-12-13T10:00:00.000Z";
  const events = [
    msg({
      at: oldAt,
      chat: "!msgr-unindexed",
      chatName: "Harbor Stable",
      id: "ms-unindexed-1",
      source: "messenger",
      text: "Private riding course details",
    }),
    msg({
      at: afterAt,
      chat: "!msgr-future",
      chatName: "Harbor Stable",
      id: "ms-future-1",
      source: "messenger",
      text: "Future message after cutoff",
    }),
  ];
  const liveMsgr = fakeMessaging([
    { chat: "!msgr-unindexed", members: ["u1"], name: "Harbor Stable" },
    { chat: "!msgr-future", members: ["u2"], name: "Harbor Stable" },
  ]);
  liveMsgr.add("!msgr-unindexed", { at: oldAt, id: "ms-unindexed-1" });
  liveMsgr.add("!msgr-unindexed", { at: afterAt, id: "ms-unindexed-2" });
  liveMsgr.add("!msgr-future", { at: afterAt, id: "ms-future-1" });
  return {
    events,
    liveDesc: sendableDescriptor(
      "messenger",
      "Messenger",
      ["!msgr-unindexed"],
      liveMsgr.reads
    ),
  };
};

const makeMixedPaginationFixture = (): {
  indexed: SourceEvent[];
  liveDesc: Descriptor;
  newer: SourceEvent;
} => {
  const baseMs = Date.parse("2026-04-01T00:00:00.000Z");
  const indexed = Array.from({ length: PAGE + 1 }, (_, i) =>
    msg({
      at: new Date(baseMs + i * HOUR_MS).toISOString(),
      chat: "!wa-older",
      chatName: "Harbor Stable",
      id: `wa-old-${i}`,
      source: "whatsapp",
      text: `Older note ${i}`,
    })
  );
  const newerAt = "2026-05-14T08:30:00.000Z";
  const newer = msg({
    at: newerAt,
    chat: "!msgr-newer",
    chatName: "Harbor Stable",
    id: "ms-newer",
    source: "messenger",
    text: "Newer unindexed booking",
  });
  const liveMsgr = fakeMessaging([
    { chat: "!msgr-newer", members: ["u1"], name: "Harbor Stable" },
  ]);
  liveMsgr.add("!msgr-newer", { at: newerAt, id: "ms-newer" });
  return {
    indexed,
    liveDesc: sendableDescriptor(
      "messenger",
      "Messenger",
      ["!msgr-newer"],
      liveMsgr.reads
    ),
    newer,
  };
};

const ID_PAD = 3;

const makeTiedUnindexedFixture = (): {
  events: SourceEvent[];
  liveDesc: Descriptor;
} => {
  const tiedAt = "2026-05-14T10:00:00.000Z";
  const olderAt = "2026-05-14T09:59:59.000Z";
  const tied = Array.from({ length: PAGE + EXTRA_OVER_PAGE }, (_, i) =>
    msg({
      at: tiedAt,
      chat: "!msgr-tied",
      chatName: "Harbor Stable",
      id: `tie-${String(i).padStart(ID_PAD, "0")}`,
      source: "messenger",
      text: `Burst ${i}`,
    })
  );
  const older = msg({
    at: olderAt,
    chat: "!msgr-tied",
    chatName: "Harbor Stable",
    id: "tie-older",
    source: "messenger",
    text: "Earlier message before burst",
  });
  const liveMsgr = fakeMessaging([
    { chat: "!msgr-tied", members: ["u1"], name: "Harbor Stable" },
  ]);
  for (const e of [older, ...tied]) {
    liveMsgr.add("!msgr-tied", { at: e.at, id: e.id });
  }
  return {
    events: [older, ...tied],
    liveDesc: sendableDescriptor(
      "messenger",
      "Messenger",
      ["!msgr-tied"],
      liveMsgr.reads
    ),
  };
};

describe("titled chat live discovery for unindexed bridge threads (babysit-2026-12-09-titled-chat-live-discovery)", () => {
  it("discovers unindexed live-bridge chats, reads their messages, and enforces before cutoff without future leaks", async () => {
    const { events, liveDesc } = makeLiveStableFixture();
    await withIndexed([], async () => {
      const page =
        (await readChatsPage(
          { before: "2026-12-09T13:35:00.000Z", who: "Harbor Stable" },
          { messenger: sourceOver(events) },
          [liveDesc]
        )) ?? "";
      expect(page).toContain(
        '(matched chat: messenger !msgr-unindexed "Harbor Stable", last 2026-05-14 (Messenger:'
      );
      expect(page).toContain("[id ms-unindexed-1]");
      expect(page).not.toContain("!msgr-future");
      expect(page).not.toContain("ms-future-1");
    });
  });

  it("merges newer unindexed live messages before paging when indexed chats already hold a full page", async () => {
    const { indexed, liveDesc, newer } = makeMixedPaginationFixture();
    const sources = {
      messenger: sourceOver([newer]),
      whatsapp: sourceOver(indexed),
    };
    await withIndexed(indexed, async () => {
      const page =
        (await readChatsPage({ who: "Harbor Stable" }, sources, [liveDesc])) ??
        "";
      expect(page).toContain("[id ms-newer]");
      expect(page).toContain("matched chat: messenger !msgr-newer");
    });
  });
});

const AFTER_DEC9_ISO = "2026-12-10T12:00:00.000Z";
const MINUTE_MS = 60_000;

const waMsg = (
  id: string,
  chat: string,
  chatName: string,
  at: string
): SourceEvent => msg({ at, chat, chatName, id, source: "whatsapp", text: id });

const makeSameDayCutoffEvents = (): SourceEvent[] => [
  waMsg("wa-bef-1", "!wa-before", "Harbor Stable", "2026-12-09T11:59:59.000Z"),
  waMsg("wa-ex-1", "!wa-exact", "Harbor Stable", "2026-12-09T12:00:00.000Z"),
  waMsg(
    "wa-fut-1",
    "!wa-future-day",
    "Harbor Stable",
    "2026-12-09T15:00:00.000Z"
  ),
  waMsg(
    "wa-pri-1",
    "!wa-prior-day",
    "Harbor Stable",
    "2026-12-05T10:00:00.000Z"
  ),
  waMsg(
    "wa-pri-2",
    "!wa-prior-day",
    "Harbor Stable",
    "2026-12-09T15:00:00.000Z"
  ),
];

const makeRenamedCutoffEvents = (): SourceEvent[] => [
  waMsg(
    "wa-rb-1",
    "!wa-renamed-before",
    "Old Harbor",
    "2026-12-05T10:00:00.000Z"
  ),
  waMsg(
    "wa-rb-2",
    "!wa-renamed-before",
    "New Harbor",
    "2026-12-09T10:00:00.000Z"
  ),
  waMsg("wa-ra-1", "!wa-renamed-after", "Old Quay", "2026-12-05T10:00:00.000Z"),
  waMsg(
    "wa-ra-2",
    "!wa-renamed-after",
    "New Harbor",
    "2026-12-09T15:00:00.000Z"
  ),
];

const makeStickerGapFixture = (): {
  events: SourceEvent[];
  liveDesc: Descriptor;
} => {
  const olderAt = "2026-05-14T08:00:00.000Z";
  const baseMs = Date.parse("2026-05-14T09:00:00.000Z");
  const realMsg = msg({
    at: olderAt,
    chat: "!msgr-stickers",
    chatName: "Harbor Stable",
    id: "ms-real-old",
    source: "messenger",
    text: "Actual booking text behind stickers",
  });
  const liveMsgr = fakeMessaging([
    { chat: "!msgr-stickers", members: ["u1"], name: "Harbor Stable" },
  ]);
  liveMsgr.add("!msgr-stickers", { at: olderAt, id: "ms-real-old" });
  for (let i = 0; i < PAGE + EXTRA_OVER_PAGE; i += 1) {
    liveMsgr.add("!msgr-stickers", {
      at: new Date(baseMs + i * MINUTE_MS).toISOString(),
      id: `stk-${String(i).padStart(ID_PAD, "0")}`,
    });
  }
  return {
    events: [realMsg],
    liveDesc: sendableDescriptor(
      "messenger",
      "Messenger",
      ["!msgr-stickers"],
      liveMsgr.reads
    ),
  };
};

const makePartialProbeFailureFixture = (): {
  events: SourceEvent[];
  liveDesc: Descriptor;
} => {
  const oldAt = "2026-05-14T08:30:00.000Z";
  const afterAt = "2026-12-13T10:00:00.000Z";
  const okEvent = msg({
    at: oldAt,
    chat: "!msgr-ok",
    chatName: "Harbor Stable",
    id: "ms-ok-1",
    source: "messenger",
    text: "Healthy chat survives sibling probe error",
  });
  const liveMsgr = fakeMessaging([
    { chat: "!msgr-boom", members: ["u1"], name: "Harbor Stable" },
    { chat: "!msgr-ok", members: ["u2"], name: "Harbor Stable" },
  ]);
  liveMsgr.add("!msgr-boom", { at: afterAt, id: "ms-boom-1" });
  liveMsgr.add("!msgr-ok", { at: oldAt, id: "ms-ok-1" });
  const reads = {
    ...liveMsgr.reads,
    page: (
      chat: string,
      at: Parameters<NonNullable<Descriptor["messaging"]>["page"]>[1],
      limit: number
    ): ReturnType<NonNullable<Descriptor["messaging"]>["page"]> => {
      if (chat === "!msgr-boom") {
        throw new Error("boom");
      }
      return liveMsgr.reads.page(chat, at, limit);
    },
  };
  return {
    events: [okEvent],
    liveDesc: sendableDescriptor("messenger", "Messenger", ["!msgr-ok"], reads),
  };
};

const makeRenamedLiveDesc = (events: readonly SourceEvent[]): Descriptor => {
  const liveWa = fakeMessaging([
    { chat: "!wa-renamed-before", members: ["u1"], name: "New Harbor" },
    { chat: "!wa-renamed-after", members: ["u2"], name: "New Harbor" },
  ]);
  for (const e of events) {
    liveWa.add(e.chat, { at: e.at, id: e.id });
  }
  return sendableDescriptor(
    "whatsapp",
    "WhatsApp",
    ["!wa-renamed-before", "!wa-renamed-after"],
    liveWa.reads
  );
};

const makeDeletedLiveFixture = (): {
  events: SourceEvent[];
  liveDesc: Descriptor;
} => {
  const oldAt = "2026-05-14T08:30:00.000Z";
  const newerAt = "2026-12-05T10:00:00.000Z";
  const events = [
    msg({
      at: oldAt,
      chat: "!msgr-del-all",
      chatName: "Harbor Stable",
      id: "m-del-all",
      source: "messenger",
      text: "Only message, deleted by owner",
    }),
    msg({
      at: oldAt,
      chat: "!msgr-del-latest",
      chatName: "Harbor Stable",
      id: "m-surv-1",
      source: "messenger",
      text: "Surviving earlier booking",
    }),
    msg({
      at: newerAt,
      chat: "!msgr-del-latest",
      chatName: "Deleted Harbor",
      id: "m-del-latest",
      source: "messenger",
      text: "Deleted newer message",
    }),
  ];
  const liveMsgr = fakeMessaging([
    { chat: "!msgr-del-all", members: ["u1"], name: "Harbor Stable" },
    { chat: "!msgr-del-latest", members: ["u2"], name: "Deleted Harbor" },
  ]);
  for (const e of events) {
    liveMsgr.add(e.chat, { at: e.at, id: e.id });
  }
  return {
    events,
    liveDesc: sendableDescriptor(
      "messenger",
      "Messenger",
      ["!msgr-del-all", "!msgr-del-latest"],
      liveMsgr.reads
    ),
  };
};

const withDeletions = async (
  refs: readonly string[],
  run: () => Promise<void>
): Promise<void> => {
  await mkdir(dirname(CORRECTIONS), { recursive: true });
  await writeFile(
    CORRECTIONS,
    `${JSON.stringify({
      at: "2026-12-06T00:00:00.000Z",
      cuts: [],
      kind: "deleted",
      oldHashes: [],
      refs,
      said: "remove messages",
      schemaVersion: 1,
      shown: [],
      withSources: false,
    })}\n`
  );
  try {
    await run();
  } finally {
    await rm(CORRECTIONS, { force: true });
  }
};

describe("titled chat same-day indexed cutoff (babysit-2026-12-09-titled-chat-live-discovery)", () => {
  it("enforces exclusive same-day before cutoff for before, exact, and after timestamps", async () => {
    const all = makeSameDayCutoffEvents();
    await withIndexed(
      all,
      async () => {
        const page =
          (await readChatsPage(
            { before: "2026-12-09T12:00:00.000Z", who: "Harbor Stable" },
            { whatsapp: sourceOver(all) },
            []
          )) ?? "";
        expect(page).toContain(
          '(matched chat: whatsapp !wa-before "Harbor Stable", last 2026-12-09)'
        );
        expect(page).toContain("[id wa-bef-1]");
        expect(page).not.toContain("!wa-exact");
        expect(page).not.toContain("!wa-future-day");
        expect(page).toContain(
          '(matched chat: whatsapp !wa-prior-day "Harbor Stable", last 2026-12-05)'
        );
        expect(page).toContain("[id wa-pri-1]");
        expect(page).not.toContain("[id wa-pri-2]");
      },
      AFTER_DEC9_ISO
    );
  });

  it("resolves historical titles across renames before and after cutoff with live messaging enabled", async () => {
    const all = makeRenamedCutoffEvents();
    const liveWa = makeRenamedLiveDesc(all);
    const sources = { whatsapp: sourceOver(all) };
    await withIndexed(
      all,
      async () => {
        const newPage =
          (await readChatsPage(
            { before: "2026-12-09T12:00:00.000Z", who: "New Harbor" },
            sources,
            [liveWa]
          )) ?? "";
        expect(newPage).toContain(
          '(matched chat: whatsapp !wa-renamed-before "New Harbor", last 2026-12-09'
        );
        expect(newPage).not.toContain("!wa-renamed-after");
        const oldQuayPage =
          (await readChatsPage(
            { before: "2026-12-09T12:00:00.000Z", who: "Old Quay" },
            sources,
            [liveWa]
          )) ?? "";
        expect(oldQuayPage).toContain(
          '(matched chat: whatsapp !wa-renamed-after "Old Quay", last 2026-12-05'
        );
      },
      AFTER_DEC9_ISO
    );
  });
});

describe("titled chat live discovery honors owner deletions (babysit-2026-12-09-titled-chat-live-discovery)", () => {
  it("hides fully deleted unindexed chats and walks back to the newest surviving message metadata", async () => {
    const { events, liveDesc } = makeDeletedLiveFixture();
    const sources = { messenger: sourceOver(events) };
    await withIndexed([], async () => {
      await withDeletions(
        ["msg:messenger|m-del-all", "msg:messenger|m-del-latest"],
        async () => {
          const stablePage =
            (await readChatsPage({ who: "Harbor Stable" }, sources, [
              liveDesc,
            ])) ?? "";
          expect(stablePage).not.toContain("!msgr-del-all");
          expect(stablePage).toContain(
            '(matched chat: messenger !msgr-del-latest "Harbor Stable", last 2026-05-14'
          );
          expect(stablePage).toContain("[id m-surv-1]");
          const deletedTitlePage =
            (await readChatsPage({ who: "Deleted Harbor" }, sources, [
              liveDesc,
            ])) ?? "";
          expect(deletedTitlePage).not.toContain("!msgr-del-latest");
        }
      );
    });
  });
});

describe("titled chat tied-timestamp and sticker-gap live pagination (babysit-2026-12-09-titled-chat-live-discovery)", () => {
  it("pages past tied timestamps in unindexed live chats so older messages remain reachable", async () => {
    const { events, liveDesc } = makeTiedUnindexedFixture();
    const sources = { messenger: sourceOver(events) };
    await withIndexed([], async () => {
      const firstPage =
        (await readChatsPage({ who: "Harbor Stable" }, sources, [liveDesc])) ??
        "";
      const cursor = BEFORE_CURSOR_RE.exec(firstPage)?.groups?.cursor;
      expect(cursor).toBe("2026-05-14T10:00:00.000Z");
      const secondPage =
        (await readChatsPage(
          { before: cursor, who: "Harbor Stable" },
          sources,
          [liveDesc]
        )) ?? "";
      expect(secondPage).toContain("[id tie-older]");
    });
  });

  it("keeps paging past non-materialized messaging rows such as stickers until real source events fill the page", async () => {
    const { events, liveDesc } = makeStickerGapFixture();
    await withIndexed([], async () => {
      const page =
        (await readChatsPage(
          { who: "Harbor Stable" },
          { messenger: sourceOver(events) },
          [liveDesc]
        )) ?? "";
      expect(page).toContain("[id ms-real-old]");
    });
  });
});

describe("titled chat live discovery failure isolation (babysit-2026-12-09-titled-chat-live-discovery)", () => {
  it("keeps healthy matches when one chat cutoff probe throws and reports the failed source", async () => {
    const { events, liveDesc } = makePartialProbeFailureFixture();
    await withIndexed(
      [],
      async () => {
        const page =
          (await readChatsPage(
            { before: "2026-12-09T12:00:00.000Z", who: "Harbor Stable" },
            { messenger: sourceOver(events) },
            [liveDesc]
          )) ?? "";
        expect(page).toContain("matched chat: messenger !msgr-ok");
        expect(page).toContain("[id ms-ok-1]");
        expect(page).toContain("(could not read: messenger)");
      },
      AFTER_DEC9_ISO
    );
  });

  it("reports unread source when live chatList throws instead of looking like an empty list", async () => {
    const liveMsgr = fakeMessaging([]);
    const failingDesc = sendableDescriptor("messenger", "Messenger", [], {
      ...liveMsgr.reads,
      chatList: (): ReturnType<
        NonNullable<Descriptor["messaging"]>["chatList"]
      > => {
        throw new Error("bridge offline");
      },
    });
    await withIndexed([], async () => {
      const page =
        (await readChatsPage(
          { who: "Harbor Stable" },
          { messenger: sourceOver([]) },
          [failingDesc]
        )) ?? "";
      expect(page).toContain("(could not read: messenger)");
    });
  });
});
