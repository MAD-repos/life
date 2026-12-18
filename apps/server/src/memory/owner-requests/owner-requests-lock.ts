import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { oneAtATime, releasePath, takeOwned } from "../../core/lock";
import { LIFE_STATE_DIR } from "../../core/paths";
import { notDone } from "../../core/refused";
import { draftVersionOf } from "./owner-request-version";
import type { SubmittedRequestForOwner } from "./submitted-request-events";
import { readAll } from "./submitted-request-state";

// The one short turn of every writer that checks a card and then writes on it (`requests-for-owner.jsonl`), across
// processes: the connector, the CLI and the sign-in routes all take it. It holds a read, its check and the append,
// never a bridge's send. Order: this lock outside, the agent service's database transaction inside; nothing holding
// that database waits on it.

/** The lock file every process's owner-request writer takes (`inOwnerRequestsTurn`). */
export const OWNER_REQUESTS_LOCK = join(LIFE_STATE_DIR, "owner-requests.lock");
/** How long a writer waits for the turn before it is refused: the turn holds only reads and one append. */
export const OWNER_REQUESTS_LOCK_WAIT_MS = 10_000;
/** What a writer that never got its turn says: nothing was written. */
export const OWNER_REQUESTS_BUSY =
  "another change to these cards is being recorded; try again.";
/** How often a waiting writer tries the lock file again. */
const RETRY_MS = 20;

/** Within this process, one turn after another (a failure included); across processes, the lock file. */
const inProcessTurn = oneAtATime();
/** Set inside a turn: a writer called from within it (the same async chain) runs in it, never waits on itself. */
const insideTurn = new AsyncLocalStorage<true>();

/** Whether this async chain is inside the owner-requests turn now. */
export const isInOwnerRequestsTurn = () => insideTurn.getStore() === true;

/** Takes the lock file within `deadline` (`performance.now()`), or null once it passed. */
async function takeBefore(deadline: number) {
  mkdirSync(dirname(OWNER_REQUESTS_LOCK), { recursive: true });
  for (;;) {
    const owner = takeOwned(OWNER_REQUESTS_LOCK, "owner-requests");
    if (owner) {
      return owner;
    }
    if (performance.now() >= deadline) {
      return null;
    }
    // biome-ignore lint/performance/noAwaitInLoops: one try each `RETRY_MS`, until the deadline
    await Bun.sleep(RETRY_MS);
  }
}

/**
 * Runs `run` holding the owner-requests turn: this process's chain and the lock file across processes, both released
 * when it ends or throws. A writer already inside the turn runs at once. Refused `Not done` (nothing written) when the
 * turn is not taken within `waitMs`.
 */
export function inOwnerRequestsTurn<T>(
  run: () => T | Promise<T>,
  waitMs = OWNER_REQUESTS_LOCK_WAIT_MS
): Promise<T> {
  if (isInOwnerRequestsTurn()) {
    return Promise.try(run);
  }
  const deadline = performance.now() + waitMs;
  return inProcessTurn(async () => {
    const owner = await takeBefore(deadline);
    if (!owner) {
      throw notDone(OWNER_REQUESTS_BUSY);
    }
    try {
      return await insideTurn.run(true, () => Promise.try(run));
    } finally {
      releasePath(OWNER_REQUESTS_LOCK, owner);
    }
  });
}

/** What a writer read of the cards it may withdraw or replace, before its awaits (`cardsSeenNow`): checked again in its turn. */
export type CardsSeen = ReadonlyMap<
  string,
  Omit<SubmittedRequestForOwner, "state">
>;

/** The cards as stored now, kept as read: a writer hands it to `refuseChangedSince` in its turn. */
export const cardsSeenNow = (): CardsSeen => new Map(readAll());

/** What makes a card another card than the one read: its draft's words, an answer, a withdrawal, a send begun or ended. A gate's delivery or a rating is no change. */
const cardStampOf = (d: Omit<SubmittedRequestForOwner, "state"> | undefined) =>
  JSON.stringify(
    d
      ? [
          d.draft ? draftVersionOf(d.draft) : null,
          d.answer?.at ?? null,
          d.withdrawn?.at ?? null,
          d.sendStarted?.at ?? null,
          d.send?.at ?? null,
        ]
      : null
  );

/** Refused (`Not done`, nothing written) when any of `ids` changed since `seen` was read: its writer reads them again. Call in `inOwnerRequestsTurn`. */
export function refuseChangedSince(seen: CardsSeen, ids: readonly string[]) {
  const now = readAll();
  const moved = ids.filter(
    (id) => cardStampOf(seen.get(id)) !== cardStampOf(now.get(id))
  );
  if (moved.length > 0) {
    throw notDone(
      `${moved.join(", ")} changed since you read ${moved.length > 1 ? "them" : "it"}; read again and ask again.`
    );
  }
}
