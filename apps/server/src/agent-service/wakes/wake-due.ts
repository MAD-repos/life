import { lastEndOnSession } from "../../agent-service-reads/agent-reads";
import type {
  AgentRow,
  AssignmentRow,
  EventRow,
  SelectedEvent,
} from "../../agent-service-reads/agent-service-read";
import {
  agentOf,
  assignmentOf,
  isOwnAssignmentOf,
  lastSweptEnd,
  modelOf,
  openAssignments,
  openTurn,
  SPENDING_STOP,
} from "../../agent-service-reads/agent-service-read";
import { isReadsSession } from "../../agent-service-reads/agent-service-turn-reads";
import {
  assignmentForTurn,
  canResumeWork,
  isRequestedRuntime,
} from "../../agent-service-reads/requested-work";
import { clock, HOUR } from "../../core/clock";
import { log } from "../../core/log";
import { isOwnLife } from "../../core/platform";
import { initiativeSince, requestedWorkSince } from "../../core/settings";
import { monthBudgetOf } from "../../host/outputs/spending";
import { readIsDirect } from "../../memory/matters/matter-direct";
import {
  readMatterById,
  readMergedInto,
} from "../../memory/matters/matter-index-reads";
import { isMatterAuthorizedForUnattendedWork } from "../../memory/matters/matter-subject";
import { readPeople } from "../../memory/people/read-people";
import { isReplyMatterKeyOf } from "../../memory/replies/reply-matter";
import { isWokenOnlyByHisWords } from "../../records/registered-agent";
import { runAgentTurn } from "../agent-turns/run-agent-turn";
import { recordSpendTurn } from "../agent-turns/settle-agent-turn";
import { readAgentTurnContext } from "../assignments/agent-packet";
import { resumedRecordOf } from "../assignments/packet-records";
import { sessionAgentFor } from "../assignments/session-agent";
import {
  hasPendingContinue,
  openSessions,
  takeBackIfLeft,
} from "../moves/continue-on-mac";
import { movedLinesOf } from "../moves/moved-lines";
import { spendingGateOf } from "../owner-requests/spending-stop";
import { PrePromptCancelled } from "../runtimes/contract";
import {
  applyRuntimeFallbackIfNeeded,
  blockOf,
  runtimeFor,
} from "../runtimes/runtime-fallback";
import { activeTurnCredentialOf } from "../runtimes/session-tool-credentials";
import type { AgentService } from "../store/agent-service-writes";
import { unreadLinesOf } from "./agent-service-polls";
import { isUnaskedReplyOf } from "./arrival-route";
import type { WakeCause } from "./wake-rule";
import {
  assignmentWakeOf,
  eventsDataOf,
  readIsHeld,
  STARTS_PER_TICK,
} from "./wake-rule";

// The due wakes (the agent service spec, section 6): which turns the wake rule (`assignmentWakeOf`) says are due now, and what
// each one starts: a fresh session's packet, or the message that wakes a resumed one.

/** A deadline wake of an agent's own assignment: since when to sweep (`since`: when its last turn ended); none for another cause or a first turn. A matter's wake carries its record instead (`resumedRecordOf`). */
const sinceLineOf = (since?: string): string[] => {
  if (since === undefined) {
    return [];
  }
  const start = initiativeSince();
  if (start !== undefined && Date.parse(since) < Date.parse(start)) {
    return [
      `Sweep what happened on your subject since initiative began at ${start} (read_memory_changes with that since, read_matters, read_chat_history).`,
    ];
  }
  return [
    `Your last turn ended at ${since}: sweep what happened since then on your subject (\`read_memory_changes\` with \`since\`, \`read_matters\`, \`read_chat_history\`).`,
  ];
};

/** The message that wakes a session: why, what it is woken on (its matter's record, or `sinceLineOf` and handoff notes on a switched own wake), the channels it waits on that cannot be read (`unreadLinesOf`), and each queued event's facts (who, where, when, the id to read). */
const wakeMessageOf = (
  cause: WakeCause,
  events: readonly Pick<EventRow, "name" | "payload">[],
  on: string[],
  unread: string[]
) =>
  [
    `Woken by the agent service: ${cause}.`,
    ...on,
    ...unread,
    ...eventsDataOf(events),
  ].join("\n");

/**
 * When assignment `s` of agent `a` is next due (`assignmentWakeOf`), or null unless `a` is active and holds `s`, `s` is
 * open and `a` runs no agent service turn (its session takes one at a time). The tick's choice (`wakeDue`) and the turn's write
 * (`wake`) both read it.
 */
function dueOf(
  db: AgentService["db"],
  agent: string,
  assignment: string,
  isHeld = readIsHeld(),
  isDirect = readIsDirect()
) {
  const a = agentOf(db, agent);
  const s = assignmentOf(db, assignment);
  if (
    !(
      a?.status === "active" &&
      s?.closed_at === null &&
      s.agent_id === a.id &&
      isRequestedRuntime(a)
    ) ||
    isWokenOnlyByHisWords(a.role) ||
    openTurn(db, a.id)
  ) {
    return null;
  }
  const d = assignmentWakeOf(db, s, isHeld, isDirect);
  return d && { ...d, a };
}

/**
 * Whether a due wake's inferred matter refuses unattended work (read here, at dispatch):
 * - A reply matter's worker runs only on his standing ask: a wake queued before he turned Draft my replies off is not
 *   delivered (`isUnaskedReplyOf`). Asked reply matters from unknown senders are admitted here and constrained to
 *   read-only power at dispatch by B2's `powerOf(assignment, matter)`.
 * - Other inferred matters still check the trust boundary (`isMatterAuthorizedForUnattendedWork`) unless opened by the
 *   owner, woken by an explicit owner ask/answer, or matched by an explicitly authorized wait filter.
 */
async function isRefusedOnItsMatter(
  found: NonNullable<ReturnType<typeof dueOf>>
): Promise<boolean> {
  if (!found.s.matter_id || found.s.opened_by === "owner" || found.rank === 0) {
    return false;
  }
  const matter = readMatterById(readMergedInto()(found.s.matter_id));
  if (!matter) {
    return false;
  }
  const isExplicitWaitMatch =
    found.cause === "event" &&
    found.selectedEvents.some(
      (e) =>
        e.name === "message.received" ||
        e.name === "call.ended" ||
        e.name.startsWith("channel.")
    );
  let why: string | undefined;
  if (isUnaskedReplyOf(matter)) {
    why = "reply_not_asked";
  } else if (
    !(
      isReplyMatterKeyOf(matter.matterKey) ||
      isExplicitWaitMatch ||
      isMatterAuthorizedForUnattendedWork(matter, await readPeople())
    )
  ) {
    why = "stranger_inferred_matter";
  }
  if (why) {
    log("agent-service.trust_boundary", {
      assignment: found.s.id,
      cause: found.cause,
      matter: matter.id,
      why,
    });
  }
  return why !== undefined;
}

/**
 * What his own run of `a`'s session on his Mac spent, once it let go (`readSpentSince`):
 * a spend-only turn of what its file holds after the session's last row, an agent service turn's or an earlier spend's, so nothing
 * counts twice. ponytail: an opening and its end both while the helper was down are never seen, so never counted.
 */
function recordSpentOnMac(agentService: AgentService, a: AgentRow) {
  const read = runtimeFor(agentService, a.runtime)?.readSpentSince;
  if (!(a.session && read)) {
    return;
  }
  const since = lastEndOnSession(agentService.db, a.id, a.session) ?? "";
  recordSpendTurn(agentService.db, a, read(a.session, since));
}

/**
 * Starts a turn of `a` on its assignment `s`, or leaves a session running a turn of his alone (false: the wake comes
 * after it). Claim, frozen event selection/revalidation, dispatch, fresh-session recording, and settlement all go
 * through `runAgentTurn`.
 */
async function wake(agentService: AgentService, a: AgentRow, s: AssignmentRow) {
  const { db } = agentService;
  if (hasPendingContinue(db, a.id)) {
    return false;
  }
  const runtime = runtimeFor(agentService, a.runtime);
  // null: the runtime can't say; the send then tells.
  const state =
    a.session && runtime
      ? await runtime.state(a.session).catch(() => null)
      : "gone";
  if (state === "running") {
    // A due wake on a session open outside the agent service (his app, a terminal) waits until it lets go: said once per opening.
    const key = `${a.id} ${a.session}`;
    if (!openSessions.has(key)) {
      openSessions.add(key);
      log("agent-service.session_open", { agent: a.id, runtime: a.runtime });
    }
    await takeBackIfLeft(a);
    return false;
  }
  if (openSessions.delete(`${a.id} ${a.session}`)) {
    recordSpentOnMac(agentService, a);
  }
  // Read again right before claiming: since the tick listed it, the agent may have finished, set a later wait or been
  // woken (a runtime's start can take 30 s); its session takes one turn at a time.
  const found = dueOf(db, a.id, s.id);
  if (!found || found.at > clock().getTime()) {
    return false;
  }
  if (await isRefusedOnItsMatter(found)) {
    return false;
  }
  // Read here, not at the tick (a cap or month's amount changed while a runtime was asked counts); his answer landing
  // meanwhile wins the claim (`canClaim`, pinned by stop-loses-to-answer).
  const gate = await Promise.resolve(
    spendingGateOf(db, found.s, {
      cause: found.cause,
      isHisAnswer: found.rank === 0,
    })
  );
  if (gate === "waits") {
    return false;
  }
  const stop = gate === "exempt" ? undefined : gate;
  const cause = stop ? SPENDING_STOP : found.cause;
  const due = { ...found, cause };
  const result = await runAgentTurn(agentService, {
    agent: due.a,
    assignmentId: s.id,
    cause: due.cause,
    context: {
      // His answer landing while the stop was read outranks this wake: the next tick wakes on it.
      canClaim: () => {
        const again = dueOf(db, a.id, s.id);
        return Boolean(
          again &&
            again.at <= clock().getTime() &&
            again.rank === found.rank &&
            again.cause === found.cause &&
            found.selectedEvents.every((event) =>
              again.selectedEvents.some((next) => next.rowid === event.rowid)
            ) &&
            again.s.matter_id === found.s.matter_id
        );
      },
      mode: "wake",
      selectedEvents: due.selectedEvents,
    },
    dispatch: async ({ events, signal, turn }) =>
      await dispatchWake(
        agentService,
        {
          a: due.a,
          cause: due.cause,
          events,
          move: due.move,
          s: due.s,
          said: due.cause === SPENDING_STOP ? stop?.line : undefined,
          signal,
          turn,
        },
        state
      ),
    move: due.move,
  });
  return result.kind === "started" || result.kind === "settled";
}

/**
 * The session turn `turn` resumes, or null when it starts a fresh one: a `reads` turn always does, and a full one never
 * resumes a session a `reads` turn started, even once its work is full (`isReadsSession`).
 */
const resumedSessionOf = (
  db: AgentService["db"],
  { session, s }: { s: AssignmentRow; session: string | null },
  turn: number,
  state: "running" | "idle" | "gone" | null
): string | null => {
  const power = activeTurnCredentialOf(db, turn)?.power ?? "reads";
  return session &&
    state !== "gone" &&
    power === "full" &&
    canResumeWork(db, s, session, turn) &&
    !isReadsSession(db, s.agent_id, session)
    ? session
    : null;
};

/** Dispatches a wake turn in its runtime using the frozen, revalidated `events`. */
async function dispatchWake(
  agentService: AgentService,
  {
    a,
    cause,
    events,
    move,
    s: held,
    said,
    signal,
    turn,
  }: {
    a: AgentRow;
    cause: WakeCause;
    events: SelectedEvent[];
    move: string | null;
    s: AssignmentRow;
    /** A line the agent service says on this wake (the spending stop's). */
    said?: string;
    signal: AbortSignal;
    turn: number;
  },
  state: "running" | "idle" | "gone" | null
) {
  if (signal.aborted) {
    throw new PrePromptCancelled("cancelled");
  }
  const { db } = agentService;
  const runtime = runtimeFor(agentService, a.runtime);
  if (!runtime) {
    throw new Error(`no runtime ${a.runtime}`);
  }
  const s = assignmentForTurn(db, held);
  const isOwn = isOwnAssignmentOf(db, s);
  const since =
    requestedWorkSince() === undefined && isOwn && cause === "deadline"
      ? lastSweptEnd(db, s.id, turn)
      : undefined;
  const session = resumedSessionOf(db, { s, session: a.session }, turn, state);
  const isFresh = session === null;
  const moved = [
    ...(requestedWorkSince() === undefined
      ? await movedLinesOf(agentService, move, s, a)
      : []),
    ...(said ? [said] : []),
  ];
  const record = isFresh
    ? null
    : await resumedRecordOf(agentService, {
        a,
        isOwn,
        move,
        s,
        session,
        turn,
      });
  if (signal.aborted) {
    throw new PrePromptCancelled("cancelled");
  }
  // TODO(B2): call powerOf(s, matter) from agent-service/assignments/ once B2 lands so unknown-sender reply matters
  // run read-only (`power: "reads"`) and never reuse a full-power session.
  const agent = sessionAgentFor(db, a, {
    assignmentId: s.id,
    cause,
    session,
    subjectKey: s.matter_id ?? undefined,
    turnId: turn,
  });
  if (isFresh) {
    const packet = [
      await readAgentTurnContext(agentService, s, isOwnLife(), turn, events),
      ...moved,
      ...sinceLineOf(since),
      ...unreadLinesOf(db, s),
    ].join("\n\n");
    if (signal.aborted) {
      throw new PrePromptCancelled("cancelled");
    }
    const started = await runtime.start(agent, packet);
    return {
      isFresh: true,
      run: started,
      session: { link: started.link, ref: started.ref },
    };
  }
  const msg = wakeMessageOf(
    cause,
    events,
    [...sinceLineOf(since), ...(record ? [record] : []), ...moved],
    unreadLinesOf(db, s)
  );
  return { run: await runtime.send(agent, session, msg) };
}

/** How much later a wake that is not his answer comes once the month's amount is passed. */
const SLOW_BY = HOUR;

/**
 * Starts the turns due now: his answers and new assignments' first turns first, then the oldest deadline, until 3 have
 * started this tick (an agent whose session runs a turn, of the agent service's or his, or whose runtime is blocked, takes no
 * place; one with no session yet takes pi first, `applyRuntimeFallbackIfNeeded`). Each is read again as its turn is written.
 */
export async function wakeDue(agentService: AgentService) {
  const t = clock().getTime();
  const month = monthBudgetOf();
  // Past the month's amount, background work slows: his answers still wake at once (recording and answering never stop).
  const slowBy = month?.isPassed ? SLOW_BY : 0;
  const isHeld = readIsHeld();
  const isDirect = readIsDirect();
  const due = openAssignments(agentService.db)
    .flatMap((s) => {
      const d = dueOf(agentService.db, s.agent_id, s.id, isHeld, isDirect);
      return d && d.at + (d.rank > 0 ? slowBy : 0) <= t ? [d] : [];
    })
    .toSorted((x, y) => x.rank - y.rank || x.at - y.at);
  // Each runtime asked once a tick, and only when a turn of it is due: a blocked one starts nothing, so no try is spent.
  const blocks = new Map<string, Promise<string | undefined>>();
  const blockOnce = (runtime: string) => {
    const b = blocks.get(runtime) ?? blockOf(agentService, runtime);
    blocks.set(runtime, b);
    return b;
  };
  let started = 0;
  for (const d of due) {
    if (started === STARTS_PER_TICK) {
      break;
    }
    // biome-ignore lint/performance/noAwaitInLoops: whether one started decides whether the next may
    const a = await applyRuntimeFallbackIfNeeded(agentService, d.a, blockOnce);
    // A runtime paused on its failing provider waits too (`Runtime.paused`): only here, never for his own asks.
    if (
      !(
        (await blockOnce(a.runtime)) ||
        runtimeFor(agentService, a.runtime)?.paused?.(modelOf(a).model)
      )
    ) {
      started += (await wake(agentService, a, d.s)) ? 1 : 0;
    }
  }
}
