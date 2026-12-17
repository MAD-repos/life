import type { AssignmentRow } from "../../agent-service-reads/agent-service-read";
import {
  assignmentOf,
  currentAssignmentOf,
  readCursor,
} from "../../agent-service-reads/agent-service-read";
import { currentSubjectOf } from "../../agent-service-reads/requested-work";
import { threadEntryOf } from "../../agent-service-reads/thread-reads";
import { clock, DAY, HOUR, MIN } from "../../core/clock";
import { readLines } from "../../core/file-lines";
import { log } from "../../core/log";
import { errorOf } from "../../core/log-line";
import { pushIdOf } from "../../core/push-id";
import { notDone } from "../../core/refused";
import { ownerWorkSince } from "../../core/settings";
import { ASK_TOLD } from "../../events/events";
import { readLedgerAskById } from "../../memory/ledger/ledger-store";
import { parseLedgerEntry } from "../../memory/ledger/read-ledger";
import { LEDGER } from "../../memory/store/memory-paths";
import {
  dayNow,
  localDate,
  localTime,
  time,
} from "../../memory/time/zone-store";
import type { LedgerEntry } from "../../records/ledger-entry";
import { isSpokenOrForwardedOwnerAsk } from "../../records/ledger-entry";
import { notifyPhone } from "../../sources/voice-server/voice-server-push";
import type {
  MainSessionAnswer,
  MainSessionLine,
} from "../../wire/main-session-wire";
import { roleAssignmentOf, roleStartBlockOf } from "../assignments/role-agents";
import type { AgentService } from "../store/agent-service-writes";
import {
  queue,
  readSpokenAndForwardedOwnerAsksCursor,
  recordToldWork,
  saveCursor,
  saveSpokenAndForwardedOwnerAsksCursor,
} from "../store/agent-service-writes";
import { recordThreadEntryProgress } from "../store/thread-writes";
import { askLife, isAsking } from "./main-session";
import {
  answerEntry,
  askEntryOf,
  endEntryWith,
  openEntry,
  screenOf,
} from "./thread-entries";

// The agent service's one intake of his asks of the agent service in the ledger, of two kinds (`isSpokenOrForwardedOwnerAsk` takes both), each tick:
// his spoken asks ("hey Life", `host/watcher/hear.ts`) and the told asks (below). Its stored cursor keeps
// its old name, `spoken-asks`. Every spoken ask is one ask of the main session, as his words through Ask Life are (his decision of 27 Nov
// 2026: "The main session"; it hands work on with `forward_owner_ask_to_agent`), and always ends with something he sees (his "Yes,
// always reply" of that day): its thread entry, opened with one push that Life heard him, then its
// answer or its error (`askLife`). Its receipt is that entry (`ask_key`: the ask's id), so an ask is asked once;
// it waits in the cursor until its entry is answered. One cut by a restart (its turn begun, held by no process) ends
// with a line saying so, never asked again (`storedAnswerOf`): its acts would run twice. His words the main session handed to one agent
// (`after.to`, `forward_owner_ask_to_agent`) go to that assignment, else its agent's open one, else (its agent ended) to the default
// worker's, registered on the worker brief when none is active (`workerAssignmentOf`); these are the told asks, their receipt their `ask.told` event row, looked for across every agent. An assignment
// that closes gives back what it never handed (`giveBack`). From its own cursor, at most `ROWS_PER_TICK` new lines a
// tick, plus the asks that wait; never dropped, no age limit.

const ROWS_PER_TICK = 1000;

/** Where told ask `ask` was received (its `ask.told` event row, for any agent), or null before. */
const receiptOf = (db: AgentService["db"], ask: string) =>
  db
    .query<{ assignment_id: string; rowid: number }, [string, string]>(
      "select assignment_id, rowid from event where name = ? and event_id = ?"
    )
    .get(ASK_TOLD, ask);

/** His words the main session handed to one agent (`after.to`, an assignment); else a spoken ask. */
const toldToOf = (a: LedgerEntry) =>
  typeof a.after.to === "string" ? a.after.to : undefined;

/**
 * Where his words told to assignment `to` go: there while it is open, else its agent's open assignment outside requests-only mode; no destination when
 * there is none (its agent ended: they go to the default worker, `workerAssignmentOf`).
 */
function toldPlaceOf(db: AgentService["db"], to: string) {
  const s = assignmentOf(db, to);
  if (!s || s.closed_at === null) {
    return s?.id ?? null;
  }
  const now =
    ownerWorkSince() === undefined
      ? currentAssignmentOf(db, s.agent_id)
      : undefined;
  return now?.closed_at === null ? now.id : undefined;
}

/** A told ask's `ask.told` facts: where his words are and the assignment they were told to, never the words. */
const payloadOf = (a: LedgerEntry, to: string, place?: string) => ({
  ...(to === place &&
    a.after.subjectRef !== undefined && { subjectRef: a.after.subjectRef }),
  ask: a.id,
  at: a.instruction?.at ?? a.at,
  by: { to, why: "told" as const },
});

// A superseded ask remains on its original subject in the ledger. It is not an
// orphan to send to another worker, even when the intake is replayed.
const isSuperseded = (
  db: AgentService["db"],
  to: string,
  a: LedgerEntry
): boolean =>
  ownerWorkSince() !== undefined &&
  (a.after.subjectRef !== currentSubjectOf(db, to)?.ref ||
    Date.parse(a.instruction?.at ?? a.at) < Date.parse(ownerWorkSince() ?? ""));

/** Whether ask `a` needs nothing more here: told and received, or spoken and its entry answered or deleted. */
function isSettled(db: AgentService["db"], a: LedgerEntry) {
  const to = toldToOf(a);
  if (to) {
    return isSuperseded(db, to, a) || Boolean(receiptOf(db, a.id));
  }
  const e = askEntryOf(db, a.id);
  return Boolean(e && (e.answered_at || e.deleted_at));
}

/** Where spoken ask `a` was said, when the hearing recorded it: its conversation, turn and trigger. */
const spokenOf = (a: LedgerEntry) => {
  const { conversation, trigger, turns } = a.after;
  const turn = Array.isArray(turns) ? turns[0] : undefined;
  const how = trigger === "press" ? ("press" as const) : ("wake" as const);
  return typeof conversation === "string" && typeof turn === "number"
    ? { conversation, trigger: how, turn }
    : { trigger: how };
};

/** What he sees on a spoken ask older than `SPOKEN_ASK_FRESH`: never run late, never twice. */
export const TOO_OLD =
  "This was from earlier: say it again if you still want it.";
/** How old a spoken ask may be, from when he said it, and still start a turn. */
export const SPOKEN_ASK_FRESH = HOUR;

/** What he sees on words heard with low confidence (a misheard wake, or another voice): no turn runs on them. */
export const NOT_SURE =
  "Life wasn't sure you were talking to it: say it again.";

/** What he sees when another speaker was talking right before a short button press. */
export const BYSTANDER_SPEECH =
  "Life heard someone else right before you pressed the button: say it again if you meant that for Life.";

/** What he sees when an untimed turn overlaps a short button press so pre- and post-press speech cannot be separated safely. */
export const AMBIGUOUS_TIMING =
  "Life couldn't separate what you said before the press from speech right after it: say it again if you meant that for Life.";

/** What he sees when transcript retrieval fails permanently for a short button press. */
export const TRANSCRIPT_UNAVAILABLE =
  "Life couldn't fetch the recording for your Pendant press: say it again if you still want it.";

/**
 * One opaque push ID per thread exchange so APNs replaces the "heard" receipt with the answer or failure
 * on iPhone and Watch (owner decision, 17 Dec 2026: "Replace with answer").
 */
export const threadPushIdOf = (entryId: number): string =>
  pushIdOf(`thread:${entryId}`);

const UNSENT_THREAD_PUSHES_CURSOR = "spoken-ask-unsent-pushes";
/** An outcome push still unsent this long after settling is no longer news: the thread still holds it. */
const UNSENT_THREAD_PUSH_FOR_MS: number = DAY;
const THREAD_PUSH_RETRY_BASE_MS: number = MIN;
const THREAD_PUSH_RETRY_CAP_MINUTES = 15;
const THREAD_PUSH_RETRY_CAP_MS: number = THREAD_PUSH_RETRY_CAP_MINUTES * MIN;
const BACKOFF_BASE = 2;

interface UnsentThreadPush {
  at: string;
  attempts: number;
  entryId: number;
  kind: "thread.answered" | "thread.failed";
  nextAt: string;
}

const isUnsentThreadPush = (value: unknown): value is UnsentThreadPush => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    "at" in value &&
    typeof value.at === "string" &&
    "attempts" in value &&
    typeof value.attempts === "number" &&
    "entryId" in value &&
    typeof value.entryId === "number" &&
    "kind" in value &&
    (value.kind === "thread.answered" || value.kind === "thread.failed") &&
    "nextAt" in value &&
    typeof value.nextAt === "string"
  );
};

const retryBackoffMs = (attempts: number): number =>
  Math.min(
    THREAD_PUSH_RETRY_BASE_MS * BACKOFF_BASE ** Math.max(0, attempts - 1),
    THREAD_PUSH_RETRY_CAP_MS
  );

const readUnsentThreadPushes = (db: AgentService["db"]): UnsentThreadPush[] => {
  const raw: unknown = readCursor(db, UNSENT_THREAD_PUSHES_CURSOR);
  if (typeof raw !== "string" || raw.length === 0) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isUnsentThreadPush) : [];
  } catch {
    return [];
  }
};

const saveUnsentThreadPushes = (
  db: AgentService["db"],
  items: readonly UnsentThreadPush[]
): void => {
  saveCursor(
    db,
    UNSENT_THREAD_PUSHES_CURSOR,
    items.length > 0 ? JSON.stringify(items) : ""
  );
};

const noteOutcomePushResult = (
  db: AgentService["db"],
  kind: "thread.answered" | "thread.failed",
  entryId: number,
  isSent: boolean,
  now: Date
): void => {
  const before: UnsentThreadPush[] = readUnsentThreadPushes(db);
  const without: UnsentThreadPush[] = before.filter(
    (item: UnsentThreadPush): boolean => item.entryId !== entryId
  );
  if (isSent) {
    if (without.length !== before.length) {
      saveUnsentThreadPushes(db, without);
    }
    return;
  }
  const nowMs: number = now.getTime();
  const next: UnsentThreadPush = {
    at: now.toISOString(),
    attempts: 1,
    entryId,
    kind,
    nextAt: new Date(nowMs + retryBackoffMs(1)).toISOString(),
  };
  saveUnsentThreadPushes(db, [...without, next]);
};

/** Puts `next` in place of entry `entryId`'s unsent push, or drops it: the list read again here, so a push noted meanwhile is kept. */
const replaceUnsentThreadPush = (
  db: AgentService["db"],
  entryId: number,
  next?: UnsentThreadPush
): void =>
  saveUnsentThreadPushes(
    db,
    readUnsentThreadPushes(db).flatMap((item) => {
      if (item.entryId !== entryId) {
        return [item];
      }
      return next ? [next] : [];
    })
  );

/** Sends one due push again: off the list once delivered, else its next try further out. */
const retryOneThreadPush = async (
  db: AgentService["db"],
  item: UnsentThreadPush
): Promise<void> => {
  const isDelivered: boolean = await notifyPhone({
    kind: item.kind,
    pushId: threadPushIdOf(item.entryId),
  });
  const attempts: number = item.attempts + 1;
  const nextAt: string = new Date(
    clock().getTime() + retryBackoffMs(attempts)
  ).toISOString();
  replaceUnsentThreadPush(
    db,
    item.entryId,
    isDelivered ? undefined : { ...item, attempts, nextAt }
  );
};

/** Retries failed spoken-ask outcome pushes (`thread.answered`, `thread.failed`), bounded by backoff and a day. */
const retryUnsentThreadPushes = async (
  db: AgentService["db"]
): Promise<void> => {
  // One at a time, in order.
  await Array.fromAsync(
    readUnsentThreadPushes(db),
    async (item): Promise<void> => {
      const nowMs: number = clock().getTime();
      const isFresh: boolean =
        nowMs - Date.parse(item.at) < UNSENT_THREAD_PUSH_FOR_MS;
      if (!(isFresh && threadEntryOf(db, item.entryId))) {
        replaceUnsentThreadPush(db, item.entryId);
      } else if (Date.parse(item.nextAt) <= nowMs) {
        await retryOneThreadPush(db, item);
      }
    }
  );
};

/** The stores whose retries are running: a slow phone push never starts a second run over the same list. */
const retryingThreadPushes = new WeakSet<AgentService["db"]>();

/** Starts the retries beside the tick, never waited for: an unreachable relay must not hold his new asks. */
const startThreadPushRetries = (db: AgentService["db"]): void => {
  if (retryingThreadPushes.has(db)) {
    return;
  }
  retryingThreadPushes.add(db);
  retryUnsentThreadPushes(db)
    .catch((error: unknown) =>
      log("agent-service.asks", { ...errorOf(error), ok: false, what: "push" })
    )
    .finally(() => retryingThreadPushes.delete(db));
};

/** Sends a thread notification push for `entryId`; failed outcome pushes (`answered`/`failed`) queue for bounded retry. */
export const sendThreadPush = async (
  db: AgentService["db"],
  kind: "thread.answered" | "thread.failed" | "thread.heard",
  entryId: number | undefined
): Promise<void> => {
  if (entryId === undefined) {
    return;
  }
  const isSent: boolean = await notifyPhone({
    kind,
    pushId: threadPushIdOf(entryId),
  });
  if (kind !== "thread.heard") {
    noteOutcomePushResult(db, kind, entryId, isSent, clock());
  }
};

const SPOKEN_REJECTIONS: readonly [string, string][] = [
  ["transcriptUnavailable", TRANSCRIPT_UNAVAILABLE],
  ["ambiguousTiming", AMBIGUOUS_TIMING],
  ["bystanderSpeech", BYSTANDER_SPEECH],
];

/** Why spoken ask `a` should end without starting a turn, or undefined when ready for the main session. */
const spokenRejectionOf = (a: LedgerEntry): string | undefined => {
  for (const [flag, message] of SPOKEN_REJECTIONS) {
    if (a.after[flag] === true) {
      return message;
    }
  }
  const said = Date.parse(a.instruction?.at ?? a.at);
  const since = ownerWorkSince();
  if (
    (since !== undefined && said < Date.parse(since)) ||
    !(clock().getTime() - said < SPOKEN_ASK_FRESH)
  ) {
    return TOO_OLD;
  }
  return a.after.confidence === "low" ? NOT_SURE : undefined;
};

/** Records grounded tool step progress on the spoken ask's thread entry while the turn runs. */
const recordSpokenStepProgress = (
  db: AgentService["db"],
  askKey: string,
  line: MainSessionLine
): void => {
  if (line.kind !== "step" || line.summary) {
    return;
  }
  const currentId = askEntryOf(db, askKey)?.id;
  if (currentId !== undefined) {
    recordThreadEntryProgress(db, currentId, {
      at: clock().toISOString(),
      verb: line.verb,
      what: line.what,
    });
  }
};

/** Clears transient step progress and replaces the receipt notification with the outcome once both end. */
const settleSpokenOutcome = (
  db: AgentService["db"],
  askKey: string,
  answered: Promise<MainSessionAnswer>,
  heard: Promise<void>
): void => {
  Promise.all([answered, heard])
    .then(([x]) => {
      const id = x.entry ?? askEntryOf(db, askKey)?.id;
      if (id !== undefined) {
        recordThreadEntryProgress(db, id, null);
      }
      return sendThreadPush(
        db,
        x.kind === "error" ? "thread.failed" : "thread.answered",
        id
      );
    })
    .catch((error: unknown) =>
      log("agent-service.asks", { ...errorOf(error), ok: false, what: "main" })
    );
};

/**
 * Spoken ask `a`, asked of the main session unless this process waits on it: one receipt push once the entry is
 * registered (`thread:<id>`), grounded step progress recorded as real tool steps arrive, then one outcome push with
 * the same pushId/collapse-id so APNs replaces the receipt with the answer or failure on iPhone and Watch. Zero owner
 * text leaves through APNs; the phone's notification service fetches the private preview locally.
 */
function askSpoken(agentService: AgentService, a: LedgerEntry) {
  const { db } = agentService;
  if (isAsking(agentService, a.id)) {
    return;
  }
  const before = askEntryOf(db, a.id);
  const isEmptyPress =
    a.after.noFreshSpeech === true &&
    a.after.ambiguousTiming !== true &&
    a.after.transcriptUnavailable !== true;
  const why = isEmptyPress ? undefined : spokenRejectionOf(a);
  if (isEmptyPress || why !== undefined) {
    const id =
      before?.id ?? openEntry(db, { key: a.id, words: a.instruction?.quote });
    if (why === undefined) {
      const at = a.instruction?.at ?? a.at;
      const when = localDate(at) === dayNow() ? time(at) : localTime(at);
      answerEntry(db, id, {
        refs: [],
        text: `I couldn’t find a new request just before your Pendant press at ${when}.`,
      });
    } else {
      endEntryWith(db, id, why, true);
    }
    sendThreadPush(
      db,
      isEmptyPress ? "thread.answered" : "thread.failed",
      id
    ).catch((error: unknown) =>
      log("agent-service.asks", { ...errorOf(error), ok: false, what: "main" })
    );
    return;
  }
  // Not waited for: a turn of minutes never holds the tick.
  // Record only grounded tool steps so notification/thread reads show real progress, never fake activity.
  const answered = askLife(
    agentService,
    {
      key: a.id,
      spoken: spokenOf(a),
      words: a.instruction?.quote ?? "",
    },
    (line) => recordSpokenStepProgress(db, a.id, line)
  );
  // Receipt push fires only once the thread entry is durably registered.
  const registeredId = askEntryOf(db, a.id)?.id;
  const heard =
    before || registeredId === undefined
      ? Promise.resolve()
      : sendThreadPush(db, "thread.heard", registeredId);
  // The outcome push reuses the same pushId/collapse-id after the receipt finishes so it replaces "Heard".
  settleSpokenOutcome(db, a.id, answered, heard);
}

/** Receives his new asks of the agent service, each once: a spoken one asked of the main session, a told one queued for its agent. */
export async function receiveSpokenAndForwardedOwnerAsks(
  agentService: AgentService
) {
  const { db } = agentService;
  startThreadPushRetries(db);
  const cursor = readSpokenAndForwardedOwnerAsksCursor(db);
  // Its page's lines only (`readLines`): a tick parses no more of the ledger than it reads.
  const rows = Array.from(
    readLines(LEDGER, cursor.line, cursor.line + ROWS_PER_TICK),
    parseLedgerEntry
  );
  const all = [
    ...cursor.waiting.flatMap((id) => readLedgerAskById(id) ?? []),
    ...rows.flatMap((a) => (a && isSpokenOrForwardedOwnerAsk(a) ? [a] : [])),
  ].filter((a) => !isSettled(db, a));
  for (const a of all) {
    if (!toldToOf(a)) {
      askSpoken(agentService, a);
    }
  }
  const told = all.flatMap((a) => {
    const to = toldToOf(a);
    return to ? [{ a, place: toldPlaceOf(db, to), to }] : [];
  });
  db.transaction(() => {
    for (const { a } of told) {
      recordToldWork(db, a);
    }
    queue(
      db,
      ASK_TOLD,
      told.flatMap(({ a, place, to }) =>
        place
          ? [
              {
                assignment: place,
                eventId: a.id,
                payload: payloadOf(a, to, place),
              },
            ]
          : []
      )
    );
  })();
  const since = ownerWorkSince();
  const orphans = told.filter(
    ({ place, a }) =>
      !place &&
      (since === undefined ||
        Date.parse(a.instruction?.at ?? a.at) >= Date.parse(since))
  );
  if (orphans.length > 0) {
    let newest = "";
    for (const { a } of orphans) {
      if (a.at > newest) {
        newest = a.at;
      }
    }
    const blocked = await roleStartBlockOf(
      agentService,
      "worker",
      () => newest
    );
    try {
      db.transaction(() => {
        const place =
          since === undefined
            ? roleAssignmentOf(agentService, "worker", undefined, blocked)
            : undefined;
        queue(
          db,
          ASK_TOLD,
          orphans.flatMap(({ a, to }) => {
            if (receiptOf(db, a.id)) {
              return [];
            }
            const target =
              place ??
              roleAssignmentOf(agentService, "worker", undefined, blocked, {
                separate: true,
              });
            return "assignment" in target
              ? [
                  {
                    assignment: target.assignment,
                    eventId: a.id,
                    payload: payloadOf(a, to),
                  },
                ]
              : [];
          })
        );
      })();
    } catch (error) {
      // Registering the worker failed: its asks wait for the next tick.
      log("agent-service.asks", { ...errorOf(error), ok: false });
    }
  }
  // The cursor as it stands now (an assignment that closed meanwhile gave asks back into it), in one transaction.
  const waiting = db.transaction(() => {
    const ids = [
      ...new Set([
        ...readSpokenAndForwardedOwnerAsksCursor(db).waiting,
        ...all.map((a) => a.id),
      ]),
    ].filter((id) => {
      const a = readLedgerAskById(id);
      return a ? !isSettled(db, a) : false;
    });
    saveSpokenAndForwardedOwnerAsksCursor(db, {
      line: cursor.line + rows.length,
      waiting: ids,
    });
    return ids;
  })();
  if (all.length > 0) {
    log("agent-service.asks", {
      received: all.length - waiting.length,
      waiting,
    });
  }
}

/**
 * His thread entry told ask `a` came from: `after.entry`, else, for an ask told before it was kept (28 Nov 2026), the
 * work `forwardOwnerAskToAgent` handed at the ask's own instant. ponytail: drop the second once no such ask stays open (from 2027).
 */
const entryOfAsk = (db: AgentService["db"], a: LedgerEntry) =>
  typeof a.after.entry === "number"
    ? a.after.entry
    : db
        .query<{ entryId: number }, [string, string]>(
          "select entry_id as entryId from handed_work where assignment_id = ? and handed_at = ?"
        )
        .get(String(a.after.to), a.at)?.entryId;

/**
 * His words through Ask Life that the main session told an agent (`forward_owner_ask_to_agent`), as that agent reads them through its
 * agent tool server (`read_forwarded_owner_ask`): only one received on assignment `s` (its `ask.told` event there). Verbatim, as data,
 * with his thread entry they came from (`entry`, for `read_assignment_origin_conversation`) and his screen then (`screen`), when kept.
 */
export function readForwardedOwnerAsk(
  { db }: AgentService,
  s: Pick<AssignmentRow, "id">,
  ask: string
) {
  // The ledger destination may have closed. The agent receiving displaced work
  // must still be working on the subject on which it received this event.
  const receipt = receiptOf(db, ask);
  if (
    receipt?.assignment_id !== s.id ||
    receipt.rowid <= (currentSubjectOf(db, s.id)?.event ?? 0)
  ) {
    throw notDone(`no told ask ${ask} was received here.`);
  }
  const a = readLedgerAskById(ask);
  if (
    !(a?.instruction && isSpokenOrForwardedOwnerAsk(a) && toldToOf(a)) ||
    isSuperseded(db, String(a.after.to), a)
  ) {
    throw notDone(`no told ask ${ask} was received here.`);
  }
  const entry = entryOfAsk(db, a);
  return {
    at: a.instruction.at,
    entry,
    // What was open on his screen as he asked: "it" or "this" in his words may be one of its refs.
    ...screenOf(
      entry === undefined
        ? undefined
        : db
            .query<{ screen: string | null }, [number]>(
              "select screen from thread_entry where id = ?"
            )
            .get(entry)?.screen
    ),
    words: a.instruction.quote,
  };
}
