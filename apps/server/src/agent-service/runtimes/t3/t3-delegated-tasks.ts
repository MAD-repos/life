import type { Usage } from "../contract";
import type { T3Client } from "./t3-client";
import { runFollowerOf } from "./t3-run-events";
import type { T3StreamItem } from "./t3-wire";
import { T3Run, T3Subagent, t3RowsOf } from "./t3-wire";

// What a turn's delegated tasks cost (`delegate_task`, T3's own): the runtime follows the child thread of each task its
// run made, and theirs, until the turn ends. A child's usage is priced by its own task row (`usdOf`, the runtime's) and
// its tool calls count, both in the turn's spending stop; the turn records
// the sum as its `delegatedUsd`. No ledger: T3 runs the child, Life only listens.

/** The tasks a stream item says thread `threadId` delegated: each with its child thread. Pure. */
const tasksIn = (threadId: string, item: T3StreamItem | { kind: "ended" }) => {
  const rows =
    item.kind === "snapshot"
      ? t3RowsOf(T3Subagent, item.projection.subagents ?? [])
      : [];
  if (item.kind === "event" && item.event.type === "subagent.updated") {
    rows.push(item.event.payload);
  }
  return rows.filter(
    (t): t is T3Subagent & { childThreadId: string } =>
      t.childThreadId !== null && (t.threadId ?? threadId) === threadId
  );
};

/** The runs a stream item names. Pure. */
const runIdsIn = (item: T3StreamItem | { kind: "ended" }) => {
  if (item.kind === "snapshot") {
    return t3RowsOf(T3Run, item.projection.runs).map((r) => r.id);
  }
  return item.kind === "event" && item.event.type === "run.updated"
    ? [item.event.payload.id]
    : [];
};

/**
 * One turn's delegated tasks: `follow(thread, isRun)` gives the listener for a thread's stream (the turn's own, then
 * each child's), `usd()` what they cost so far, `close()` stops listening, `unlink()` ends their acts' count under the turn. `heard` runs at each new cost, `toolStarted`
 * at each child tool call.
 */
export function delegatedTasksOf(o: {
  client: Pick<T3Client, "follow">;
  heard: () => void;
  /** Thread `child` is followed as one of the turn's tasks (`isLinked`), or no longer. */
  linked: (child: string, isLinked: boolean) => void;
  toolStarted: () => void;
  usdOf: (task: T3Subagent, usage: Usage) => number;
}) {
  const tasks = new Map<
    string,
    { runs: Map<string, number>; unfollow: () => void }
  >();
  let isClosed = false;
  const follow =
    (parent: string, isRun: (runId: string | null) => boolean) =>
    (item: T3StreamItem | { kind: "ended" }) => {
      for (const task of tasksIn(parent, item)) {
        const child = task.childThreadId;
        if (isClosed || tasks.has(child) || !isRun(task.runId)) {
          continue;
        }
        // Every run of the child counts (one per wake, a grandchild's result too): one follower each, summed.
        const runs = new Map<string, number>();
        const followers: ReturnType<typeof runFollowerOf>[] = [];
        const entry = { runs, unfollow: (): void => undefined };
        tasks.set(child, entry);
        o.linked(child, true);
        const followRun = (runId: string) => {
          runs.set(runId, 0);
          followers.push(
            runFollowerOf((r) => r.id === runId, {
              begun: () => undefined,
              ended: () => undefined,
              toolStarted: o.toolStarted,
              update: () => undefined,
              used: (usage) => {
                runs.set(runId, o.usdOf(task, usage));
                o.heard();
              },
            })
          );
        };
        const deeper = follow(child, (id) => id !== null && runs.has(id));
        entry.unfollow = o.client.follow(child, (i) => {
          for (const id of runIdsIn(i)) {
            if (!runs.has(id)) {
              followRun(id);
            }
          }
          for (const f of followers) {
            f.hear(i);
          }
          deeper(i);
        });
      }
    };
  return {
    close() {
      isClosed = true;
      for (const t of tasks.values()) {
        t.unfollow();
      }
    },
    follow,
    /** Its tasks' acts no longer count under the turn: once Life's Stop of them settled. */
    unlink() {
      for (const child of tasks.keys()) {
        o.linked(child, false);
      }
    },
    usd() {
      let usd = 0;
      for (const t of tasks.values()) {
        for (const runUsd of t.runs.values()) {
          usd += runUsd;
        }
      }
      return usd;
    },
  };
}
