import type { HandedEvent } from "../../agent-service-reads/agent-reads";
import {
  handedEvents,
  isChatWatchedByAgent,
} from "../../agent-service-reads/agent-reads";
import type {
  AssignmentRow,
  EventRow,
} from "../../agent-service-reads/agent-service-read";
import { openTurn } from "../../agent-service-reads/agent-service-read";
import { runtimeFallbackOf } from "../../agent-service-reads/move-read";
import { clock, HOUR } from "../../core/clock";
import { notDone } from "../../core/refused";
import { isAgentRepliesOn, requestedWorkSince } from "../../core/settings";
import {
  MESSAGE_RECEIVED,
  MessagePayload,
  SENT_BACK,
} from "../../events/events";
import {
  isUnansweredChat,
  probeOf,
  readSuggestionChat,
} from "../../host/messaging/quick-suggestions";
import type { StoredDraft } from "../../memory/asks/draft";
import { readCanonicalChatRef } from "../../memory/communication-styles/style-targets";
import { messageRefOf } from "../../memory/corrections/deletions";
import { modeOf } from "../../memory/ledger/instructions";
import { readOpenMatters } from "../../memory/matters/matter-index-reads";
import { requestInstructionsOf } from "../../memory/owner-requests/owner-request-problems";
import type { ProactiveReply } from "../../memory/owner-requests/proactive-reply";
import type { SubmittedRequestForOwner } from "../../memory/owner-requests/submitted-request-events";
import { readSubmittedRequestById } from "../../memory/owner-requests/submitted-requests";
import type { People } from "../../memory/people/read-people";
import { readPeople } from "../../memory/people/read-people";
import { chatRefOf, lifeRefsOf } from "../../memory/refs/refs";
import { briefText } from "../../models/prompt-parts";
import { sourcesOfMatter } from "../../records/matter-event";
import type { AgentService } from "../store/agent-service-writes";
import { HIS_WORDS } from "../wakes/wake-rule";

type Store = AgentService["db"];
const CHAT_UNANSWERED = "chat.unanswered";
/** Keep quick suggestions suppressed while the owner has paused all unsolicited work. */
const canStartAgentReply = (): boolean =>
  isAgentRepliesOn() && requestedWorkSince() === undefined;

const canReceiveAgentReplies = (db: Store, agent: string): boolean =>
  canStartAgentReply() && !runtimeFallbackOf(db, agent);

const hasMatter = (trigger: string): boolean =>
  readOpenMatters().some((matter) =>
    sourcesOfMatter(matter).some((s) => s.ref === trigger)
  );

type Destination = Pick<StoredDraft, "channel" | "chat">;

const destinationOf = ({ channel, chat }: Destination): string | undefined =>
  channel && chat ? readCanonicalChatRef(chatRefOf(channel, chat)) : undefined;

const isStandalone = (
  db: Store,
  trigger: string,
  { chat, key }: NonNullable<Awaited<ReturnType<typeof readSuggestionChat>>>,
  {
    now,
    people,
    revises,
    person,
    isDelivery,
  }: {
    isDelivery?: boolean;
    now: Date;
    people: People;
    revises?: string;
    person?: string | null;
  }
): boolean => {
  const [last] = chat.messages;
  if (
    last === undefined ||
    messageRefOf(chat.source, last.id) !== trigger ||
    (isDelivery !== true && !isFreshReplyOf(last.at, now)) ||
    last.deleted !== null ||
    last.kind === "call" ||
    last.kind === "system" ||
    chat.matter !== null ||
    hasMatter(trigger)
  ) {
    return false;
  }
  const probe = probeOf(chat, last.chat, people);
  const mode = modeOf(
    requestInstructionsOf(
      {
        draft: {
          channel: chat.source,
          chat: last.chat,
          to: person ?? probe.people?.[0] ?? chat.person ?? undefined,
        },
      },
      now
    )
  );
  if (
    mode === "out" ||
    mode === "tell" ||
    isChatWatchedByAgent(db, probe, people)
  ) {
    return false;
  }

  return isUnansweredChat(chat, key, now, revises);
};

/** Only the resolved chat proves where the worker is proposing a reply. A turn can have several unrelated inputs. */
const messagesOf = (
  inputs: HandedEvent[],
  name: string
): { message: MessagePayload; startedAt: string; destination?: string }[] =>
  inputs
    .filter((e) => e.name === name)
    .map((e) => {
      const message = MessagePayload.parse(JSON.parse(e.payload));
      return {
        message,
        startedAt: e.startedAt,
        destination: destinationOf({
          channel: message.source,
          chat: message.chat,
        }),
      };
    });

type ReplyEvent = Pick<EventRow, "name" | "payload">;

const returnedRequest = (
  e: ReplyEvent
): SubmittedRequestForOwner | undefined =>
  e.name === SENT_BACK
    ? readSubmittedRequestById(JSON.parse(e.payload).id)
    : undefined;

/** An automatic reassessment belongs to the same pilot as the original lead. */
const isReplyEvent = (e: ReplyEvent): boolean =>
  e.name === CHAT_UNANSWERED ||
  returnedRequest(e)?.proactiveReply !== undefined;

const returnsOf = (
  inputs: HandedEvent[]
): {
  card?: SubmittedRequestForOwner;
  startedAt: string;
  destination?: string;
}[] =>
  inputs
    .filter((e) => e.name === SENT_BACK)
    .map((input) => {
      const d = returnedRequest(input);
      return {
        card: d,
        startedAt: input.startedAt,
        destination: d?.draft && destinationOf(d.draft),
      };
    });

const canPresentReply = async (
  db: Store,
  card: SubmittedRequestForOwner
): Promise<boolean> => {
  const destination = card.draft && destinationOf(card.draft);
  if (!(destination && card.proactiveReply && canStartAgentReply())) {
    return false;
  }
  const now = clock();
  const people = await readPeople();
  const found = await readSuggestionChat(destination, now);
  return (
    found !== undefined &&
    canStartAgentReply() &&
    isStandalone(db, card.proactiveReply.trigger, found, {
      now,
      people,
      revises: card.id,
      isDelivery: card.state === "open",
    })
  );
};

const canReassess = async (
  db: Store,
  card: SubmittedRequestForOwner
): Promise<boolean> =>
  card.state === "sent_back" && (await canPresentReply(db, card));

const originOf = async (
  db: Store,
  inputs: HandedEvent[],
  destination: string | undefined,
  isRevision: boolean
): Promise<ProactiveReply | undefined> => {
  const returns = returnsOf(inputs);
  const match = returns.find(
    (r) =>
      destination !== undefined &&
      r.card?.proactiveReply &&
      r.destination === destination
  );
  if (match?.card?.proactiveReply) {
    if (!canStartAgentReply()) {
      throw notDone("Automatic replies are paused.");
    }
    if (!(await canReassess(db, match.card))) {
      throw notDone("This chat no longer needs a standalone reply.");
    }
    return revisionOf(
      match.card.proactiveReply.trigger,
      match.startedAt,
      match.card.proactiveReply.refs
    );
  }
  checkOtherDestination(inputs, returns, destination, isRevision);
  return undefined;
};

const checkOtherDestination = (
  inputs: HandedEvent[],
  returns: ReturnType<typeof returnsOf>,
  destination: string | undefined,
  isRevision: boolean
): void => {
  if (isRevision || inputs.some((e) => HIS_WORDS.includes(e.name))) {
    return;
  }
  const hasAutomatic =
    returns.some((r) => r.card?.proactiveReply) ||
    inputs.some((e) => e.name === CHAT_UNANSWERED);
  if (
    hasAutomatic &&
    !(
      destination !== undefined &&
      (returns.some((r) => r.destination === destination) ||
        messagesOf(inputs, MESSAGE_RECEIVED).some(
          (m) => m.destination === destination
        ))
    )
  ) {
    throw notDone(
      "Use the exact channel and chat key of the unanswered message or returned reply."
    );
  }
};

const revisionOf = (
  trigger: string,
  startedAt: string,
  refs?: readonly string[]
): ProactiveReply => {
  if (!isAgentRepliesOn()) {
    throw notDone("Agent replies are off.");
  }
  return { startedAt, trigger, refs };
};

const checkedRevision = async (
  db: Store,
  previous: SubmittedRequestForOwner,
  trigger: string,
  startedAt: string
): Promise<ProactiveReply> => {
  // Change something is an explicit request on a delivered card, even after opt-out.
  if (previous.state === "open" && previous.revision) {
    return { trigger, startedAt };
  }
  if (previous.state === "sent_back" && !(await canReassess(db, previous))) {
    throw notDone("This chat no longer needs a standalone reply.");
  }
  return revisionOf(trigger, startedAt);
};

const checkedReply = async (
  db: Store,
  chosen: { message: MessagePayload; startedAt: string },
  revises?: string
): Promise<ProactiveReply> => {
  if (
    !(await canProposeReply(db, chosen.message, await readPeople(), revises))
  ) {
    throw notDone("This chat no longer needs a standalone reply.");
  }
  return {
    startedAt: chosen.startedAt,
    trigger: replyTriggerOf(chosen.message),
  };
};

/** A clarification has no draft destination. Bind it to the cited lead, or to the automatic turn when there is no other work. */
const isAutomaticQuestion = async (
  db: Store,
  s: AssignmentRow,
  turn: number,
  context: string
): Promise<boolean> => {
  const inputs = handedEvents(db, s.id, turn);
  const automatic = inputs.filter(isReplyEvent);
  const refs = new Set(lifeRefsOf(context));
  const hasOnlyReplies = automatic.length === inputs.length;
  const checks = automatic.flatMap((event) => {
    const card = returnedRequest(event);
    if (card?.proactiveReply) {
      return hasOnlyReplies ||
        refs.has(card.proactiveReply.trigger) ||
        refs.has(card.id) ||
        (card.draft && refs.has(destinationOf(card.draft) ?? ""))
        ? [(): Promise<boolean> => canReassess(db, card)]
        : [];
    }
    const m = MessagePayload.parse(JSON.parse(event.payload));
    return hasOnlyReplies ||
      refs.has(replyTriggerOf(m)) ||
      refs.has(chatRefOf(m.source, m.chat))
      ? [
          async (): Promise<boolean> =>
            canProposeReply(db, m, await readPeople()),
        ]
      : [];
  });
  if (checks.length === 0) {
    return false;
  }
  if (
    !(
      canReceiveAgentReplies(db, s.agent_id) &&
      (await Array.fromAsync(checks, (check) => check())).every(Boolean)
    )
  ) {
    throw notDone("This chat no longer needs an automatic question.");
  }
  return true;
};

const readReplyOrigin = async (
  db: Store,
  s: AssignmentRow,
  draft: Destination | undefined,
  revises?: string
): Promise<ProactiveReply | undefined> => {
  const turn = openTurn(db, s.agent_id);

  if (!(draft && turn && turn.assignment_id === s.id)) {
    return undefined;
  }
  const previous =
    revises === undefined ? undefined : readSubmittedRequestById(revises);
  if (previous?.proactiveReply) {
    return await checkedRevision(
      db,
      previous,
      previous.proactiveReply.trigger,
      turn.started_at
    );
  }
  const inputs = handedEvents(db, s.id, turn.id);
  const destination = destinationOf(draft);
  const chosen = messagesOf(inputs, CHAT_UNANSWERED).find(
    (m) => destination !== undefined && m.destination === destination
  );
  return chosen === undefined
    ? await originOf(db, inputs, destination, previous !== undefined)
    : await checkedReply(db, chosen, revises);
};

export const replyBriefOf = (events: readonly ReplyEvent[]): string[] =>
  events.some(isReplyEvent) ? [briefText("chat-reply.v1")] : [];

/** Never use the raw event id here. Its later matter wake must reach its holder. */
export const replyTriggerOf = (m: MessagePayload): string =>
  messageRefOf(m.source, m.id);

/** Backlog and future messages are not fresh arrivals. */
export const isFreshReplyOf = (at: string, now: Date): boolean => {
  const age = now.getTime() - Date.parse(at);
  return age >= 0 && age < HOUR;
};

/** Same checks before queueing and preview/submission. Read the canonical chat again, including deletions and local marks. */
export const canProposeReply = async (
  db: Store,
  m: MessagePayload,
  people: People,
  revises?: string
): Promise<boolean> => {
  const now = clock();
  if (!(canStartAgentReply() && isFreshReplyOf(m.at, now))) {
    return false;
  }
  const found = await readSuggestionChat(chatRefOf(m.source, m.chat), now);
  return (
    found !== undefined &&
    canStartAgentReply() &&
    isStandalone(db, replyTriggerOf(m), found, {
      now,
      people,
      revises,
      person: m.person,
    })
  );
};

export const replyOfTurn = async (
  db: Store,
  s: AssignmentRow,
  draft: Destination | undefined,
  revises?: string
): Promise<ProactiveReply | undefined> => {
  const origin = await readReplyOrigin(db, s, draft, revises);
  if (origin && runtimeFallbackOf(db, s.agent_id)) {
    throw notDone("Automatic replies cannot use a fallback runtime.");
  }
  return origin;
};

export {
  CHAT_UNANSWERED,
  canPresentReply,
  canReassess,
  canReceiveAgentReplies,
  canStartAgentReply,
  isAutomaticQuestion,
  isReplyEvent,
  returnedRequest,
};
