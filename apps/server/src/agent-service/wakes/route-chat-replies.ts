import { seenEventIdsOf } from "../../agent-service-reads/agent-reads";
import type { SelectedEvent } from "../../agent-service-reads/agent-service-read";
import { clock } from "../../core/clock";
import { log } from "../../core/log";
import { errorOf } from "../../core/log-line";
import { MessagePayload } from "../../events/events";
import { monthBudgetOf } from "../../host/outputs/spending";
import type { People } from "../../memory/people/read-people";
import { readPeople } from "../../memory/people/read-people";
import { kindOf } from "../../memory/units/sources";
import type { SourceEvent } from "../../records/source";
import { defaultWorkerOf, ownAssignmentOf } from "../assignments/role-agents";
import {
  CHAT_UNANSWERED,
  canProposeReply,
  canReassess,
  canReceiveAgentReplies,
  canStartAgentReply,
  isFreshReplyOf,
  replyTriggerOf,
  returnedRequest,
} from "../owner-requests/chat-replies";
import { reassessChat } from "../owner-requests/gate";
import type { AgentService } from "../store/agent-service-writes";
import { consumeObsoleteReply } from "../store/agent-service-writes";

type Store = AgentService["db"];
interface ReplyWake {
  assignment: string;
  eventId: string;
  payload: MessagePayload & { trigger: string };
}

const replyAssignment = (db: Store): string | undefined => {
  if (!canStartAgentReply() || monthBudgetOf()?.isPassed === true) {
    return undefined;
  }
  const worker = defaultWorkerOf(db);
  return worker && canReceiveAgentReplies(db, worker.id)
    ? ownAssignmentOf(db, worker.id)
    : undefined;
};

const latestByChat = (
  candidates: readonly MessagePayload[]
): MessagePayload[] => {
  const latest = new Map<string, MessagePayload>();
  for (const m of candidates) {
    const key = JSON.stringify([m.source, m.chat]);
    const prior = latest.get(key);
    if (!prior || Date.parse(prior.at) <= Date.parse(m.at)) {
      latest.set(key, m);
    }
  }
  return [...latest.values()];
};

// Optional work cannot stall explicit waits or rewind the cursor on a failed read.
const isEligible = async (canRun: () => Promise<boolean>): Promise<boolean> => {
  try {
    return await canRun();
  } catch (error) {
    log("run.error", { ...errorOf(error), step: "agent-service.chat-reply" });
    return false;
  }
};

const isStillEligible = async (
  db: Store,
  e: SelectedEvent,
  assignment: string | undefined
): Promise<boolean> => {
  if (e.name !== CHAT_UNANSWERED) {
    const card = returnedRequest(e);
    return (
      !card?.proactiveReply ||
      (assignment === e.assignmentId &&
        (await isEligible(() => canReassess(db, card))))
    );
  }
  const m = MessagePayload.parse(JSON.parse(e.payload));
  return (
    assignment === e.assignmentId &&
    seenEventIdsOf(db, [m.id]).size === 0 &&
    (await isEligible(async () => canProposeReply(db, m, await readPeople())))
  );
};

const wakeOf = (assignment: string, m: MessagePayload): ReplyWake => {
  const { at, chat, id, person, source } = m;
  const trigger = replyTriggerOf(m);
  return {
    assignment,
    eventId: `reply:${trigger}`,
    payload: { at, chat, id, person, source, trigger },
  };
};

/** Select by arrival facts only. An agent decides relevance in the thread, including groups. */
export const isReplyArrival = (e: SourceEvent): boolean =>
  !(e.deleted || e.fromMe || e.isReaction || e.phoneCall || e.marked) &&
  kindOf(e.source) === "chat" &&
  isFreshReplyOf(e.at, clock());

/** One settled exchange per chat. Never open an assignment to handle an arrival. */
export const readReplyWakes = async (
  db: Store,
  candidates: readonly MessagePayload[],
  people: People
): Promise<ReplyWake[]> => {
  const assignment = candidates.length > 0 ? replyAssignment(db) : undefined;
  if (assignment === undefined) {
    return [];
  }
  const latest = latestByChat(candidates);
  const eligible = await Array.fromAsync(latest, (m) =>
    isEligible(() => {
      reassessChat(db, m.source, m.chat, replyTriggerOf(m));
      return canProposeReply(db, m, people);
    })
  );
  const wakes = latest.flatMap((m, i) =>
    eligible[i] ? [wakeOf(assignment, m)] : []
  );
  const seen = seenEventIdsOf(
    db,
    wakes.flatMap((w) => [w.eventId, w.payload.id])
  );
  return wakes.filter((w) => !(seen.has(w.eventId) || seen.has(w.payload.id)));
};

/** A delayed watch, owner reply or change of permissions can overtake a queued lead. */
export const discardObsoleteReplies = async (
  db: Store,
  events: SelectedEvent[]
): Promise<SelectedEvent[]> => {
  const assignment = replyAssignment(db);
  const eligible = await Array.fromAsync(events, (e) =>
    isStillEligible(db, e, assignment)
  );
  return events.filter((e, i) => {
    if (!eligible[i]) {
      consumeObsoleteReply(db, e);
      return false;
    }
    return true;
  });
};
