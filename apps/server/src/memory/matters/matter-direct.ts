import { clock } from "../../core/clock";
import type { EventFilter } from "../../records/registered-agent";
import { deletionsNow } from "../corrections/corrections";
import {
  instructionsNow,
  instructionsOn,
  isDirectOn,
  isLiveOf,
  predecessorsOf,
  readInstructions,
} from "../ledger/instructions";
import { readMergedInto, readOpenMatters } from "./matter-index-reads";
import { matterSubjectOf } from "./matter-subject";

// Direct-handling predicate (`direct` / `no-direct` instructions) and watch trigger expansion.
/** Whether his `direct` holds on a matter/event, read once per tick. */
export function readIsDirect(now = clock()) {
  const all = readInstructions();
  const replaced = new Set(all.flatMap(predecessorsOf));
  if (
    !all.some((i) => i.effect?.kind === "direct" && isLiveOf(i, replaced, now))
  ) {
    return () => false;
  }
  const lines = instructionsNow(now).filter(
    (i) => i.effect?.kind === "direct" || i.effect?.kind === "no-direct"
  );
  const matterNow = readMergedInto(deletionsNow());
  const open = new Map(readOpenMatters().map((m) => [m.id, m]));
  return (matter: string | null | undefined, payload = "{}") => {
    const m = matter ? open.get(matterNow(matter)) : undefined;
    const of = m ? matterSubjectOf(m) : {};
    const e = payloadSubjectOf(payload);
    return isDirectOn(
      instructionsOn(lines, {
        ...of,
        channels: [...(of.channels ?? []), ...e.channels],
        matter: of.matter ?? (e.matter && matterNow(e.matter)),
        people: [...(of.people ?? []), ...e.people],
      })
    );
  };
}

/** Trigger expansion for one watch's filters (#2254 incoming-only default). Pure. */
export const expandWatchTriggersOf = (
  triggers: readonly EventFilter[],
  people: readonly string[],
  isDirect: boolean
): EventFilter[] =>
  [...triggers, ...(isDirect ? people.map((person) => ({ person })) : [])].map(
    (f) => ({ from_me: false, ...f })
  );

/** Who and where an agent service event is about, from its payload's facts (`person`, `people`, `chat`, `source`, `matter`). Pure. */
function payloadSubjectOf(payload: string) {
  let p: Record<string, unknown> = {};
  try {
    p = JSON.parse(payload) ?? {};
  } catch {
    // Not JSON: about nothing.
  }
  const text = (v: unknown) => (typeof v === "string" ? [v] : []);
  return {
    channels: [...text(p.chat), ...text(p.source)],
    matter: typeof p.matter === "string" ? p.matter : undefined,
    people: [
      ...text(p.person),
      ...(Array.isArray(p.people) ? p.people.flatMap(text) : []),
    ],
  };
}
