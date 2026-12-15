import {
  agentHasEventId,
  seenEventIdsOf,
} from "../../agent-service-reads/agent-reads";
import type { AssignmentRow } from "../../agent-service-reads/agent-service-read";
import {
  assignmentOf,
  standingAgents,
} from "../../agent-service-reads/agent-service-read";
import {
  lastWorkerOfMatter,
  leasedAssignmentOf,
} from "../../agent-service-reads/matter-wake-reads";
import { matterWorkOf } from "../../agent-service-reads/move-read";
import { requestedWaitSince } from "../../agent-service-reads/requested-work";
import { clock, daysBefore, HOUR } from "../../core/clock";
import { PREFERENCE_DEFAULTS } from "../../core/preferences";
import { readPreferences, requestedWorkSince } from "../../core/settings";
import type { ArrivalFacts } from "../../events/events";
import type { MatterWake } from "../../host/matters/matter-waits";
import { MATTER_WOKE, readMatterWakes } from "../../host/matters/matter-waits";
import { cursorAt } from "../../memory/asks/draft";
import { deletionsNow } from "../../memory/corrections/corrections";
import { sourceRefOf } from "../../memory/corrections/deletions";
import {
  instructionsNow,
  matterOverridesNow,
} from "../../memory/ledger/instructions";
import { selectWorkerOf } from "../../memory/matters/held-matters";
import type { GateMatter } from "../../memory/matters/matter-delivery";
import {
  readGateMatters,
  recordMatterDelivered,
  shouldInterrupt,
} from "../../memory/matters/matter-delivery";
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
import { MATTER_LOG } from "../../memory/store/memory-paths";
import { localDate } from "../../memory/time/zone-store";
import { readUnitDays } from "../../memory/units/read-units";
import type { MatterNow } from "../../records/matter-event";
import type { SourceEvent } from "../../records/source";
import type { Unit } from "../../records/unit";
import type { Descriptor } from "../../sources/shared/contract";
import { openAssignment } from "../assignments/assignment-writes";
import type { AgentService } from "../store/agent-service-writes";
import {
  queue,
  runAgentServiceTransaction,
} from "../store/agent-service-writes";
import type { ReadPeople } from "./event-queue";

// Unified matter wake router (#2443, C2): routes facts-only `matter.woke` wakes from the single watch loop
// (`host/matters/matter-waits.ts`: non-ending watch match or `until` expiry) and from observer-attached news to the worker
// holding that matter's `matter_work` lease. Respects `control === "owner"`, never emits message
// words, and never registers an agent (unleased matters stay eligible for cheap re-read / `assignNextMatters`).

/** How many hours of units each poll reads to place an arrival's chat. */
const LOOK_BACK = 12 * HOUR;

/**
 * Whether he answered an arrival: he wrote in its chat after its newest line, another person's (`events`: what was
 * written there since before it, oldest first), so no agent wakes. His own newest line is a commitment, never answered
 * by his next one. Unseen newest line (older than the read): after the confirm. A mail arrival's chat is its thread.
 */
export function hasAnsweredOf(
  events: Pick<SourceEvent, "at" | "fromMe" | "id">[],
  f: Pick<ArrivalFacts, "at" | "id">
) {
  const newest = events.find((e) => e.id === f.id);
  if (newest?.fromMe) {
    return false;
  }
  const after = newest?.at ?? f.at;
  return events.some((e) => e.fromMe && e.at > after);
}

/**
 * Whether an arrival is his own commitment, its newest line his (`events` as `hasAnsweredOf` reads them), still within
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
      at: m.lastEventAt,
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

const isAuthorizedForClaim = (
  matter: MatterNow,
  w: MatterWake,
  people?: Pick<People, "isKnownToHim">
): boolean => {
  const isAllowed = people
    ? isMatterAuthorizedForUnattendedWork(matter, people)
    : matter.origin !== "inferred";
  if (!isAllowed) {
    return false;
  }
  const since = requestedWorkSince();
  if (since === undefined) {
    return true;
  }
  const cutoff = Date.parse(since);
  const openedAt = Date.parse(matter.openedAt ?? matter.lastEventAt);
  const wakeAt = Date.parse(w.source?.at ?? w.until ?? w.at);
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
  const matter =
    matterWorkOf(agentService.db, canonical)?.lease === "parked"
      ? undefined
      : readMatterById(canonical, deletionsNow(), opts.matterFile);
  if (
    !(matter && isOpenMatter(matter)) ||
    matter.control === "owner" ||
    !isAuthorizedForClaim(matter, w, opts.people)
  ) {
    return undefined;
  }
  const worker = selectWorkerOf(standingAgents(agentService.db))({
    lastWorker: lastWorkerOfMatter(agentService.db, canonical),
  });
  if (!worker) {
    return undefined;
  }
  const asgId = openAssignment(agentService, worker.id, {
    matter: canonical,
    openedBy: matter.origin === "inferred" ? "agent_service" : "owner",
    ...(matter.origin !== "inferred" && matter.goal
      ? { said: matter.goal }
      : {}),
  });
  return assignmentOf(agentService.db, asgId) ?? undefined;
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
  const matterNow = opts.matterNow ?? readMergedInto();
  const queued: MatterWake[] = [];
  const unleased: MatterWake[] = [];
  runAgentServiceTransaction(agentService.db, () => {
    const toQueue: {
      assignment: string;
      eventId: string;
      payload: Omit<MatterWake, "eventId">;
    }[] = [];
    for (const w of wakes) {
      if (isOwnerHolding(w.matter)) {
        continue;
      }
      let s = leasedAssignmentOf(agentService.db, w.matter, matterNow);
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

/** Loads open matters with unoffered observer news (`shouldInterrupt`), separating those under his `out` mode (`isOutOf`). */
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
  const { minInterruptImpact } = readPreferences();
  const overrides = matterOverridesNow(now);
  const offerable = (
    o.storedMatters ?? readGateMatters(deletionsNow(), refOf, file)
  ).filter((m) => shouldInterrupt(m, now, minInterruptImpact, overrides));
  const isOut = isOutOf(
    instructionsNow(now),
    new Map(offerable.map((m) => [m.id, m]))
  );
  const out: MatterNow[] = [];
  const items: { facts: ArrivalFacts; matter: MatterNow }[] = [];
  for (const m of offerable) {
    const facts = matterArrivalFactsOf(m, unitList, refOf);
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
      continue;
    }
    if (facts) {
      items.push({ facts, matter: m });
    }
  }
  return { items, out };
}

/** Splits unqueued observer news into leased `matter.woke` wakes and matters to mark offered. */
function classifyArrivalNews(
  agentService: AgentService,
  fresh: readonly { facts: ArrivalFacts; matter: MatterNow }[],
  wrote: Pick<SourceEvent, "at" | "fromMe" | "id">[][],
  opts: {
    isOwnerHolding: (id: string | null | undefined) => boolean;
    matterNow: (id: string) => string;
    now: Date;
  }
) {
  const toMarkOffered: MatterNow[] = [];
  const newsWakes: MatterWake[] = [];
  const { ownPromiseWaitHours } = readPreferences();

  for (const [i, { facts: f, matter: m }] of fresh.entries()) {
    const events = wrote[i] ?? [];
    if (hasAnsweredOf(events, f)) {
      toMarkOffered.push(m);
      continue;
    }
    if (
      isOwnPromiseWaitingOf(events, f, opts.now, ownPromiseWaitHours) ||
      opts.isOwnerHolding(m.id)
    ) {
      continue;
    }
    toMarkOffered.push(m);
    if (leasedAssignmentOf(agentService.db, m.id, opts.matterNow)) {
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
  }
  return { newsWakes, toMarkOffered };
}

/**
 * The agent service's single wake poll (`matter.woke`):
 * 1. Routes watch wakes (`watch` matches and `until` expiries from `host/matters/matter-waits.ts`) to each matter's leased
 *    worker (`matter_work`).
 * 2. Routes observer-attached news to leased workers as facts-only `matter.woke` (`why: "news"`), respecting
 *    `control === "owner"`, `out` mode, chat replies, and his `ownPromiseWaitHours`.
 * Unleased matters are never auto-assigned to an agent: the matter is marked offered and stays eligible for
 * `assignNextMatters` (`MAX_CONCURRENT_AUTOMATIC_ASSIGNMENTS`).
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

  if (requestedWorkSince() !== undefined) {
    return;
  }
  const since = new Date(now.getTime() - LOOK_BACK).toISOString();
  const people = await readPeopleNow();
  const { items, out } = loadArrivalNews(o, since, now, people.refOf);
  const shown = [...out];
  if (items.length > 0) {
    shown.push(
      ...routeArrivalNews(agentService, items, o.sources, now, {
        isOwnerHolding,
        matterNow,
      })
    );
  }
  recordMatterDelivered(shown, now.toISOString(), o.matterFile ?? MATTER_LOG);
}

/** Routes fresh arrival news to leased workers; the matters it showed him, to mark delivered. */
function routeArrivalNews(
  agentService: AgentService,
  items: readonly { facts: ArrivalFacts; matter: MatterNow }[],
  sources: Descriptor[] | undefined,
  now: Date,
  route: {
    isOwnerHolding: (id: string | null | undefined) => boolean;
    matterNow: (id: string) => string;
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
  const { newsWakes, toMarkOffered } = classifyArrivalNews(
    agentService,
    fresh,
    wrote,
    {
      ...route,
      now,
    }
  );
  if (newsWakes.length > 0) {
    routeMatterWakes(agentService, newsWakes, route);
  }
  return [...seen.map((item) => item.matter), ...toMarkOffered];
}
