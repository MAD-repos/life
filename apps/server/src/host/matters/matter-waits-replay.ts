import { log } from "../../core/log";
import { errorOf } from "../../core/log-line";
import type { ListenedSource } from "../../events/events";
import { messageMatchableOf, messagePayloadOf } from "../../events/events";
import type { deletionsNow } from "../../memory/corrections/corrections";
import { sourceRefOf } from "../../memory/corrections/deletions";
import type { People } from "../../memory/people/read-people";

interface ReplayWatch {
  since: string;
  watchKey: string;
}

interface ReplayedItem {
  matchable: ReturnType<typeof messageMatchableOf>;
  source: {
    at: string;
    channel: ReturnType<typeof messagePayloadOf>["source"];
    ref: string;
  };
}

interface ReplayResult {
  replayedItems: ReplayedItem[];
  replayedSources: Map<string, Set<string>>;
}

interface ReplayParams {
  activeSources: readonly ListenedSource[];
  alreadySeen: ReadonlySet<string>;
  deletions: ReturnType<typeof deletionsNow>;
  hasCursor: boolean;
  hasMore: boolean;
  now: Date;
  people: People;
  prevWatchSources: Record<string, Record<string, string>>;
  waiting: readonly ReplayWatch[];
}

const earliestSinceOf = (
  watches: readonly ReplayWatch[],
  fallback: string
): string => {
  let earliest = watches[0]?.since ?? fallback;
  for (const w of watches) {
    if (w.since < earliest) {
      earliest = w.since;
    }
  }
  return earliest;
};

const recordReplayedSource = (
  replayed: Map<string, Set<string>>,
  watches: readonly ReplayWatch[],
  name: string
): void => {
  for (const w of watches) {
    const set = replayed.get(w.watchKey) ?? new Set<string>();
    set.add(name);
    replayed.set(w.watchKey, set);
  }
};

const pushReplayedEvent = (args: {
  deletedRefs: ReadonlySet<string>;
  event: ReturnType<ListenedSource["read"]>[number];
  out: ReplayedItem[];
  people: People;
  seenEventIds: Set<string>;
  sourceName: string;
}): void => {
  const ref = sourceRefOf(args.sourceName, args.event.id);
  if (args.seenEventIds.has(ref) || args.deletedRefs.has(ref)) {
    return;
  }
  args.seenEventIds.add(ref);
  const m = messagePayloadOf(args.event, args.people);
  args.out.push({
    matchable: messageMatchableOf(m, args.event, args.people),
    source: { at: m.at, channel: m.source, ref },
  });
};

const replayOneSource = (
  params: ReplayParams &
    ReplayResult & {
      needsReplay: readonly ReplayWatch[];
      seenEventIds: Set<string>;
      source: ListenedSource;
    }
): void => {
  const { source: s } = params;
  try {
    const from = new Date(
      earliestSinceOf(params.needsReplay, params.now.toISOString())
    );
    for (const ev of s.read(from)) {
      pushReplayedEvent({
        deletedRefs: params.deletions.refs,
        event: ev,
        out: params.replayedItems,
        people: params.people,
        seenEventIds: params.seenEventIds,
        sourceName: s.name,
      });
    }
    recordReplayedSource(params.replayedSources, params.needsReplay, s.name);
  } catch (error) {
    log("source.read", {
      ...errorOf(error),
      ok: false,
      source: s.name,
      what: "matter_waits_replay",
    });
  }
};

const registerInitialSources = (
  sources: readonly ListenedSource[],
  waiting: readonly ReplayWatch[],
  replayed: Map<string, Set<string>>
): void => {
  for (const s of sources) {
    try {
      s.incoming(undefined);
      recordReplayedSource(replayed, waiting, s.name);
    } catch {
      // Disconnected sources stay unregistered so reconnect triggers replay.
    }
  }
};

const initialReplayResult = (params: ReplayParams): ReplayResult => {
  const replayedSources = new Map<string, Set<string>>();
  if (!params.hasMore) {
    registerInitialSources(
      params.activeSources,
      params.waiting,
      replayedSources
    );
  }
  return { replayedItems: [], replayedSources };
};

const replayNewlyRegisteredWatches = (params: ReplayParams): ReplayResult => {
  if (!params.hasCursor) {
    return initialReplayResult(params);
  }
  const result: ReplayResult = {
    replayedItems: [],
    replayedSources: new Map(),
  };
  const seenEventIds = new Set(params.alreadySeen);
  for (const source of params.activeSources) {
    const needsReplay = params.waiting.filter(
      (w) => params.prevWatchSources[w.watchKey]?.[source.name] !== w.since
    );
    if (needsReplay.length > 0) {
      replayOneSource({
        ...params,
        ...result,
        needsReplay,
        seenEventIds,
        source,
      });
    }
  }
  return result;
};

const nextWatchSourcesOf = (
  current: readonly ReplayWatch[],
  prevWatchSources: Record<string, Record<string, string>>,
  replayedSources: ReadonlyMap<string, ReadonlySet<string>>
): Record<string, Record<string, string>> =>
  Object.fromEntries(
    current.flatMap((w) => {
      const kept = Object.entries(prevWatchSources[w.watchKey] ?? {}).filter(
        ([, since]) => since === w.since
      );
      const fresh = [...(replayedSources.get(w.watchKey) ?? [])].map(
        (src) => [src, w.since] as const
      );
      const merged = Object.fromEntries([...kept, ...fresh]);
      return Object.keys(merged).length > 0
        ? [[w.watchKey, merged] as const]
        : [];
    })
  );

export { earliestSinceOf, nextWatchSourcesOf, replayNewlyRegisteredWatches };
