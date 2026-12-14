import { readLaterUntil } from "../../memory/owner-requests/defer-owner-request";
import {
  CONTEST_WAIT,
  chatKeyOf,
  isPending,
  openCardsByChat,
} from "../../memory/owner-requests/draft-contest";
import {
  deliveryTransitionsOf,
  isVisibleToOwner,
} from "../../memory/owner-requests/owner-request-delivery";
import { isOwnerComposedMessage } from "../../memory/owner-requests/submitted-request-events";
import {
  actEndsAtOf,
  isHiddenByDeletion,
  isSendingOf,
} from "../../memory/owner-requests/submitted-request-state";
import type { agentQuestionsNow } from "../../memory/owner-requests/submitted-requests";
import { chatRefOf } from "../../memory/refs/refs";

const chatRefOfKey = (key: string): string => {
  const at = key.indexOf(" ");
  return chatRefOf(key.slice(0, at), key.slice(at + 1));
};

const cardWithStopped = (
  c: Card,
  stopped: ReadonlyMap<string, string>
): Card => {
  const why = c.remainderOf && stopped.get(c.remainderOf);
  return why ? { ...c, stoppedWhy: why } : c;
};

/** Each visible open card by its chat ref (`openCardsByChat`'s key is already folded, `chatKeyOf`: a WhatsApp draft to a `@lid` lands on its phone-JID row), excluding contested/held/pending/deleted agent drafts; a remainder card carries why its original stopped. */
const cardsByRef = (
  cards: Card[],
  now: Date,
  deleted: ReadonlySet<string>
): Map<string, Card[]> => {
  const stopped = new Map(
    cards.flatMap((c) =>
      c.send?.kind === "send-failed" && c.send.stopped
        ? [[c.id, c.send.stopped.why] as const]
        : []
    )
  );
  const byRef = new Map<string, Card[]>();
  for (const [key, list] of openCardsByChat(cards, now)) {
    const visible = list.filter(
      (c) =>
        c.state === "open" &&
        !isHiddenByDeletion(deleted, c) &&
        (c.proactiveReply !== undefined ||
          isOwnerComposedMessage(c) ||
          isVisibleToOwner(c, now))
    );
    if (visible.length > 0) {
      byRef.set(
        chatRefOfKey(key),
        visible.map((c): Card => cardWithStopped(c, stopped))
      );
    }
  }
  return byRef;
};

/** Chat refs where an active agent card (open, waiting, held, sending) or sending typed card holds the chat against stale suggestion previews. */
const heldSuggestionChatsOf = (
  cards: readonly Card[],
  deleted: ReadonlySet<string>
): ReadonlySet<string> =>
  new Set(
    cards.flatMap((c): string[] => {
      const key = isHiddenByDeletion(deleted, c) ? undefined : chatKeyOf(c);
      const isHolding = isOwnerComposedMessage(c)
        ? isSendingOf(c)
        : isPending(c) || c.state === "held" || isSendingOf(c);
      return key && isHolding ? [chatRefOfKey(key)] : [];
    })
  );

const cardTransitionsOf = (c: Card): number[] => {
  const transitions = deliveryTransitionsOf(c);
  if (c.contests && c.at) {
    transitions.push(Date.parse(c.at) + CONTEST_WAIT);
  }
  if (isSendingOf(c)) {
    const end = actEndsAtOf(c);
    if (end !== undefined) {
      transitions.push(end);
    }
  }
  return transitions;
};

/** Earliest future clock instant when any chat-draft card's delivery, contest or in-flight send visibility can change without a file write. */
const cardsNextTransitionOf = (
  cards: readonly Card[],
  time: number
): number => {
  let until = Number.POSITIVE_INFINITY;
  for (const c of cards) {
    if (
      c.draft?.chat &&
      (isPending(c) || c.state === "held" || isSendingOf(c))
    ) {
      for (const next of cardTransitionsOf(c)) {
        if (Number.isFinite(next) && next > time) {
          until = Math.min(until, next);
        }
      }
    }
  }
  return until;
};

/** A card as the fold keeps it: a remainder card with `stoppedWhy`, why its original's bubbles stopped (`SendFailed.stopped`). */
export type Card = ReturnType<typeof agentQuestionsNow>[number] & {
  stoppedWhy?: string;
};

export interface VisibleCards {
  cards: Map<string, Card[]>;
  /** Next clock instant that can change visible chat drafts without a file append. */
  cardsUntil: number;
  /** Chats held by an active agent request (open, waiting, held, sending) or sending typed card: suppresses stale suggestion previews. */
  heldSuggestionChats: ReadonlySet<string>;
}

// Later hides an open proposal without releasing its chat for a second one.
export const readVisibleCards = (
  all: Card[],
  now: Date,
  deleted: ReadonlySet<string>
): VisibleCards => {
  let cardsUntil = cardsNextTransitionOf(all, now.getTime());
  let later: ReturnType<typeof readLaterUntil> | undefined;
  const shown = all.filter((c) => {
    if (!c.draft?.chat || c.state !== "open" || isOwnerComposedMessage(c)) {
      return true;
    }
    later ??= readLaterUntil(now);
    const until = later(c.id);
    if (until === undefined) {
      return true;
    }
    cardsUntil = Math.min(cardsUntil, Date.parse(until));
    return false;
  });
  return {
    cards: cardsByRef(shown, now, deleted),
    cardsUntil,
    heldSuggestionChats: heldSuggestionChatsOf(all, deleted),
  };
};

// A correction in a linked conversation can invalidate a visible reply without changing the request log.
export const hasStaleReply = (
  cards: VisibleCards["cards"],
  now: Date
): boolean => {
  for (const list of cards.values()) {
    if (
      list.some(
        (c) => c.proactiveReply !== undefined && !isVisibleToOwner(c, now)
      )
    ) {
      return true;
    }
  }
  return false;
};

/** Card visibility summary appended to the fold stamp only when open or holding cards exist. */
export const cardsStampOf = (
  fold: Pick<VisibleCards, "cards" | "heldSuggestionChats">
): unknown[] => {
  if (fold.cards.size === 0 && fold.heldSuggestionChats.size === 0) {
    return [];
  }
  const visible: [string, string[]][] = [];
  for (const [ref, list] of fold.cards) {
    visible.push([ref, list.map((c): string => c.id)]);
  }
  const held = Array.from(fold.heldSuggestionChats);
  return [[visible, held.toSorted((a, b): number => a.localeCompare(b))]];
};
