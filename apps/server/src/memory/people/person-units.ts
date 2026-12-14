import { clock, DAY } from "../../core/clock";
import type { SourceName } from "../../core/source-name";
import type { SourceEvent } from "../../records/source";
import type { Unit } from "../../records/unit";
import type { Descriptor } from "../../sources/shared/contract";
import type { ChatMessage } from "../../wire/chat-message";
import { chatMessagesShownOf } from "../corrections/chat-deletions";
import { deletionsNow } from "../corrections/corrections";
import type { Deletions } from "../corrections/deletions";
import {
  deletedEventsOf,
  isGone,
  messageRefOf,
} from "../corrections/deletions";
import { OWNER } from "../identity/read-truth";
import { holdsName } from "../identity/unit-names";
import { readIndex } from "../store/read-index";
import { localDate } from "../time/zone-store";
import { readUnitDays } from "../units/read-units";
import type { Tables } from "../units/sources";
import { isDirect, kindOf, SOURCES, sourceOf } from "../units/sources";
import type { Resolve } from "../units/units";
import { lifeChat, oneToOnePersonOf, UNKNOWN } from "../units/units";
import type { People } from "./read-people";

// A person's units, as the index files them: the one way a reader finds what someone said, wrote or was heard in (the
// network identity, a person's `latest`, `read_chat_history` with `who`). One query of the index, never a scan of a source.

/** A unit as the index lists it: what picks the units to read before any unit file is. */
export interface IndexedUnit {
  date: string;
  id: string;
  /** Who it is with, as the index files them today (`unitNow`): refs, or `unknown:<handle>` while no one is known by it. */
  people: string[];
  source: SourceName;
}

/**
 * The newest `count` units of `refs` (each a person ref, or `unknown:<handle>`) from sources of `kinds`, before the day
 * `before` (exclusive), newest first, and the rest of the oldest day's: a day is never cut, so the next page starts
 * `before` that day. Fewer when they have fewer. One query of the index.
 */
export const readPersonUnits = (
  refs: readonly string[],
  o: { before?: string; count: number; kinds: Descriptor["kind"][] }
): IndexedUnit[] =>
  readIndex((db) =>
    db
      .query<
        { date: string; id: string; people: string; source: SourceName },
        [string, string, string | null, number]
      >(
        `with mine as (
           select u.id, u.date, u.source from units u
            where u.id in (select unit from unit_people where person in (select value from json_each(?1)))
              and u.source in (select value from json_each(?2))
              and (?3 is null or u.date < ?3)),
         edge as (select date from mine order by date desc limit 1 offset ?4 - 1)
         select m.id, m.date, m.source,
                (select json_group_array(q.person) from unit_people q where q.unit = m.id) as people
           from mine m
          where m.date >= coalesce((select date from edge), '')
          order by m.date desc, m.id`
      )
      .all(
        JSON.stringify(refs),
        JSON.stringify(
          SOURCES.filter((s) => o.kinds.includes(s.kind)).map((s) => s.name)
        ),
        o.before ?? null,
        o.count
      )
      .map((r) => ({ ...r, people: JSON.parse(r.people) as string[] }))
  ) ?? [];

/** Whether a unit is with one of `refs` alone (besides him), as the index can tell: a group's day only its key tells. */
const isWithOnly = (
  u: Pick<IndexedUnit, "people">,
  refs: ReadonlySet<string>
) => {
  const others = u.people.filter((p) => p !== OWNER);
  return others.length === 1 && refs.has(others[0] as string);
};

/**
 * `readPersonUnits`' units read from their files (by the days the index gave), each with whether it is with `refs`
 * alone: the index's people say so and its key is no group's. The one test of "their 1:1 chat-day or thread" for
 * `latest`, reach and `read_chat_history` with `who`; a mail's senders no one knows the index leaves out, so `latest` checks
 * a thread's senders too.
 */
export function readPersonUnitFiles(
  refs: readonly string[],
  o: Parameters<typeof readPersonUnits>[1]
) {
  const listed = readPersonUnits(refs, o);
  const byId = new Map(listed.map((x) => [x.id, x]));
  const theirs = new Set(refs);
  const units = readUnitDays([...new Set(listed.map((x) => x.date))]).flatMap(
    (unit): { direct: boolean; unit: Unit }[] => {
      const x = byId.get(unit.id);
      return x
        ? [
            {
              direct:
                isWithOnly(x, theirs) && isDirect(unit.source, unit.key, 1),
              unit,
            },
          ]
        : [];
    }
  );
  return { listed, units };
}

/** What a reader holds of a chat-day or thread: its chat, its name (none for a call-only day), its source. */
interface ChatHeld {
  chat: string;
  chatName?: string | null;
  source: SourceName;
}

/**
 * Who a chat-day only he wrote in is with: the one its key or name names (`oneToOnePersonOf`), else, while no one is
 * known by it, the handle its key holds as `unknown:<handle>`. None for a group's.
 */
export const onlyHisWithOf = (o: ChatHeld, resolve: Resolve) => {
  const handle = sourceOf(o.source).handleOf?.(o.chat);
  return (
    oneToOnePersonOf({ ...o, others: new Set() }, resolve) ??
    (handle ? `${UNKNOWN}${handle}` : null)
  );
};

/** What `isWithThemAlone` reads of one chat's events: its chat, its name (none for a call-only day) and who else wrote. */
export const chatHeldOf = (list: readonly SourceEvent[]) => {
  const [first] = list as [SourceEvent];
  return {
    chat: first.chat,
    chatName: list.every((e) => e.phoneCall) ? null : first.chatName,
    senders: list.filter((e) => !e.fromMe).map((e) => e.sender),
    source: first.source,
  };
};

/**
 * Whether a chat-day or thread is with `ref` alone, by its messages: its key is no group's and every other writer
 * reads as them; or its one other writer is one Life doesn't know whom the chat's own name places as them
 * (`oneToOnePersonOf`, never a mail's subject: a thread a stranger wrote in is not theirs, nor a room they and a stranger
 * wrote in); on a day only he wrote, it is theirs by
 * `onlyHisWithOf`. `latest` checks the index by it (which leaves out a mail's senders no one knows), today's
 * `read_chat_history` with `who` applies it before cutting to the range asked.
 */
export function isWithThemAlone(
  o: ChatHeld & { senders: readonly string[] },
  ref: string,
  { refOf, resolve }: Pick<People, "refOf" | "resolve">
) {
  if (o.senders.length === 0) {
    return onlyHisWithOf(o, resolve) === ref;
  }
  const others = new Set(
    o.senders.map((h) => refOf(`${UNKNOWN}${h}`, o.source))
  );
  if (!others.has(ref) || others.size > 1) {
    // Every distinct writer counted: the chat's name places one Life doesn't know only when they are its one other.
    const [other = ""] = others;
    return (
      others.size === 1 &&
      other.startsWith(UNKNOWN) &&
      oneToOnePersonOf({ ...o, others }, resolve) === ref
    );
  }
  return isDirect(o.source, o.chat, 1);
}

/** How many of a person's newest chat-days are read to find one that is 1:1 (the index can't tell a group). */
const TRIED = 3;

/**
 * The chat-days to try for a network identity, newest first: chat units whose one other person is one of `refs` (as the
 * index files them: their ref, or `unknown:<handle>` while no one is known by it), `TRIED` at most.
 */
export const chatUnitsFor = (
  units: readonly IndexedUnit[],
  refs: ReadonlySet<string>
) =>
  units
    .filter((u) => kindOf(u.source) === "chat" && isWithOnly(u, refs))
    .toSorted((a, b) => b.date.localeCompare(a.date))
    .slice(0, TRIED);

/**
 * The chat-days `refs` are in, newest first, `TRIED` at most: where a network identity is read from a group when they
 * have no 1:1 chat. A day the index files with them alone stays in: only its key tells a group (`isDirect`).
 */
export const groupChatUnitsFor = (
  units: readonly IndexedUnit[],
  refs: ReadonlySet<string>
) =>
  units
    .filter(
      (u) => kindOf(u.source) === "chat" && u.people.some((p) => refs.has(p))
    )
    .toSorted((a, b) => b.date.localeCompare(a.date))
    .slice(0, TRIED);

/** How many chats `readChatsTitled` names at most. */
const TITLED = 5;

/** Said when the index predates `units.chat`: it is rebuilt within the minute (`readStaleness`). */
const REBUILDING =
  "Life is rebuilding its index of chat titles: read again in a minute.";

/** A chat matched by title in the unit index (`readChatsTitled`). */
export interface TitledChat {
  key: string;
  lastDate: string;
  source: SourceName;
  title: string;
}

/** A unit listed by chat key in the index (`readChatUnits`). */
export interface IndexedChatUnit {
  date: string;
  id: string;
  key: string;
  source: SourceName;
}

/**
 * The newest `count` units of `chats` (each a `{ key, source }` pair), before the day `before` (exclusive), newest
 * first, and the rest of the oldest day's: a day is never cut, so the next page starts `before` that day. One query of
 * the index.
 */
export const readChatUnits = (
  chats: readonly Pick<TitledChat, "key" | "source">[],
  o: { before?: string; count: number }
): IndexedChatUnit[] => {
  if (chats.length === 0 || o.count <= 0) {
    return [];
  }
  return (
    readIndex((db) =>
      db
        .query<IndexedChatUnit, [string, string, number]>(
          `with wanted as (
             select distinct json_extract(value, '$.source') as source,
                             json_extract(value, '$.key') as chat
               from json_each(?1)
           ),
           mine as (
             select u.id, u.date, u.source, u.chat as key from units u
              join wanted w on u.source = w.source and u.chat = w.chat
              where (?2 = '' or u.date < ?2)
           ),
           edge as (select date from mine order by date desc limit 1 offset ?3 - 1)
           select m.id, m.date, m.source, m.key
             from mine m
            where m.date >= coalesce((select date from edge), '')
            order by m.date desc, m.id`
        )
        .all(JSON.stringify(chats), o.before ?? "", o.count)
    ) ?? []
  );
};

/** `readChatUnits`' units read from their day files (by the days the index gave). */
export const readChatUnitFiles = (
  chats: readonly Pick<TitledChat, "key" | "source">[],
  o: Parameters<typeof readChatUnits>[1]
): { listed: IndexedChatUnit[]; units: Unit[] } => {
  const listed = readChatUnits(chats, o);
  const ids = new Set(listed.map((x) => x.id));
  const units = readUnitDays([...new Set(listed.map((x) => x.date))]).filter(
    (unit) => ids.has(unit.id)
  );
  return { listed, units };
};

/** Batch size when walking backward past owner-deleted or post-cutoff messages in live discovery. */
const LIVE_PROBE_PAGE = 50;

/** Ten-year bounded horizon for on-demand live titled-chat discovery (`readLiveChatsForSource`). */
const LIVE_TITLED_DAYS = 3650;

const nextProbeCursorOf = (
  batch: readonly { at: string; id: string }[],
  cursor: { at: string; id: string } | undefined
): { at: string; id: string } | undefined => {
  const oldest = batch.at(-1);
  if (
    batch.length < LIVE_PROBE_PAGE ||
    oldest === undefined ||
    (cursor !== undefined && oldest.at === cursor.at && oldest.id === cursor.id)
  ) {
    return undefined;
  }
  return { at: oldest.at, id: oldest.id };
};

const readVisiblePageMessage = (
  s: Descriptor,
  chat: string,
  deletions: Deletions,
  before?: Date
): ChatMessage | undefined => {
  let step: { at: string; id: string } | "first" | undefined =
    before === undefined ? "first" : { at: before.toISOString(), id: "" };
  while (step !== undefined) {
    const cursor = step === "first" ? undefined : step;
    const batch =
      s.messaging?.page(
        chat,
        cursor === undefined ? {} : { before: cursor },
        LIVE_PROBE_PAGE
      ) ?? [];
    const [shown] = chatMessagesShownOf(s.name, batch, deletions);
    if (shown !== undefined) {
      return shown;
    }
    step = nextProbeCursorOf(batch, cursor);
  }
  return undefined;
};

const readLiveVisibleLast = (
  s: Descriptor,
  chat: string,
  last: ChatMessage,
  o: { before?: Date; deletions: Deletions; failed?: Set<string> }
): ChatMessage | undefined => {
  const isBefore = o.before === undefined || last.at < o.before.toISOString();
  if (isBefore && chatMessagesShownOf(s.name, [last], o.deletions).length > 0) {
    return last;
  }
  try {
    return readVisiblePageMessage(s, chat, o.deletions, o.before);
  } catch {
    o.failed?.add(s.name);
    return undefined;
  }
};

const readSourceTitleIn = (
  source: SourceName,
  chat: string,
  span: { fromAt: string; toAt: string },
  o: {
    deletions: Deletions;
    failed?: Set<string>;
    read: (from: Date, to?: Date) => SourceEvent[];
  }
): string | undefined => {
  try {
    return deletedEventsOf(
      source,
      o.read(new Date(span.fromAt), new Date(Date.parse(span.toAt) + 1)),
      o.deletions
    )
      .filter((e) => e.source === source && e.chat === chat && e.chatName)
      .at(-1)?.chatName;
  } catch {
    o.failed?.add(source);
    return "";
  }
};

const readBatchSourceTitle = (
  s: Descriptor,
  chat: string,
  batch: ChatMessage[],
  o: {
    deletions: Deletions;
    failed?: Set<string>;
    read: (from: Date, to?: Date) => SourceEvent[];
  }
): string | undefined => {
  const shown = chatMessagesShownOf(s.name, batch, o.deletions);
  const [newest] = shown;
  const oldest = shown.at(-1);
  if (newest === undefined || oldest === undefined) {
    return undefined;
  }
  return readSourceTitleIn(
    s.name,
    chat,
    { fromAt: oldest.at, toAt: newest.at },
    o
  );
};

const readWalkedSourceTitle = (
  s: Descriptor,
  chat: string,
  startAt: { at: string; id: string },
  o: {
    deletions: Deletions;
    failed?: Set<string>;
    read: (from: Date, to?: Date) => SourceEvent[];
  }
): string | undefined => {
  let cursor: { at: string; id: string } | undefined = startAt;
  while (cursor !== undefined) {
    const batch =
      s.messaging?.page(chat, { before: cursor }, LIVE_PROBE_PAGE) ?? [];
    const found = readBatchSourceTitle(s, chat, batch, o);
    if (found !== undefined) {
      return found;
    }
    cursor = nextProbeCursorOf(batch, cursor);
  }
  return undefined;
};

const readSourceLiveTitle = (
  s: Descriptor,
  chat: string,
  visible: ChatMessage,
  o: {
    deletions: Deletions;
    failed?: Set<string>;
    read: (from: Date, to?: Date) => SourceEvent[];
  }
): string | undefined => {
  try {
    return (
      readSourceTitleIn(
        s.name,
        chat,
        { fromAt: visible.at, toAt: visible.at },
        o
      ) ?? readWalkedSourceTitle(s, chat, { at: visible.at, id: visible.id }, o)
    );
  } catch {
    o.failed?.add(s.name);
    return "";
  }
};

const readProvenTitleBefore = (
  s: Descriptor,
  chat: string,
  before: Date,
  o: { deletions: Deletions; failed?: Set<string> }
): string => {
  const isHidden = (id: string): boolean =>
    isGone(messageRefOf(s.name, id), o.deletions) || isGone(id, o.deletions);
  try {
    return s.messaging?.titleBefore?.(chat, before, isHidden) ?? "";
  } catch {
    o.failed?.add(s.name);
    return "";
  }
};

const readFallbackLiveTitle = (
  s: Descriptor,
  c: { chat: string; name: string | null },
  visible: ChatMessage,
  o: {
    deletions: Deletions;
    failed?: Set<string>;
    indexedTitles: ReadonlyMap<string, string>;
    sources?: Partial<Tables["CHATS"]>;
  }
): string => {
  const sourceRead = o.sources?.[s.name];
  const readChat = sourceRead?.readChat;
  const read =
    readChat === undefined
      ? sourceRead
      : (from: Date, to?: Date): SourceEvent[] => readChat(c.chat, from, to);
  const fromSource =
    read === undefined
      ? undefined
      : readSourceLiveTitle(s, c.chat, visible, {
          deletions: o.deletions,
          failed: o.failed,
          read,
        });
  return (
    fromSource ??
    o.indexedTitles.get(`${s.name}\0${c.chat}`) ??
    (read === undefined ? (c.name ?? "") : "")
  );
};

const readLiveTitleAt = (
  s: Descriptor,
  c: { chat: string; last: ChatMessage; name: string | null },
  visible: ChatMessage,
  o: {
    before?: Date;
    deletions: Deletions;
    failed?: Set<string>;
    indexedTitles: ReadonlyMap<string, string>;
    isHistoricalBefore?: boolean;
    sources?: Partial<Tables["CHATS"]>;
  }
): string => {
  const isHistoricalCutoff =
    o.isHistoricalBefore ??
    (o.before !== undefined && o.before.getTime() < clock().getTime());
  if (
    s.messaging?.hasLiveOnlyChatName === true &&
    (isHistoricalCutoff || visible.id !== c.last.id)
  ) {
    return "";
  }
  if (
    visible.id === c.last.id &&
    visible.kind !== "sticker" &&
    !isHistoricalCutoff &&
    o.deletions.refs.size === 0
  ) {
    return c.name ?? "";
  }
  if (s.messaging?.titleBefore !== undefined) {
    return readProvenTitleBefore(
      s,
      c.chat,
      o.before ?? new Date(Date.parse(visible.at) + 1),
      o
    );
  }
  return readFallbackLiveTitle(s, c, visible, o);
};

interface LiveDiscoveryContext {
  before?: Date;
  chat?: string;
  deletions: Deletions;
  failed?: Set<string>;
  indexedTitles: ReadonlyMap<string, string>;
  isHistoricalBefore?: boolean;
  sources?: Partial<Tables["CHATS"]>;
}

const readLiveChatCandidate = (
  s: Descriptor,
  c: { chat: string; last: ChatMessage; name: string | null },
  o: LiveDiscoveryContext
): TitledChat[] => {
  if (c.chat === lifeChat() || (o.chat !== undefined && c.chat !== o.chat)) {
    return [];
  }
  const visible = readLiveVisibleLast(s, c.chat, c.last, o);
  if (visible === undefined) {
    return [];
  }
  return [
    {
      key: c.chat,
      lastDate: localDate(visible.at),
      source: s.name,
      title: readLiveTitleAt(s, c, visible, o),
    },
  ];
};

const readLiveChatsForSource = (
  s: Descriptor,
  o: LiveDiscoveryContext
): TitledChat[] => {
  if (s.messaging === undefined) {
    return [];
  }
  const since = new Date(
    (o.before ?? clock()).getTime() - LIVE_TITLED_DAYS * DAY
  );
  let list: ReturnType<NonNullable<Descriptor["messaging"]>["chatList"]>;
  try {
    list = s.messaging.chatList(since);
  } catch {
    o.failed?.add(s.name);
    return [];
  }
  return list.flatMap((c) => readLiveChatCandidate(s, c, o));
};

const mergeTitledChats = (
  indexed: readonly TitledChat[],
  live: readonly TitledChat[],
  title: string
): TitledChat[] => {
  const seen = new Set<string>();
  const ordered = [...live, ...indexed].sort(
    (a, b) => b.lastDate.localeCompare(a.lastDate) || a.key.localeCompare(b.key)
  );
  return ordered
    .filter((t) => {
      const id = `${t.source}\0${t.key}`;
      if (seen.has(id)) {
        return false;
      }
      seen.add(id);
      return true;
    })
    .filter((t) => holdsName(t.title, [title]))
    .slice(0, TITLED);
};

interface IndexedTitledRow {
  chat: string;
  lastDate: string;
  lastTitle: string;
  priorDate: string;
  priorTitle: string;
  source: SourceName;
}

const readCutoffIndexed = (
  rows: readonly IndexedTitledRow[],
  title: string,
  o: { before?: Date; beforeDay: string; indexedTitles: Map<string, string> }
): TitledChat[] => {
  if (o.before === undefined) {
    for (const u of rows) {
      o.indexedTitles.set(`${u.source}\0${u.chat}`, u.lastTitle);
    }
    return rows
      .filter((u) => holdsName(u.lastTitle, [title]))
      .map((u) => ({
        key: u.chat,
        lastDate: u.lastDate,
        source: u.source,
        title: u.lastTitle,
      }));
  }
  const cutoffIso = o.before.toISOString();
  const cutoffKeys = rows.some((u) => u.lastDate === o.beforeDay)
    ? new Set(
        readUnitDays([o.beforeDay])
          .filter((unit) => unit.start < cutoffIso)
          .map((unit) => `${unit.source}\0${unit.key}`)
      )
    : new Set<string>();
  return rows.flatMap((u): TitledChat[] => {
    const id = `${u.source}\0${u.chat}`;
    const isBeforeOnCutoff = u.lastDate !== o.beforeDay || cutoffKeys.has(id);
    const lastDate = isBeforeOnCutoff ? u.lastDate : u.priorDate;
    const pickedTitle = isBeforeOnCutoff ? u.lastTitle : u.priorTitle;
    o.indexedTitles.set(id, lastDate === "" ? "" : pickedTitle);
    return lastDate === "" || !holdsName(pickedTitle, [title])
      ? []
      : [{ key: u.chat, lastDate, source: u.source, title: pickedTitle }];
  });
};

const readIndexedTitled = (
  title: string,
  sources: readonly string[],
  o: {
    before?: Date;
    beforeDay: string;
    chat?: string;
    indexedTitles: Map<string, string>;
  }
): TitledChat[] => {
  try {
    const rows =
      readIndex((db) =>
        db
          .query<IndexedTitledRow, [string, string]>(
            `with ranked as (
               select source, chat, date, coalesce(title, '') as title,
                      row_number() over (partition by source, chat order by date desc, id desc) as rn
                 from units
                where chat is not null
                  and source in (select value from json_each(?1))
                  and (?2 = '' or date <= ?2)
             ),
             prior as (
               select source, chat, date, coalesce(title, '') as title,
                      row_number() over (partition by source, chat order by date desc, id desc) as rn
                 from units
                where chat is not null
                  and source in (select value from json_each(?1))
                  and ?2 != '' and date < ?2
             )
             select r.source, r.chat, r.date as lastDate, r.title as lastTitle,
                    coalesce(p.date, '') as priorDate, coalesce(p.title, '') as priorTitle
               from ranked r
               left join prior p on p.source = r.source and p.chat = r.chat and p.rn = 1
              where r.rn = 1
              order by r.date desc`
          )
          .all(JSON.stringify(sources), o.beforeDay)
          .filter(
            (u) =>
              u.chat !== lifeChat() &&
              (o.chat === undefined || u.chat === o.chat) &&
              (holdsName(u.lastTitle, [title]) ||
                (u.priorDate !== "" && holdsName(u.priorTitle, [title])))
          )
      ) ?? [];
    return readCutoffIndexed(rows, title, o);
  } catch (e) {
    // Only an index from before `units.chat` is rebuilding; any other failure is itself.
    if (String(e).includes("no such column: chat")) {
      throw new Error(REBUILDING, { cause: e });
    }
    throw e;
  }
};

const readVerifiedIndexed = (
  indexed: readonly TitledChat[],
  liveSources: readonly Descriptor[],
  o: {
    before?: Date;
    deletions: Deletions;
    failed?: Set<string>;
    isHistoricalCutoff: boolean;
  }
): TitledChat[] => {
  if (!o.isHistoricalCutoff || o.before === undefined) {
    return [...indexed];
  }
  const byName = new Map(liveSources.map((s) => [s.name, s]));
  const bound = o.before;
  return indexed.flatMap((t): TitledChat[] => {
    const desc = byName.get(t.source);
    if (desc?.messaging?.titleBefore === undefined) {
      return [t];
    }
    const proven = readProvenTitleBefore(desc, t.key, bound, o);
    return proven === "" ? [] : [{ ...t, title: proven }];
  });
};

const indexedSourcesOf = (
  sources: readonly string[],
  liveSources: readonly Descriptor[],
  isHistoricalCutoff: boolean
): readonly string[] => {
  if (!isHistoricalCutoff) {
    return sources;
  }
  const liveOnly = new Set<string>(
    liveSources
      .filter((s) => s.messaging?.hasLiveOnlyChatName === true)
      .map((s) => s.name)
  );
  return sources.filter((s) => !liveOnly.has(s));
};

/**
 * The newest `TITLED` chats of `sources` (those readable now), less Life's own and, when given, all but `chat`, whose
 * newest title holds `title` as a whole word run (`holdsName`), each with its source, key, newest title and last date:
 * the fallback of `read_chat_history` with a `who` no unit of anyone holds. Merges indexed units with live messaging
 * chat lists (`liveSources`) so unindexed historical bridge threads are discovered too. An index from before
 * `units.chat` throws `REBUILDING`.
 */
export function readChatsTitled(
  title: string,
  sources: readonly string[],
  chat?: string,
  o?: {
    before?: Date;
    failed?: Set<string>;
    isHistoricalBefore?: boolean;
    liveSources?: readonly Descriptor[];
    sources?: Partial<Tables["CHATS"]>;
  }
): TitledChat[] {
  const beforeDay =
    o?.before === undefined ? "" : localDate(o.before.toISOString());
  const isHistoricalCutoff =
    o?.isHistoricalBefore ??
    (o?.before !== undefined && o.before.getTime() < clock().getTime());
  const liveSources = o?.liveSources ?? [];
  const indexedTitles = new Map<string, string>();
  const deletions = deletionsNow();
  const indexed = readVerifiedIndexed(
    readIndexedTitled(
      title,
      indexedSourcesOf(sources, liveSources, isHistoricalCutoff),
      { before: o?.before, beforeDay, chat, indexedTitles }
    ),
    liveSources,
    { before: o?.before, deletions, failed: o?.failed, isHistoricalCutoff }
  );
  const allowed = new Set(sources);
  const live = liveSources
    .filter((s) => allowed.has(s.name))
    .flatMap((s) =>
      readLiveChatsForSource(s, {
        before: o?.before,
        chat,
        deletions,
        failed: o?.failed,
        indexedTitles,
        isHistoricalBefore: o?.isHistoricalBefore,
        sources: o?.sources,
      })
    );
  return mergeTitledChats(indexed, live, title);
}
