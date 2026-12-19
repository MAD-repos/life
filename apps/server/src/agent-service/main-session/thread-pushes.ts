import {
  isEntryOpen,
  threadEntryOf,
} from "../../agent-service-reads/thread-reads";
import { clock } from "../../core/clock";
import { log } from "../../core/log";
import { errorOf } from "../../core/log-line";
import { pushIdOf } from "../../core/push-id";
import { notifyPhone } from "../../sources/voice-server/voice-server-push";
import type { AgentService } from "../store/agent-service-writes";
import type { UnsentThreadPush } from "../store/thread-push-queue";
import {
  noteOutcomePushResult,
  readUnsentThreadPushes,
  replaceUnsentThreadPush,
  retryBackoffMs,
  UNSENT_THREAD_PUSH_FOR_MS,
} from "../store/thread-push-queue";

// The thread's notifications: an opaque id and a kind, never his words (SECURITY.md, "What leaves the Mac"). His phone reads the
// entry itself.

/**
 * One opaque push ID per thread exchange so APNs replaces the "heard" receipt with the answer or failure
 * on iPhone and Watch (owner decision, 17 Dec 2026: "Replace with answer").
 */
export const threadPushIdOf = (entryId: number): string =>
  pushIdOf(`thread:${entryId}`);

type ThreadPush = "thread.answered" | "thread.failed" | "thread.heard";

// Apple accepting the push says nothing about whether the phone displayed it.
async function pushThread(stage: ThreadPush, entryId: number) {
  const accepted = await notifyPhone({
    kind: stage,
    pushId: threadPushIdOf(entryId),
  });
  if (accepted) {
    log("thread.accepted", { entryId, stage });
  }
  return accepted;
}

/** Sends one due push again: off the list once delivered, else its next try further out. */
const retryOneThreadPush = async (
  db: AgentService["db"],
  item: UnsentThreadPush
): Promise<void> => {
  const isDelivered = await pushThread(item.kind, item.entryId);
  const attempts: number = item.attempts + 1;
  const nextAt: string = new Date(
    clock().getTime() + retryBackoffMs(attempts)
  ).toISOString();
  replaceUnsentThreadPush(
    db,
    item,
    isDelivered ? undefined : { ...item, attempts, nextAt }
  );
};

/** Sends the outcome pushes owed (`thread.answered`, `thread.failed`), bounded by backoff and a day. */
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
        replaceUnsentThreadPush(db, item);
      } else if (Date.parse(item.nextAt) <= nowMs) {
        await retryOneThreadPush(db, item);
      }
    }
  );
};

/** The stores whose retries are running: a slow phone push never starts a second run over the same list. */
const retryingThreadPushes = new WeakSet<AgentService["db"]>();

/** Starts the retries beside the tick, never waited for: an unreachable relay must not hold his new asks. */
export const startThreadPushRetries = (db: AgentService["db"]): void => {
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
  kind: ThreadPush,
  entryId: number | undefined
): Promise<void> => {
  if (entryId === undefined) {
    return;
  }
  const isSent = await pushThread(kind, entryId);
  if (kind === "thread.heard") {
    // At most one more attempt, in order before the outcome. Never queue a stale receipt.
    if (!isSent && isEntryOpen(db, entryId)) {
      await pushThread(kind, entryId);
    }
  } else {
    noteOutcomePushResult(db, kind, entryId, isSent, clock());
  }
};
