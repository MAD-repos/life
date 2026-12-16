import {
  agentHasEventId,
  seenEventIdsOf,
} from "../../agent-service-reads/agent-reads";
import type { AssignmentRow } from "../../agent-service-reads/agent-service-read";
import { assignmentOf } from "../../agent-service-reads/agent-service-read";
import {
  activeAssignmentOfMatter,
  isMatterPausedOnStoppedAgent,
} from "../../agent-service-reads/matter-wake-reads";
import { requestedWaitSince } from "../../agent-service-reads/requested-work";
import { clock, daysBefore, HOUR } from "../../core/clock";
import { PREFERENCE_DEFAULTS } from "../../core/preferences";
import {
  initiativeSince,
  isAgentRepliesOn,
  readPreferences,
  requestedWorkSince,
} from "../../core/settings";
import type { ArrivalFacts } from "../../events/events";
import type { MatterWake } from "../../host/matters/matter-waits";
import { MATTER_WOKE, readMatterWakes } from "../../host/matters/matter-waits";
import {
  chatNotifyOf,
  messagingNow,
  readChatMarks,
} from "../../host/messaging/chat-marks";
import { cursorAt } from "../../memory/asks/draft";
import { deletionsNow } from "../../memory/corrections/corrections";
import { sourceRefOf } from "../../memory/corrections/deletions";
import { instructionsNow } from "../../memory/ledger/instructions";
import type { GateMatter } from "../../memory/matters/matter-delivery";
import {
  deliveredHoldsOf,
  hasChangedSinceShown,
  readGateMatters,
  recordMatterDelivered,
} from "../../memory/matters/matter-delivery";
import { readIsDirect } from "../../memory/matters/matter-direct";
import { isOpenMatter } from "../../memory/matters/matter-events";
import { readIsOwnerHolding } from "../../memory/matters/matter-folds";
import {
  readMatterById,
  readMergedInto,
} from "../../memory/matters/matter-index-reads";
import { isOutOf } from "../../memory/matters/matter-list";
import {
  isMatterAuthorizedForUnattendedWork,
  matterChatOfNow,
} from "../../memory/matters/matter-subject";
import { wroteSince } from "../../memory/owner-requests/draft-send";
import type { People } from "../../memory/people/read-people";
import { chatRefOf } from "../../memory/refs/refs";
import { isReplyMatterKeyOf } from "../../memory/replies/reply-matter";
import { MATTER_LOG } from "../../memory/store/memory-paths";
import { localDate } from "../../memory/time/zone-store";
import { readUnitDays } from "../../memory/units/read-units";
import type { MatterNow } from "../../records/matter-event";
import { activeWaitsOfMatter } from "../../records/matter-event";
import type { SourceEvent } from "../../records/source";
import type { Unit } from "../../records/unit";
import type { Descriptor } from "../../sources/shared/contract";
import type { AgentService } from "../store/agent-service-writes";
import {
  queue,
  runAgentServiceTransaction,
} from "../store/agent-service-writes";
import { claimStandingWorkerForMatter } from "../store/agent-session-writes";
import type { ReadPeople } from "./event-queue";

// Unified matter wake router (#2443, C2): routes facts-only `matter.woke` wakes from the single watch loop
// (`host/matters/matter-waits.ts`: non-ending watch match or `until` expiry) and from observer-attached news to the worker
// holding that matter's `matter_work` lease. Respects `control === "owner"`, never emits message
// words, and never registers an agent (unleased matters stay eligible for cheap re-read / `assignNextMatters`).

/** How many hours of units each poll reads to place an arrival's chat. */
const LOOK_BACK = 12 * HOUR;

/**
 * Whether an arrival is his own commitment, its newest line his, still within
 * his `ownPromiseWaitHours` of its confirm at `now`: its wake waits for a later poll, as he may still be doing it
 * himself, with context an agent lacks (life#785).
 */
export const isOwnPromiseWaitingOf = (
  events: Pick<SourceEvent, "fromMe" | "id">[],
  f: Pick<ArrivalFacts, "at" | "id">,
  now: Date,
  waitHours = PREFERENCE_DEFAULTS.ownPromiseWaitHours
) =>
  events.find((e) => e.id === f.id)?.fromMe === true &&
  now.getTime() < Date.parse(f.at) + waitHours * HOUR;

/** Facts-only arrival projection from a `Matter` (never passes message words into Agent service wakes). */
export function matterArrivalFactsOf(
  m: MatterNow,
  units: readonly Unit[],
  refOf: (ref: string) => string
): ArrivalFacts | undefined {
  const found = matterChatOfNow(m, units, refOf);
  return (
    found && {
      at: found.at,
      chat: found.chat,
      id: found.id,
      people: [...found.people],
      source: found.source ?? "agent",
    }
  );
}

/**
 * Routes facts-only `MatterWake`s from the single watch loop (`host/matters/matter-waits.ts`) to the active worker holding each
 * matter's `matter_work` lease (`matter.woke`): skips owner-held matters, deduplicates watch matches already heard by
 * the agent's own wait (`#2060`), and leaves unleased matters for cheap observer re-read / `assignNextMatters`.
 */
const rawWatchEventIdOf = (w: MatterWake) => {
  const ref = w.why === "watch" ? w.source?.sourceRef : undefined;
  const pipe = ref ? ref.lastIndexOf("|") : -1;
  return pipe >= 0 && ref ? ref.slice(pipe + 1) : undefined;
};

const isListeningFor = (
  db: AgentService["db"],
  s: AssignmentRow,
  w: MatterWake
): boolean => {
  const since = requestedWorkSince();
  if (since === undefined) {
    return true;
  }
  const start = requestedWaitSince(db, s, since);
  return (
    start !== undefined &&
    Date.parse(w.source?.at ?? w.until ?? w.at) >= Date.parse(start)
  );
};

const isReplyMatterOf = (m: Pick<MatterNow, "matterKey">): boolean =>
  isReplyMatterKeyOf(m.matterKey);

/**
 * Whether reply matter `m`'s chat is one Draft my replies works: a one-to-one chat, as its source lists it now (a group
 * with one speaker that day is still a group: a stranger there must not ride on a known participant's trust), neither
 * muted, archived nor silenced in Life (as a person would). Fails closed: no chat channel, no messaging reads for it,
 * or no such chat listed. A person's notify applies as for a card's push.
 */
const isReplyChatDraftableOf = (m: MatterNow): boolean => {
  const source = m.primary.channel;
  const messaging = source ? messagingNow(source) : undefined;
  if (!(source && messaging)) {
    return false;
  }
  const key = messaging.readChatKeyOf()(
    (m.matterKey ?? "").slice("reply:".length)
  );
  const [summary] = messaging.chatList(clock(), undefined, {
    chats: [key],
  });
  if (!summary || summary.isGroup || summary.members.length !== 1) {
    return false;
  }
  const chat = chatRefOf(source, key);
  const marks = readChatMarks();
  const person = m.people.length === 1 ? (m.people[0] ?? null) : null;
  return !(
    marks.chats[chat]?.archived === true ||
    chatNotifyOf(marks, chat, person, source) === "off"
  );
};

/**
 * Whether a reply matter is his standing ask (his "Draft my replies", `isAgentRepliesOn`): claimable under his
 * requests-only mode too (still inferred, still behind the trust boundary; `requestedWakeOf` admits its first wake).
 * Off, or in a group or a chat he muted or archived, a reply matter gets no worker and wakes none.
 */
const isAskedReplyOf = (matter: MatterNow): boolean =>
  isReplyMatterOf(matter) &&
  isAgentRepliesOn() &&
  isReplyChatDraftableOf(matter);

/** A reply matter he has not asked to be drafted (`isAskedReplyOf`). */
export const isUnaskedReplyOf = (matter: MatterNow): boolean =>
  isReplyMatterOf(matter) && !isAskedReplyOf(matter);

/**
 * Whether assignment `s` works a reply matter he has not asked to be drafted (`isUnaskedReplyOf`), read now: what
 * dispatch and steering never hand it. His own assignments are never refused here.
 */
export const isUnaskedReplyAssignmentOf = (
  s: Pick<AssignmentRow, "matter_id" | "opened_by">
): boolean => {
  if (!s.matter_id || s.opened_by === "owner") {
    return false;
  }
  const matter = readMatterById(readMergedInto()(s.matter_id));
  return Boolean(matter && isUnaskedReplyOf(matter));
};

const isAuthorizedForClaim = (
  matter: MatterNow,
  w: MatterWake,
  people?: Pick<People, "isKnownToHim">
): boolean => {
  const since = requestedWorkSince();
  const cutoff = since === undefined ? undefined : Date.parse(since);
  const wakeAt = Date.parse(w.source?.at ?? w.until ?? w.at);
  if (isReplyMatterOf(matter)) {
    // A reply matter is trusted only through who wrote it (never a step the model wrote), and only on news since
    // requests-only began: his standing ask covers new messages, not a backlog.
    return (
      isAskedReplyOf(matter) &&
      Boolean(people && matter.people.some((p) => people.isKnownToHim(p))) &&
      (cutoff === undefined || wakeAt >= cutoff)
    );
  }
  const isAllowed = people
    ? isMatterAuthorizedForUnattendedWork(matter, people)
    : matter.origin !== "inferred";
  if (!isAllowed) {
    return false;
  }
  if (cutoff === undefined) {
    return true;
  }
  const openedAt = Date.parse(matter.openedAt ?? matter.lastEventAt);
  return (
    w.why !== "news" &&
    matter.origin !== "inferred" &&
    openedAt >= cutoff &&
    wakeAt >= cutoff
  );
};

/**
 * Subject-based claim for an unleased eligible Matter wake: verifies the Matter is open, not owner-held, not parked,
 * passes the SECURITY.md:82 trust boundary (`isMatterAuthorizedForUnattendedWork`), and honors `requestedWorkSince`
 * before claiming a standing worker profile (`selectWorkerOf`). Never spawns ad-hoc agents.
 */
const claimUnassignedMatter = (
  agentService: AgentService,
  w: MatterWake,
  opts: {
    matterFile?: string;
    matterNow: (id: string) => string;
    people?: Pick<People, "isKnownToHim">;
  }
): AssignmentRow | undefined => {
  const canonical = opts.matterNow(w.matter);
  const matter = isMatterPausedOnStoppedAgent(agentService.db, canonical)
    ? undefined
    : readMatterById(canonical, deletionsNow(), opts.matterFile);
  if (
    !(matter && isOpenMatter(matter)) ||
    matter.control === "owner" ||
    !isAuthorizedForClaim(matter, w, opts.people)
  ) {
    return undefined;
  }
  const claimed = runAgentServiceTransaction(agentService.db, () =>
    claimStandingWorkerForMatter(agentService.db, canonical, {
      openedBy: matter.origin === "inferred" ? "agent_service" : "owner",
      ...(matter.origin !== "inferred" && matter.goal
        ? { said: matter.goal }
        : {}),
    })
  );
  return claimed
    ? (assignmentOf(agentService.db, claimed.assignmentId) ?? undefined)
    : undefined;
};

const isWakeStillActive = (
  w: MatterWake,
  canonical: string,
  matterFile: string | undefined,
  isDirect: (matter: string) => boolean
): boolean => {
  const stored = readMatterById(canonical, deletionsNow(), matterFile);
  if (stored === null || stored === undefined) {
    return true;
  }
  if (!isOpenMatter(stored) || stored.control === "owner") {
    return false;
  }
  if (w.why !== "until" && w.why !== "watch") {
    return true;
  }
  const active = activeWaitsOfMatter(stored);
  const found = active.find(([key]) => key === (w.waitId ?? "default"))?.[1];
  return found === undefined
    ? w.why === "watch" && active.length === 0 && isDirect(stored.id)
    : w.why !== "until" || found.until === w.until;
};

const isFreshWake = (w: MatterWake, start: string): boolean => {
  const at = w.why === "until" ? w.until : w.source?.at;
  if (at === undefined) {
    return false;
  }
  // Day-only payments are represented as midnight UTC by the watcher.
  if (w.source?.channel === "payments" && at.endsWith("T00:00:00.000Z")) {
    return at.slice(0, 10) > localDate(start);
  }
  return Date.parse(at) >= Date.parse(start);
};

export function routeMatterWakes(
  agentService: AgentService,
  wakes: readonly MatterWake[],
  opts: {
    isOwnerHolding?: (id: string | null | undefined) => boolean;
    matterFile?: string;
    matterNow?: (id: string) => string;
    people?: Pick<People, "isKnownToHim">;
  } = {}
) {
  const isOwnerHolding = opts.isOwnerHolding ?? readIsOwnerHolding();
  const isDirect = readIsDirect();
  const matterNow = opts.matterNow ?? readMergedInto();
  const start = initiativeSince();
  const eligible =
    start === undefined ? wakes : wakes.filter((w) => isFreshWake(w, start));
  const queued: MatterWake[] = [];
  const unleased: MatterWake[] = [];
  runAgentServiceTransaction(agentService.db, () => {
    const toQueue: {
      assignment: string;
      eventId: string;
      payload: Omit<MatterWake, "eventId">;
    }[] = [];
    for (const w of eligible) {
      const canonical = matterNow(w.matter);
      if (
        isOwnerHolding(w.matter) ||
        !isWakeStillActive(w, canonical, opts.matterFile, isDirect)
      ) {
        continue;
      }
      let s = activeAssignmentOfMatter(agentService.db, w.matter, matterNow);
      let isFreshlyClaimed = false;
      if (!s) {
        s = claimUnassignedMatter(agentService, w, {
          matterFile: opts.matterFile,
          matterNow,
          people: opts.people,
        });
        isFreshlyClaimed = s !== undefined;
      }
      if (!s) {
        unleased.push(w);
        continue;
      }
      const rawId = rawWatchEventIdOf(w);
      if (
        !(isFreshlyClaimed || isListeningFor(agentService.db, s, w)) ||
        isUnaskedReplyAssignmentOf(s) ||
        (rawId && agentHasEventId(agentService.db, s.agent_id, rawId))
      ) {
        continue;
      }
      const { eventId, ...payload } = w;
      toQueue.push({ assignment: s.id, eventId, payload });
      queued.push(w);
    }
    queue(agentService.db, MATTER_WOKE, toQueue);
  });
  return { queued, unleased };
}

/**
 * What was written in each arrival's chat from an hour before its confirm (its lines were read minutes before it), or
 * nothing for one whose source can't be read now (`wroteSince`). Non-chat items (`chat === ""`) skip `wroteSince`.
 */
function answersOf(facts: ArrivalFacts[], sources?: Descriptor[]) {
  const chatIndices: number[] = [];
  const chatFacts: ArrivalFacts[] = [];
  for (const [i, f] of facts.entries()) {
    if (!f.chat) {
      continue;
    }
    chatIndices.push(i);
    chatFacts.push(f);
  }
  const out: Pick<SourceEvent, "at" | "fromMe" | "id">[][] = facts.map(
    () => []
  );
  if (chatFacts.length === 0) {
    return out;
  }
  const reads = wroteSince(
    chatFacts.map((f) => ({
      draft: { channel: f.source, chat: f.chat },
      since: cursorAt(new Date(Date.parse(f.at) - HOUR)),
    })),
    ...(sources ? [sources] : [])
  );
  for (const [j, idx] of chatIndices.entries()) {
    out[idx] = reads[j] ?? [];
  }
  return out;
}

const isFreshObserverNews = (m: GateMatter): boolean => {
  if (!isOpenMatter(m) || m.control === "owner") {
    return false;
  }
  const holds = deliveredHoldsOf(m, m.delivered);
  if (holds.deferredAt !== undefined || holds.snoozedUntil !== undefined) {
    return false;
  }
  return holds.shown === undefined || hasChangedSinceShown(m);
};

/** Loads open matters with fresh observer news (independent of phone-interruption presentation gates), separating those under his `out` mode (`isOutOf`). */
function loadArrivalNews(
  o: {
    matterFile?: string;
    storedMatters?: GateMatter[];
    units?: Unit[];
  },
  since: string,
  now: Date,
  refOf: (ref: string) => string
) {
  const first = localDate(since);
  const days = [
    daysBefore(first, 2),
    daysBefore(first, 1),
    first,
    localDate(now.toISOString()),
  ];
  const unitList = o.units ?? readUnitDays([...new Set(days)]);
  const file = o.matterFile ?? MATTER_LOG;
  const offerable = (
    o.storedMatters ?? readGateMatters(deletionsNow(), refOf, file)
  ).filter(isFreshObserverNews);
  const isOut = isOutOf(
    instructionsNow(now),
    new Map(offerable.map((m) => [m.id, m]))
  );
  const start = initiativeSince();
  const out: MatterNow[] = [];
  const items: { facts: ArrivalFacts; matter: MatterNow }[] = [];
  for (const m of offerable) {
    const facts = matterArrivalFactsOf(m, unitList, refOf);
    if (
      start !== undefined &&
      (!facts || Date.parse(facts.at) < Date.parse(start))
    ) {
      continue;
    }
    if (
      isOut({
        chats: facts?.chat ? [facts.chat] : [],
        id: m.id,
        owedTo: [],
        projects: m.projects,
        waitingOn: [],
        with: m.people,
      })
    ) {
      out.push(m);
    } else if (facts) {
      items.push({ facts, matter: m });
    }
  }
  return { items, out };
}

/** Builds facts-only `matter.woke` news wakes for eligible fresh observer news without dropping quiet work or assuming an owner reply settles every question. */
function classifyArrivalNews(
  fresh: readonly { facts: ArrivalFacts; matter: MatterNow }[],
  wrote: Pick<SourceEvent, "at" | "fromMe" | "id">[][],
  opts: {
    isOwnerHolding: (id: string | null | undefined) => boolean;
    now: Date;
  }
) {
  const newsWakes: MatterWake[] = [];
  const { ownPromiseWaitHours } = readPreferences();

  for (const [i, { facts: f, matter: m }] of fresh.entries()) {
    const events = wrote[i] ?? [];
    if (
      isOwnPromiseWaitingOf(events, f, opts.now, ownPromiseWaitHours) ||
      opts.isOwnerHolding(m.id)
    ) {
      continue;
    }
    newsWakes.push({
      at: f.at,
      eventId: `${m.id}:news:${f.id}`,
      matter: m.id,
      source: {
        at: f.at,
        channel: f.source,
        sourceRef: sourceRefOf(f.source, f.id),
      },
      why: "news",
    });
  }
  return newsWakes;
}

/**
 * The agent service's single wake poll (`matter.woke`):
 * 1. Routes watch wakes (`watch` matches and `until` expiries from `host/matters/matter-waits.ts`) by durable Matter
 *    subject (reusing an active execution or claiming an eligible standing worker under `SECURITY.md` trust checks).
 * 2. Routes fresh observer-attached news through the same trust-checked claim path, independent of presentation gates
 *    (`shouldInterrupt`) and blanket `hasAnsweredOf` drops, retaining undelivered evidence when no worker is available.
 */
export async function pollMatterWakes(
  agentService: AgentService,
  readPeopleNow: ReadPeople,
  o: {
    isOwnerHolding?: (id: string | null | undefined) => boolean;
    matterFile?: string;
    matterNow?: (id: string) => string;
    now?: Date;
    /** The chat sources read for his answers (default: the enabled ones). */
    sources?: Descriptor[];
    storedMatters?: GateMatter[];
    units?: Unit[];
    waitsCursorFile?: string;
    /** Explicit watch wakes (tests); default reads `host/matters/matter-waits.ts`'s persisted wakes. */
    wakes?: MatterWake[];
  } = {}
) {
  const now = o.now ?? clock();
  const isOwnerHolding = o.isOwnerHolding ?? readIsOwnerHolding();
  const matterNow = o.matterNow ?? readMergedInto();
  const watchWakes = o.wakes ?? readMatterWakes(o.waitsCursorFile, now);
  if (watchWakes.length > 0) {
    const people = await readPeopleNow();
    routeMatterWakes(agentService, watchWakes, {
      isOwnerHolding,
      matterFile: o.matterFile,
      matterNow,
      people,
    });
  }

  // His requests-only mode lets through only the news of his standing ask, reply matters (`isAskedReplyOf`).
  const isRequestsOnly = requestedWorkSince() !== undefined;
  if (isRequestsOnly && !isAgentRepliesOn()) {
    return;
  }
  const since = new Date(now.getTime() - LOOK_BACK).toISOString();
  const people = await readPeopleNow();
  const news = loadArrivalNews(o, since, now, people.refOf);
  const items = isRequestsOnly
    ? news.items.filter((x) => isAskedReplyOf(x.matter))
    : news.items;
  const out = isRequestsOnly
    ? news.out.filter((m) => isAskedReplyOf(m))
    : news.out;
  const shown = [...out];
  if (items.length > 0) {
    shown.push(
      ...routeArrivalNews(agentService, items, o.sources, now, {
        isOwnerHolding,
        matterFile: o.matterFile,
        matterNow,
        people,
      })
    );
  }
  recordMatterDelivered(shown, now.toISOString(), o.matterFile ?? MATTER_LOG);
}

/** Routes fresh arrival news through `routeMatterWakes`; marks only already-seen or actually-queued matters delivered so unclaimed evidence is retained. */
function routeArrivalNews(
  agentService: AgentService,
  items: readonly { facts: ArrivalFacts; matter: MatterNow }[],
  sources: Descriptor[] | undefined,
  now: Date,
  route: {
    isOwnerHolding: (id: string | null | undefined) => boolean;
    matterFile?: string;
    matterNow: (id: string) => string;
    people?: Pick<People, "isKnownToHim">;
  }
) {
  const alreadySeen = seenEventIdsOf(
    agentService.db,
    items.map((x) => x.facts.id)
  );
  const seen = items.filter((item) => alreadySeen.has(item.facts.id));
  const fresh = items.filter((item) => !alreadySeen.has(item.facts.id));
  if (fresh.length === 0) {
    return seen.map((item) => item.matter);
  }
  const wrote = answersOf(
    fresh.map((x) => x.facts),
    sources
  );
  const newsWakes = classifyArrivalNews(fresh, wrote, {
    isOwnerHolding: route.isOwnerHolding,
    now,
  });
  const routed =
    newsWakes.length > 0
      ? routeMatterWakes(agentService, newsWakes, route)
      : { queued: [], unleased: [] };
  const queuedMatters = new Set(routed.queued.map((w) => w.matter));
  return [
    ...seen.map((item) => item.matter),
    ...fresh
      .filter((item) => queuedMatters.has(item.matter.id))
      .map((item) => item.matter),
  ];
}
