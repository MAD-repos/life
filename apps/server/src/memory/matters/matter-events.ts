import { readAppended } from "../../core/jsonl";
import type {
  MatterClosureProof,
  MatterNow,
  MatterNowStep,
} from "../../records/matter-event";
import { MatterEvent } from "../../records/matter-event";
import { todoItemsOf } from "../../todo-list/todo-items-from-ledger";
import type { Deletions, HoldsDeleted } from "../corrections/deletions";
import { isCut, isGone, NO_DELETIONS } from "../corrections/deletions";
import { readLedger } from "../ledger/read-ledger";
import { isDerivedRefOf } from "../refs/refs";
import { withWritersOf } from "../replies/reply-matter";
import { MATTER_LOG } from "../store/memory-paths";
import { citedOfEvent, wordsOfEvent } from "./matter-support";

// Fold events into MatterNow (#2443). Only matter-writer.ts writes memory/matter-log.jsonl.
// Deletion previews match log events. Readers use the SQLite index.

type Kind = MatterEvent["kind"];
type EventOf<K extends Kind> = Extract<MatterEvent, { kind: K }>;

const CONTROL_FIELD = new Map<string, string>([
  ["dismissed", "dismissed"],
  ["feedback", "feedback"],
  ["hand_back", "control"],
  ["reject_close", "rejectedClosures"],
  ["take", "control"],
]);

/** The fields an event sets, which his own event on them holds against Life's later ones. */
function fieldsOf(e: MatterEvent): string[] {
  switch (e.kind) {
    case "watch":
      return ["watch"];
    case "closing":
    case "closed":
    case "reopened":
    case "merged_into":
      return ["lifecycle"];
    case "control":
      return [CONTROL_FIELD.get(e.action) ?? "snooze"];
    case "step_ended":
    case "step_reopened":
      return [`step:${e.step}`];
    default:
      return [];
  }
}

/** Whether an ending of `by` may replace one already proved by `proof`: only his, over Life's or his own other word. */
const isCorrection = (
  by: MatterEvent["by"],
  proof: MatterClosureProof | undefined,
  isSame: boolean
) => by === "owner" && (proof !== "owner" || !isSame);

/** Whether `e` may apply to `m` as it stands. */
const VALID: { [K in Kind]: (m: MatterNow, e: EventOf<K>) => boolean } = {
  closed: (m, e) =>
    !m.mergedInto &&
    (m.lifecycle !== "closed" ||
      isCorrection(e.by, m.closed?.proof, m.closed?.ending === e.ending)),
  closing: (m, e) =>
    m.lifecycle === "open" ||
    (m.lifecycle === "closing" &&
      (Boolean(e.ask && !m.closingAskedAt) || e.nextLook !== undefined)),
  control: (m, e) => {
    if (e.action === "take") {
      return m.lifecycle !== "closed" && m.control === "life";
    }
    return e.action !== "hand_back" || m.control === "owner";
  },
  merged_into: (m) => m.lifecycle !== "closed",
  opened: () => false,
  owner_note: () => true,
  // A merged matter stays where it went: its holder carries it.
  reopened: (m) => m.lifecycle !== "open" && !m.mergedInto,
  revised: (m, e) => e.by === "owner" || isChangeOf(m, e),
  split: () => true,
  step: (m) => m.lifecycle !== "closed",
  step_ended: (m, e) =>
    m.steps.some(
      (s) =>
        s.id === e.step &&
        (!s.ending || isCorrection(e.by, s.endedBy, s.ending === e.ending))
    ),
  step_reopened: (m, e) =>
    e.by === "owner" && m.steps.some((s) => s.id === e.step && s.ending),
  watch: (m, e) =>
    m.lifecycle !== "closed" &&
    (e.watch !== null || !!m.watch) &&
    (e.by === "owner" || isChangeOf(m, e)),
};

/** Whether Life's `revised` or `watch` changes a field of `m` (`nextLook` and `policyHash` count): a re-run's same event is refused, so a pass over unchanged input appends nothing; his own are never refused. */
function isChangeOf(m: MatterNow, e: EventOf<"revised" | "watch">) {
  const apply = APPLY[e.kind] as (
    cur: MatterNow,
    ev: MatterEvent,
    del: Deletions
  ) => MatterNow;
  return !Bun.deepEquals(apply(m, e, NO_DELETIONS), m);
}

/** `m` without the given optional keys. Pure. */
const without = (m: MatterNow, ...keys: (keyof MatterNow)[]): MatterNow =>
  Object.fromEntries(
    Object.entries(m).filter(([k]) => !keys.includes(k as keyof MatterNow))
  ) as MatterNow;

const clearOnClose = [
  "closingRefs",
  "deferredAt",
  "handBack",
  "heldSince",
  "snoozedUntil",
  "waits",
  "watch",
] as const;
const ACTIONABLE_STEP_KINDS = new Set([
  "promise",
  "to_do",
  "todo_item",
  "waiting_on_someone",
]);
export const isActionableStepKind = (kind?: string) =>
  kind === undefined || ACTIONABLE_STEP_KINDS.has(kind);

/** Whether `m` tracks a payment obligation whose `"done"` completion requires full (non-partial) `paidBy` proof. Pure. */
export const isPaymentMatterState = (m: MatterNow): boolean =>
  m.isPayment === true ||
  (m.watch?.triggers.some((t) => t.channels?.includes("payments")) ?? false);

const withPartialPaidBy = (
  existing: readonly string[] | undefined,
  ref: string
): string[] => [...new Set([...(existing ?? []), ref])];

/** Returns the full (non-partial) settlement proof ref on `m` (or from `candidatePaidBy` when not marked partial), or undefined. Pure. */
export function fullPaymentProofOf(
  m: MatterNow,
  candidatePaidBy?: string,
  isCandidatePartial?: boolean
): string | undefined {
  const partials = new Set(m.partialPaidBy ?? []);
  if (
    isCandidatePartial !== true &&
    typeof candidatePaidBy === "string" &&
    !partials.has(candidatePaidBy)
  ) {
    return candidatePaidBy;
  }
  if (typeof m.paidBy === "string" && !partials.has(m.paidBy)) {
    return m.paidBy;
  }
  const doneStepProof = m.steps.find(
    (s) =>
      s.ending === "done" &&
      s.isPartialPayment !== true &&
      typeof s.paidBy === "string" &&
      !partials.has(s.paidBy)
  )?.paidBy;
  return doneStepProof;
}

/** Whether `m` (plus an optional candidate event ref) carries a verified non-partial payment proof. Pure. */
export const hasFullPaymentProof = (
  m: MatterNow,
  candidatePaidBy?: string,
  isCandidatePartial?: boolean
): boolean =>
  fullPaymentProofOf(m, candidatePaidBy, isCandidatePartial) !== undefined;

/** Whether `m` is an open payment matter with a deadline and no full payment proof yet: kept due in sweep so an unpaid demand never goes silent. Pure. */
export const isUnprovedDatedPaymentMatter = (m: MatterNow): boolean =>
  isOpenMatter(m) &&
  isPaymentMatterState(m) &&
  !hasFullPaymentProof(m) &&
  Boolean(m.deadline);

/** Whether `e` would close an open payment matter `"done"` (directly or by fold-closing its last actionable step) without non-partial `paidBy` proof. Pure. */
export function isUnprovedPaymentClose(m: MatterNow, e: MatterEvent): boolean {
  if (e.by === "owner" || !isPaymentMatterState(m)) {
    return false;
  }
  if (e.kind === "closed" && e.ending === "done") {
    return !hasFullPaymentProof(m, e.paidBy, false);
  }
  if (e.kind === "step_ended" && e.ending === "done" && isOpenMatter(m)) {
    const steps = m.steps.map((s) =>
      s.id === e.step
        ? {
            ...s,
            endedBy: e.by,
            ending: e.ending,
            ...(e.isPartialPayment === true ? { isPartialPayment: true } : {}),
            ...(e.paidBy !== undefined ? { paidBy: e.paidBy } : {}),
          }
        : s
    );
    const actionable = steps.filter((s) => isActionableStepKind(s.kind));
    if (actionable.length === 0 || actionable.some((s) => !s.ending)) {
      return false;
    }
    const wouldCloseDone = !actionable.every((s) => s.ending === "dropped");
    if (!wouldCloseDone) {
      return false;
    }
    return !hasFullPaymentProof(m, e.paidBy, e.isPartialPayment);
  }
  return false;
}

/** Applies `step_ended` and fold-closes an open matter once its last actionable step ends, obeying the same guards as `closed` (`rejectedClosures`, `isOnRaisingLineOnly`, `isPastHold`, and on new writes non-partial `paidBy` proof on payment matters). Pure. */
function foldStepEnded(
  m: MatterNow,
  e: EventOf<"step_ended">,
  holds: ReadonlyMap<string, MatterEvent>,
  instants: InstantOf,
  enforcePaymentProof = false
): MatterNow {
  const steps = m.steps.map((s) =>
    s.id === e.step
      ? {
          ...s,
          endedBy: e.by,
          ending: e.ending,
          ...(e.isPartialPayment === true ? { isPartialPayment: true } : {}),
          ...(e.paidBy !== undefined ? { paidBy: e.paidBy } : {}),
        }
      : s
  );
  const partialPaidBy =
    e.isPartialPayment === true && typeof e.paidBy === "string"
      ? withPartialPaidBy(m.partialPaidBy, e.paidBy)
      : m.partialPaidBy;
  const next: MatterNow = {
    ...m,
    ...(partialPaidBy !== undefined ? { partialPaidBy } : {}),
    steps,
  };
  if (!isOpenMatter(m)) {
    return next;
  }
  const actionable = steps.filter((s) => isActionableStepKind(s.kind));
  if (actionable.length === 0 || actionable.some((s) => !s.ending)) {
    return next;
  }
  const ending = actionable.every((s) => s.ending === "dropped")
    ? ("dropped" as const)
    : ("done" as const);
  const foldPaidBy = fullPaymentProofOf(next, e.paidBy, e.isPartialPayment);
  if (e.by !== "owner") {
    if (
      enforcePaymentProof &&
      ending === "done" &&
      isPaymentMatterState(next) &&
      foldPaidBy === undefined
    ) {
      return next;
    }
    const rejected = new Set(m.rejectedClosures ?? []);
    if (e.refs.some((r) => rejected.has(r.ref))) {
      return next;
    }
    const syntheticClose = { ...e, ending, kind: "closed" as const };
    if (isOnRaisingLineOnly(m, syntheticClose)) {
      return next;
    }
    const hold = holds.get(`${e.matterId} lifecycle`);
    if (hold && !isPastHold(syntheticClose, hold, instants)) {
      return next;
    }
  }
  return {
    ...without(next, ...clearOnClose),
    closed: {
      at: e.at,
      ending,
      ...(ending === "done" && foldPaidBy !== undefined
        ? { paidBy: foldPaidBy }
        : {}),
      proof: e.by,
      refs: e.refs,
    },
    control: "life",
    lifecycle: "closed",
  };
}

/** `m` once `e` is applied. Pure. */
const APPLY: {
  [K in Exclude<Kind, "opened">]: (
    m: MatterNow,
    e: EventOf<K>,
    d: Deletions
  ) => MatterNow;
} = {
  closed: (m, e) => ({
    ...without(m, "closingAskedAt", ...clearOnClose),
    closed: {
      at: e.at,
      ending: e.ending,
      ...(e.paidBy !== undefined && { paidBy: e.paidBy }),
      proof: e.by,
      refs: e.refs,
      ...(e.why && { why: e.why }),
    },
    control: "life",
    lifecycle: "closed",
  }),
  closing: (m, e) => ({
    ...m,
    ...(e.ask ? { closingAskedAt: m.closingAskedAt ?? e.at } : {}),
    closingRefs: e.refs,
    lifecycle: "closing",
    ...(e.nextLook === undefined ? {} : { nextLook: e.nextLook }),
    ...(e.paidBy === undefined ? {} : { paidBy: e.paidBy }),
  }),
  control: (m, e, d) => {
    if (e.action === "take") {
      return { ...without(m, "handBack"), control: "owner", heldSince: e.at };
    }
    if (e.action === "hand_back") {
      return {
        ...without(m, "heldSince"),
        control: "life",
        ...(e.by === "owner" && m.heldSince
          ? { handBack: { at: e.at, heldSince: m.heldSince, id: e.id } }
          : {}),
      };
    }
    if (e.action === "dismissed") {
      return { ...m, dismissedAt: e.at };
    }
    if (e.action === "reject_close") {
      return {
        ...m,
        rejectedClosures: [
          ...new Set([
            ...(m.rejectedClosures ?? []),
            ...(e.rejectedRefs ?? []).filter(
              (ref) => !(isGone(ref, d) || isCut(ref, d))
            ),
          ]),
        ],
      };
    }
    if (e.action === "feedback") {
      return { ...m, feedback: e.feedback };
    }
    if (e.action === "defer") {
      return { ...without(m, "snoozedUntil"), deferredAt: e.at };
    }
    // A snooze ended at its own instant (his Undo of a Later) lifts: neither snoozed nor deferred.
    return Date.parse(e.until ?? e.at) <= Date.parse(e.at)
      ? without(m, "snoozedUntil", "deferredAt")
      : { ...without(m, "deferredAt"), snoozedUntil: e.until };
  },
  merged_into: (m, e) => ({
    ...without(m, "watch"),
    lifecycle: "closed",
    mergedInto: e.into,
  }),
  owner_note: (m, e) => {
    const kept = (m.ownerNotes ?? []).filter((n) => n.id !== e.replaces);
    return {
      ...m,
      ownerNotes: [...kept, { at: e.at, id: e.id, text: e.text }],
    };
  },
  // Reopened, it is new to him again: a delivery mark older than this counts as none.
  reopened: (m, e) => ({
    ...without(m, "closed", "closingAskedAt", "closingRefs"),
    lifecycle: "open",
    reopenedAt: e.at,
  }),
  revised: (
    m,
    {
      at,
      body,
      by,
      id: _i,
      isPartialPayment,
      kind: _k,
      matterId: _m,
      opId: _o,
      paidBy,
      refs,
      said: _s,
      ...read
    }
  ) => {
    const base = body === undefined ? m : without(m, "bodySuppressed");
    const partialPaidBy =
      isPartialPayment === true && typeof paidBy === "string"
        ? withPartialPaidBy(m.partialPaidBy, paidBy)
        : m.partialPaidBy;
    const partialSet = new Set(partialPaidBy ?? []);
    const canSetPaidBy =
      isPartialPayment !== true &&
      paidBy !== undefined &&
      (paidBy === null || !partialSet.has(paidBy));
    const nextPaidBy = canSetPaidBy ? paidBy : m.paidBy;
    return {
      ...base,
      ...read,
      ...(body === undefined ? {} : { body, bodyAt: at, bodyBy: by }),
      ...(nextPaidBy !== undefined ? { paidBy: nextPaidBy } : {}),
      ...(partialPaidBy !== undefined ? { partialPaidBy } : {}),
      ...(refs.length > 0 ? { sources: refs } : {}),
    };
  },
  split: (m, e) => ({
    ...m,
    splitInto: [...new Set([...m.splitInto, ...e.into])],
  }),
  step: (m, e) => {
    const partialPaidBy =
      e.isPartialPayment === true && typeof e.paidBy === "string"
        ? withPartialPaidBy(m.partialPaidBy, e.paidBy)
        : m.partialPaidBy;
    return {
      ...m,
      ...(partialPaidBy !== undefined ? { partialPaidBy } : {}),
      steps: [
        ...m.steps,
        {
          ...(e.askAgainAt && { askAgainAt: e.askAgainAt }),
          id: e.id,
          ...(e.isPartialPayment === true ? { isPartialPayment: true } : {}),
          owes: e.owes,
          ...(e.paidBy !== undefined && { paidBy: e.paidBy }),
          refs: e.refs,
          text: e.text,
          ...(e.due && { due: e.due }),
          ...(e.stepKind && { kind: e.stepKind }),
        },
      ],
    };
  },
  step_ended: (m, e) =>
    withWaits(
      {
        ...m,
        steps: m.steps.map((s) =>
          s.id === e.step
            ? {
                ...s,
                endedBy: e.by,
                ending: e.ending,
                ...(e.paidBy !== undefined && { paidBy: e.paidBy }),
              }
            : s
        ),
      },
      Object.fromEntries(
        Object.entries(m.waits ?? {}).filter(
          ([key, w]) => key !== e.step && w.stepId !== e.step
        )
      )
    ),
  step_reopened: (m, e) => ({
    ...m,
    steps: m.steps.map((s) => {
      if (s.id !== e.step) {
        return s;
      }
      const { endedBy: _b, ending: _e, ...owed } = s;
      return owed;
    }),
  }),
  // Independent per-wait updates/cancels (`waitId ?? watch.stepId ?? "default"`); unchanged keeps `since`.
  watch: (m, e) => {
    const key = e.waitId ?? e.watch?.stepId ?? "default";
    const prior: Record<string, NonNullable<MatterNow["watch"]>> = {
      ...(m.waits ?? (m.watch ? { default: m.watch } : {})),
    };
    if (e.watch === null) {
      return withWaits(
        m,
        Object.fromEntries(Object.entries(prior).filter(([k]) => k !== key))
      );
    }
    const { since = e.at, ...was } = prior[key] ?? {};
    const kept = Bun.deepEquals(was, e.watch) ? since : e.at;
    return withWaits(m, { ...prior, [key]: { ...e.watch, since: kept } });
  },
};

const withWaits = (
  m: MatterNow,
  waits: Record<string, NonNullable<MatterNow["watch"]>>
): MatterNow => {
  const entries = Object.entries(waits);
  const primary = waits.default ?? entries[0]?.[1];
  return {
    ...without(m, "waits", "watch"),
    ...(entries.length > 0 ? { waits } : {}),
    ...(primary ? { watch: primary } : {}),
  };
};

const openedOf = ({
  at,
  body,
  by,
  id: _i,
  isPartialPayment,
  kind: _k,
  matterId,
  opId: _o,
  paidBy,
  said: _s,
  ...e
}: EventOf<"opened">): MatterNow => ({
  ...e,
  ...(body === undefined ? {} : { body, bodyAt: at, bodyBy: by }),
  control: "life",
  id: matterId,
  lastEventAt: at,
  lifecycle: "open",
  openedAt: at,
  ...(isPartialPayment === true && typeof paidBy === "string"
    ? { partialPaidBy: [paidBy] }
    : paidBy !== undefined
      ? { paidBy }
      : {}),
  revision: 1,
  splitInto: [],
  steps: [],
});

/** Whether Life's event `e` rests on raw evidence (a person's own line, his record), never on Life's reading alone. */
const hasRawRef = (e: MatterEvent) => {
  if (e.kind === "opened") {
    return !isDerivedRefOf(e.primary.ref);
  }
  return !("refs" in e) || e.refs.some((r) => !isDerivedRefOf(r.ref));
};

/** A source record's own instant, read by the caller from the record (never the instant an event claims for it). */
export type InstantOf = (ref: string) => string | undefined;

/** The records' own instants Life knows: a to-do item key's latest close in the ledger (`lastClosedAt`, which only moves forward, so a fold decides the same on every read); other records none yet. The ledger is read once, at the first ask. */
export const recordInstantsNow = (): InstantOf => {
  let closes: Map<string, string> | undefined;
  return (ref) => {
    closes ??= new Map(
      [...todoItemsOf(readLedger()).values()].flatMap((it) =>
        it.lastClosedAt ? [[it.key, it.lastClosedAt]] : []
      )
    );
    return closes.get(ref);
  };
};

/** Whether Life's event `e` passes his hold on its field (`hold`, his last event on it): never, but a close or closing after his reopen, or a step's ending after his reopen of that step (his Undo, then a re-tick), citing a raw record whose own instant (`instants`) is newer than his word (the safe reopen). */
const isPastHold = (e: MatterEvent, hold: MatterEvent, instants: InstantOf) =>
  ((hold.kind === "reopened" &&
    (e.kind === "closed" || e.kind === "closing")) ||
    (hold.kind === "step_reopened" && e.kind === "step_ended")) &&
  e.refs.some((r) => {
    const at = isDerivedRefOf(r.ref) ? undefined : instants(r.ref);
    return at !== undefined && Date.parse(at) > Date.parse(hold.at);
  });

/** Whether Life's close or closing of `m` rests only on the line that raised it (3A, root cause 1), Life's own readings beside it proving nothing: any other raw line may prove it, its instant shared too (a recording's turns can share one); a drop needs no new line. */
const isOnRaisingLineOnly = (m: MatterNow, e: MatterEvent) =>
  (e.kind === "closing" ||
    (e.kind === "closed" && e.ending === "done" && !e.why)) &&
  e.refs.every((r) => isDerivedRefOf(r.ref) || r.ref === m.primary.ref);

/** Whether `e` applies to `m` (none yet: only an `opened`), given his holds on its fields. `enforcePaymentProof` applies only on new writes, never when replaying stored historical events. */
function isAcceptedOf(
  m: MatterNow | undefined,
  e: MatterEvent,
  holds: readonly MatterEvent[],
  instants: InstantOf,
  enforcePaymentProof = false
) {
  const isValid = m
    ? (VALID[e.kind] as (m: MatterNow, e: MatterEvent) => boolean)(m, e)
    : e.kind === "opened";
  return (
    isValid &&
    (e.by === "owner" ||
      (hasRawRef(e) &&
        !(m && isOnRaisingLineOnly(m, e)) &&
        !(enforcePaymentProof && m && isUnprovedPaymentClose(m, e)) &&
        holds.every((h) => isPastHold(e, h, instants))))
  );
}

/** One accepted event as the fold and the index keep it: who wrote it, its kind, its step, and the end event an Undo cites (`undoes`). */
export interface AcceptedMatterEvent {
  by: MatterEvent["by"];
  id: string;
  kind: MatterEvent["kind"];
  opId?: string;
  step?: string;
  undoes?: string;
}

/** A fold of the log so far: each matter as it stands, his holds by matter and field (`fieldsOf`), accepted events per matter, and the events refused. */
export interface MatterFold {
  /** Accepted event identities and Undo citations per matter, in log order (`revision` equals the list's length). */
  accepted: Map<string, AcceptedMatterEvent[]>;
  byId: Map<string, MatterNow>;
  /** His last event on a field, keyed `<matter id> <field>`. */
  holds: Map<string, MatterEvent>;
  refused: string[];
}

const acceptedEventOf = (e: MatterEvent): AcceptedMatterEvent => ({
  by: e.by,
  id: e.id,
  kind: e.kind,
  ...(e.opId && { opId: e.opId }),
  ...("step" in e && { step: e.step }),
  ...("undoes" in e && e.undoes && { undoes: e.undoes }),
});

export const emptyMatterFold = (): MatterFold => ({
  accepted: new Map(),
  byId: new Map(),
  holds: new Map(),
  refused: [],
});

function applyOneEvent(
  m: MatterNow | undefined,
  e: MatterEvent,
  holds: ReadonlyMap<string, MatterEvent>,
  instants: InstantOf,
  d: Deletions,
  enforcePaymentProof = false
): MatterNow {
  if (!m) {
    return openedOf(e as EventOf<"opened">);
  }
  const apply = APPLY[e.kind as Exclude<Kind, "opened">] as (
    cur: MatterNow,
    ev: MatterEvent,
    del: Deletions
  ) => MatterNow;
  const next =
    e.kind === "step_ended"
      ? foldStepEnded(m, e, holds, instants, enforcePaymentProof)
      : apply(m, e, d);
  return { ...next, lastEventAt: e.at, revision: m.revision + 1 };
}

/** `events` (in log order) folded into `fold`, in place, and returned. The combining rule: his event on a field beats every later event of Life's (a model's, code's) on it until his next one on it (his hand-back gives control back), and his ending corrects Life's; Life's events rest on raw evidence (an opening's primary too), a close or closing on Life's needs a record newer than it by `instants`, the record's own instant; a merged matter is never reopened; an event that changes nothing valid is refused. Resumable: the matter index (`matter-index.ts`) folds only new lines. Pass `enforcePaymentProof: true` on new writes only so historical log replays never reinterpret stored closes. */
export function foldMatterEvents(
  fold: MatterFold,
  events: readonly MatterEvent[],
  instants: InstantOf,
  d: Deletions,
  opts?: { enforcePaymentProof?: boolean }
) {
  const enforcePaymentProof = opts?.enforcePaymentProof === true;
  const { accepted, byId, holds, refused } = fold;
  for (const e of events) {
    const m = byId.get(e.matterId);
    const keys = fieldsOf(e).map((f) => `${e.matterId} ${f}`);
    const held = keys.flatMap((k) => holds.get(k) ?? []);
    if (!isAcceptedOf(m, e, held, instants, enforcePaymentProof)) {
      refused.push(e.id);
      continue;
    }
    byId.set(
      e.matterId,
      withWritersOf(
        applyOneEvent(m, e, holds, instants, d, enforcePaymentProof),
        e
      )
    );
    const list = accepted.get(e.matterId);
    if (list) {
      list.push(acceptedEventOf(e));
    } else {
      accepted.set(e.matterId, [acceptedEventOf(e)]);
    }
    const isHandBack = e.kind === "control" && e.action === "hand_back";
    for (const k of e.by === "owner" ? keys : []) {
      if (isHandBack) {
        holds.delete(k);
      } else {
        holds.set(k, e);
      }
    }
  }
  return fold;
}

/** The matters `events` (in log order) make, and the ids of the events refused (`foldMatterEvents`). Pure. */
export function projectMatterEvents(
  events: readonly MatterEvent[],
  instants: InstantOf,
  d: Deletions
) {
  const { byId, refused } = foldVisibleMatterEvents(
    emptyMatterFold(),
    events,
    instants,
    d
  );
  return { matters: [...byId.values()], refused };
}

/** Whether `m` is open (not closing, closed, or merged). Pure. */
export const isOpenMatter = (m: Pick<MatterNow, "lifecycle" | "mergedInto">) =>
  m.lifecycle === "open" && !m.mergedInto;
/** Whether `m` is closing (an indirect ending clue awaiting confirmation, not merged). Pure. */
export const isClosingMatter = (
  m: Pick<MatterNow, "lifecycle" | "mergedInto">
) => m.lifecycle === "closing" && !m.mergedInto;
/** Whether `m` is still active in screening: open or closing, never closed or merged. Pure. */
export const isEligibleForMatterReview = (
  m: Pick<MatterNow, "lifecycle" | "mergedInto">
) => isOpenMatter(m) || isClosingMatter(m);
/** A step by its id or first ref, which owns it; later refs only cite evidence. */
export const stepOfRef = (m: MatterNow, ref: string) =>
  m.steps.find((s) => s.id === ref || s.refs[0]?.ref === ref);
const isOwed = (s: MatterNowStep) => !s.ending;
/** Open matters breaking the invariant: each must carry a watch, an owner step, or a live worker lease. Pure. */
export const uncarriedOpenMattersOf = (
  matters: readonly MatterNow[],
  hasLiveLease: (matterId: string) => boolean
) =>
  matters.filter(
    (m) =>
      isOpenMatter(m) &&
      !m.watch &&
      !m.steps.some((s) => s.owes === "owner" && isOwed(s)) &&
      !isUnprovedDatedPaymentMatter(m) &&
      !hasLiveLease(m.id)
  );
/** The log's events in order, each line parsed once per process (`readAppended`). */
export const readMatterLog = (file = MATTER_LOG): readonly MatterEvent[] =>
  readAppended(
    file,
    MatterEvent,
    (): MatterEvent[] => [],
    (all, e) => {
      all.push(e);
    }
  );
/** Every ref whose deletion changes `e` or its folded rejection list, for index invalidation. */
export const eventRefsOf = (e: MatterEvent) => [
  e.id,
  e.matterId,
  ...citedOfEvent(e),
  ...(e.kind === "control" && e.action === "reject_close"
    ? (e.rejectedRefs ?? [])
    : []),
];
/** Whether a deletion takes event `e`: its id, matter, or any cited record deleted/cut. */
export const isEventDeleted = (e: MatterEvent, d: Deletions) =>
  isGone(e.id, d) ||
  isGone(e.matterId, d) ||
  citedOfEvent(e).some((r) => isGone(r, d) || isCut(r, d));
/** Folds visible events in log order; deleting a `revised` prose body sets `bodySuppressed` instead of restoring stale prose. */
export function foldVisibleMatterEvents(
  fold: MatterFold,
  events: readonly MatterEvent[],
  instants: InstantOf,
  d: Deletions
) {
  for (const e of events) {
    if (isEventDeleted(e, d)) {
      if (e.kind === "revised" && e.body !== undefined) {
        const cur = fold.byId.get(e.matterId);
        if (cur) {
          fold.byId.set(e.matterId, {
            ...without(cur, "body", "bodyAt", "bodyBy"),
            bodySuppressed: true,
          });
        }
      }
      continue;
    }
    foldMatterEvents(fold, [e], instants, d);
  }
  return fold;
}

/** The log's events a deletion takes by id (`isReached` or holding deleted words). */
export const matterEventsReachedOf = (
  isReached: (ref: string) => boolean,
  holdsWords: HoldsDeleted,
  file = MATTER_LOG
) =>
  readMatterLog(file)
    .filter((e) => {
      const refs = "refs" in e ? e.refs : [];
      const quotes = refs.flatMap((r) => (r.quote ? [r.quote] : []));
      if (e.kind === "opened" && e.primary.quote) {
        quotes.push(e.primary.quote);
      }
      return (
        citedOfEvent(e).some(isReached) ||
        holdsWords([...wordsOfEvent(e), ...quotes, e.said ?? null], [])
      );
    })
    .map((e) => e.id);
