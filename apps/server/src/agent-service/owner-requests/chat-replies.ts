import type { z } from "zod";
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
import { clock, HOUR } from "../../core/clock";
import { notDone } from "../../core/refused";
import { isAgentRepliesOn, requestedWorkSince } from "../../core/settings";
import { MessagePayload, SENT_BACK } from "../../events/events";
import {
  isUnansweredChat,
  probeOf,
  readSuggestionChat,
} from "../../host/messaging/quick-suggestions";
import { readCanonicalChatRef } from "../../memory/communication-styles/style-targets";
import { messageRefOf } from "../../memory/corrections/deletions";
import { modeOf } from "../../memory/ledger/instructions";
import { readOpenMatters } from "../../memory/matters/matter-index-reads";
import { requestInstructionsOf } from "../../memory/owner-requests/owner-request-problems";
import type { ProactiveReply } from "../../memory/owner-requests/proactive-reply";
import type { Ask } from "../../memory/owner-requests/request-submission";
import { readSubmittedRequestById } from "../../memory/owner-requests/submitted-requests";
import type { People } from "../../memory/people/read-people";
import { readPeople } from "../../memory/people/read-people";
import { chatRefOf } from "../../memory/refs/refs";
import { briefText } from "../../models/prompt-parts";
import { sourcesOfMatter } from "../../records/matter-event";
import type { AgentService } from "../store/agent-service-writes";
import { HIS_WORDS } from "../wakes/wake-rule";

type Store = AgentService["db"];
const CHAT_UNANSWERED = "chat.unanswered";
/** Keep quick suggestions suppressed while the owner has paused all unsolicited work. */
const canStartAgentReply = (): boolean =>
  isAgentRepliesOn() && requestedWorkSince() === undefined;

const hasMatter = (trigger: string): boolean =>
  readOpenMatters().some((matter) =>
    sourcesOfMatter(matter).some((s) => s.ref === trigger)
  );

const isSameDestination = (
  m: MessagePayload,
  { channel, to }: NonNullable<z.infer<typeof Ask>["draft"]>
): boolean =>
  m.source === channel &&
  (m.person === to ||
    readCanonicalChatRef(chatRefOf(m.source, m.chat)) ===
      readCanonicalChatRef(chatRefOf(m.source, to)));

const isStandalone = (
  db: Store,
  m: MessagePayload,
  { chat, key }: NonNullable<Awaited<ReturnType<typeof readSuggestionChat>>>,
  { now, people, revises }: { now: Date; people: People; revises?: string }
): boolean => {
  const [last] = chat.messages;
  if (
    last === undefined ||
    last.id !== m.id ||
    last.deleted !== null ||
    last.kind === "call" ||
    last.kind === "system" ||
    chat.matter !== null ||
    hasMatter(replyTriggerOf(m))
  ) {
    return false;
  }
  const mode = modeOf(
    requestInstructionsOf(
      {
        draft: {
          channel: chat.source,
          chat: last.chat,
          to: m.person ?? chat.person ?? undefined,
        },
      },
      now
    )
  );
  if (
    mode === "out" ||
    mode === "tell" ||
    isChatWatchedByAgent(db, probeOf(chat, last.chat, people), people)
  ) {
    return false;
  }

  return isUnansweredChat(chat, key, now, revises);
};

const chosenLead = (
  inputs: HandedEvent[],
  draft: NonNullable<z.infer<typeof Ask>["draft"]>,
  isRevision: boolean
): { message: MessagePayload; startedAt: string } | undefined => {
  const events = inputs
    .filter((e) => e.name === CHAT_UNANSWERED)
    .map((e) => ({
      message: MessagePayload.parse(JSON.parse(e.payload)),
      startedAt: e.startedAt,
    }));
  const chosen = events.find((e) => isSameDestination(e.message, draft));
  if (
    chosen === undefined &&
    events.length > 0 &&
    !isRevision &&
    inputs.every((e) => !HIS_WORDS.includes(e.name))
  ) {
    throw notDone(
      "Use the exact channel and chat key of the unanswered message."
    );
  }
  return chosen;
};

/** A gate return is still automatic. Keep the original evidence even when the worker submits a fresh card. */
const returnedReply = (
  inputs: HandedEvent[],
  draft: NonNullable<z.infer<typeof Ask>["draft"]>
): ProactiveReply | undefined => {
  const returns = inputs
    .filter((e) => e.name === SENT_BACK)
    .flatMap((input) => {
      const d = readSubmittedRequestById(JSON.parse(input.payload).id);
      return d?.proactiveReply
        ? [
            {
              draft: d.draft,
              evidence: d.proactiveReply,
              startedAt: input.startedAt,
            },
          ]
        : [];
    });
  // A name is only a hint here. The evidence check binds the resolved room to the original message.
  const match = returns.find(
    ({ draft: previous }) =>
      previous?.channel === draft.channel &&
      previous?.chat &&
      draft.channel &&
      (previous.to === draft.to ||
        readCanonicalChatRef(chatRefOf(draft.channel, previous.chat)) ===
          readCanonicalChatRef(chatRefOf(draft.channel, draft.to)))
  );
  if (match) {
    if (!canStartAgentReply()) {
      throw notDone("Automatic replies are paused.");
    }
    return revisionOf(
      match.evidence.trigger,
      match.startedAt,
      match.evidence.refs
    );
  }
  if (returns.length > 0 && inputs.every((e) => !HIS_WORDS.includes(e.name))) {
    throw notDone("Use the exact channel and chat key of the returned reply.");
  }
  return undefined;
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

export const replyBriefOf = (
  events: readonly Pick<EventRow, "name">[]
): string[] =>
  events.some((e) => e.name === CHAT_UNANSWERED)
    ? [briefText("chat-reply.v1")]
    : [];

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
    isStandalone(db, m, found, { now, people, revises })
  );
};

export const replyOfTurn = async (
  db: Store,
  s: AssignmentRow,
  { draft, revises }: Pick<z.infer<typeof Ask>, "draft" | "revises">
): Promise<ProactiveReply | undefined> => {
  const turn = openTurn(db, s.agent_id);

  if (!(draft && turn && turn.assignment_id === s.id)) {
    return undefined;
  }
  const previous =
    revises === undefined ? undefined : readSubmittedRequestById(revises);
  if (previous?.proactiveReply) {
    return revisionOf(previous.proactiveReply.trigger, turn.started_at);
  }
  const inputs = handedEvents(db, s.id, turn.id);
  const chosen = chosenLead(inputs, draft, previous !== undefined);
  return chosen
    ? await checkedReply(db, chosen, revises)
    : returnedReply(inputs, draft);
};

export { CHAT_UNANSWERED, canStartAgentReply };
