import { describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { NO_DELETIONS } from "../../memory/corrections/deletions";
import { chatRefOf } from "../../memory/refs/refs";
import { fakeMessaging, fakePeople } from "../../test-data/messaging-fake";
import { OWNER_CHANGES } from "../settings/owner-changes";
import type { ChatPeople, ChatReadDeps } from "./chat-fold";
import { chatFoldReader } from "./chat-fold";
import type { ChatListAnswer, ChatListRequest } from "./chat-list";
import { chatListReader } from "./chat-list";
import type { ChatMarksChange } from "./chat-marks";
import {
  CHAT_MARKS,
  CHAT_READ_THROUGH,
  changeLocalChatState,
} from "./chat-marks";
import { chatPageReader } from "./chat-page";

// chat-kind-archive: a 1:1 chat with an organization is a business chat; with `business` in his archive kinds it is
// archived in Life (out of his list, the badge and its network's unread) unless he unarchived it, as the list, a merged
// row and a chat page's head all show. Groups never move. Made-up chats and people.

const AT = "2026-12-09T11:00:00.000Z";
const BAKERY = "33600000003@s.whatsapp.net";
const ANA = "33600000002@s.whatsapp.net";
const GROUP = "120363000000000001@g.us";
const GARAGE_WA = "33600000009@s.whatsapp.net";
const GARAGE_IM = "+33600000009";
const ref = (key: string): string =>
  chatRefOf(key.startsWith("+") ? "imessage" : "whatsapp", key);

let wa: ReturnType<typeof fakeMessaging>;
let im: ReturnType<typeof fakeMessaging>;
const people: ChatPeople = fakePeople(
  {
    "+33600000002": "person:ana",
    "+33600000003": "person:bakery",
    "+33600000005": "person:eve",
    "+33600000009": "person:garage",
  },
  {
    "person:ana": { name: "Ana" },
    "person:bakery": { isOrganization: true, name: "Corner Bakery" },
    "person:eve": { isOrganization: true, name: "Eve's Shop" },
    "person:garage": { isOrganization: true, name: "Garage" },
  }
);
const deps: ChatReadDeps = {
  cards: () => [],
  chatPictures: () => ({}),
  deletions: () => NO_DELETIONS,
  fileTexts: () => new Map(),
  handlePictures: () => ({}),
  now: () => new Date(AT),
  ownerRequestsStamp: () => "d0",
  people: () => Promise.resolve(people),
  peopleStamp: () => "s0",
  sources: () => [
    { label: "WhatsApp", messaging: wa.reads, name: "whatsapp" },
    { label: "Messages", messaging: im.reads, name: "imessage" },
  ],
  sync: (
    _after: number,
    names: readonly string[]
  ): ReturnType<ChatReadDeps["sync"]> => ({
    moved: [],
    reach: new Map(names.map((n) => [n, { state: "unknown" as const }])),
    seq: 0,
  }),
};
const mark = (c: ChatMarksChange): Promise<unknown> =>
  changeLocalChatState(
    c,
    { clientId: "phone" },
    (name) => deps.sources().find((s) => s.name === name)?.messaging
  );
const readers = (): {
  list: (r: ChatListRequest) => Promise<ChatListAnswer>;
  page: ReturnType<typeof chatPageReader>;
} => {
  const fold = chatFoldReader(deps);
  const read = chatListReader(fold);
  return {
    list: (r: ChatListRequest): Promise<ChatListAnswer> => read(r, false),
    page: chatPageReader(fold, () => []),
  };
};
type Listed = Extract<ChatListAnswer, { chats: unknown }>;
const listed = (a: ChatListAnswer): Listed => {
  if (!("chats" in a)) {
    throw new Error("unchanged");
  }
  return a;
};
const refsOf = (a: ChatListAnswer): (string | null | undefined)[] =>
  listed(a).chats.map((r) => r.ref ?? r.person);

/** Made-up chats, then `run`, then no marks left for the next file's tests. */
const withChats = async (run: () => Promise<void>): Promise<void> => {
  wa = fakeMessaging([
    { chat: BAKERY, members: ["+33600000003"] },
    { chat: ANA, members: ["+33600000002"] },
    { chat: GARAGE_WA, members: ["+33600000009"] },
    {
      chat: GROUP,
      isGroup: true,
      members: ["+33600000002", "+33600000005"],
      name: "Market",
    },
  ]);
  im = fakeMessaging([{ chat: GARAGE_IM, members: [GARAGE_IM] }]);
  wa.add(BAKERY, { at: AT, id: "b1", sender: "+33600000003" });
  wa.add(ANA, { at: AT, id: "a1", sender: "+33600000002" });
  wa.add(GARAGE_WA, { at: AT, id: "g1", sender: "+33600000009" });
  wa.add(GROUP, { at: AT, id: "m1", sender: "+33600000005" });
  im.add(GARAGE_IM, { at: AT, id: "imessage:i1", sender: GARAGE_IM });
  wa.through(BAKERY, { unread: 3 });
  wa.through(ANA, { unread: 1 });
  try {
    await run();
  } finally {
    await Promise.all(
      [CHAT_MARKS, CHAT_READ_THROUGH, OWNER_CHANGES].map(
        (f: string): Promise<void> => rm(f, { force: true })
      )
    );
  }
};
const asSet = (refs: (string | null | undefined)[]): Set<unknown> =>
  new Set(refs);

describe("chat-kind-archive: the list", (): void => {
  test("business on: a 1:1 chat with an organization is archived in Life, out of the badge and its network's unread; off, it is back", (): Promise<void> =>
    withChats(async (): Promise<void> => {
      const { list } = readers();
      const before = listed(await list({}));
      expect(before.archiveKinds).toStrictEqual([]);
      expect(refsOf(before)).toContain(ref(BAKERY));
      await mark({ archiveKinds: ["business"] });
      const on = listed(await list({}));
      expect(on.version).not.toBe(before.version);
      expect(on.archiveKinds).toStrictEqual(["business"]);
      expect(asSet(refsOf(on))).toStrictEqual(asSet([ref(ANA), ref(GROUP)]));
      const archived = listed(await list({ archived: true }));
      expect(asSet(refsOf(archived))).toStrictEqual(
        asSet([ref(BAKERY), ref(GARAGE_IM), ref(GARAGE_WA)])
      );
      expect(on.archivedCount).toBe(archived.chats.length);
      expect(archived.chats.every((r) => r.marks.archived)).toBe(true);
      expect(on.unreadChats).toBe(before.unreadChats - 1);
      expect(on.networkReach.find((n) => n.source === "whatsapp")?.unread).toBe(
        1
      );
      await mark({ archiveKinds: [] });
      expect(listed(await list({})).archivedCount).toBe(0);
    }));
});

describe("chat-kind-archive: his unarchive", (): void => {
  test("a business chat he unarchived stays in his list with the kind on; one he archived stays archived with it off", (): Promise<void> =>
    withChats(async (): Promise<void> => {
      const { list } = readers();
      await mark({ archiveKinds: ["business"] });
      await mark({ archived: false, chats: [{ chat: ref(BAKERY) }] });
      await mark({ archived: true, chats: [{ chat: ref(ANA) }] });
      const on = await list({});
      expect(refsOf(on)).toContain(ref(BAKERY));
      expect(refsOf(on)).not.toContain(ref(ANA));
      await mark({ archiveKinds: [] });
      expect(refsOf(await list({ archived: true }))).toStrictEqual([ref(ANA)]);
    }));
});

describe("chat-kind-archive: merged rows and pages", (): void => {
  test("a merged row and a merged page's head are archived only while every member is", (): Promise<void> =>
    withChats(async (): Promise<void> => {
      const { list, page } = readers();
      await mark({ archiveKinds: ["business"] });
      expect(refsOf(await list({ merged: true }))).not.toContain(
        "person:garage"
      );
      expect(refsOf(await list({ archived: true, merged: true }))).toContain(
        "person:garage"
      );
      expect(
        (await page({ person: "person:garage" })).chat.marks.archived
      ).toBe(true);
      expect((await page({ chat: ref(GARAGE_IM) })).chat.marks.archived).toBe(
        true
      );
      // He unarchives one member: the row and its page come back unarchived; the other chat alone stays archived.
      await mark({ archived: false, chats: [{ chat: ref(GARAGE_IM) }] });
      const back = listed(await list({ merged: true }));
      expect(
        back.chats.find((r) => r.person === "person:garage")?.marks.archived
      ).toBe(false);
      expect(
        (await page({ person: "person:garage" })).chat.marks.archived
      ).toBe(false);
      expect((await page({ chat: ref(GARAGE_WA) })).chat.marks.archived).toBe(
        true
      );
    }));
});
