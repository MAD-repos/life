import { clock } from "../../core/clock";
import { newId } from "../../core/hash";
import { appendJsonl } from "../../core/jsonl";
import { log } from "../../core/log";
import { cardMoved, notDone } from "../../core/refused";
import { mentionsAt } from "../../sources/shared/chat-takes";
import { bubblesOf, StoredDraft } from "../asks/draft";
import { takeMattersHeAnswered } from "./answered-himself";
import { sinceOf } from "./owner-request-send";
import type { RequestVersionClosure } from "./owner-request-version";
import { STALE_WORDS } from "./owner-request-version";
import { inOwnerRequestsTurn } from "./owner-requests-lock";
import {
  askedCopyOf,
  OWNER_REQUESTS,
  OWNER_REQUESTS_VERSION,
  SubmittedRequestEvent,
  withdrawnOf,
} from "./submitted-request-events";
import { readAll } from "./submitted-request-state";
import { agentQuestionVersionOf } from "./submitted-request-summary";
import { readSubmittedRequestById } from "./submitted-requests";

// His hand edit of a draft (plan step 6, "The matter and its seat"): his own text, or his dictation into the draft, becomes
// the card's draft, every bubble he changed in one call. One write withdraws the card and asks its copy with his text,
// for the same asker, so the agent keeps one card on the matter, the chat one draft, and the send reads only the stored
// line: exactly what he sees.

/** Why the card his edit replaced was withdrawn, as its asker reads it. */
export const EDITED_BY_HAND =
  "he edited the draft himself; his text is the new card";

/** Card `id`, open now, for his gesture on it; refused otherwise. */
export function requireOpenSubmittedRequest(id: string, now: Date) {
  const d = readSubmittedRequestById(id, now, {
    includeOwnerComposedMessages: true,
  });
  if (d?.state !== "open") {
    throw notDone(`${id} is ${d ? d.state : "no card"}.`);
  }
  return d;
}

/** His bubbles changed in one edit: bubble `i`'s new `text`, with `translation`, its back-translation he sent with it. */
export interface BubbleEdit {
  i: number;
  text: string;
  translation?: string;
}

/** Card `d`'s draft with his `edits`: each changed bubble his text and his translation (never his old words'), the rest kept; refused for a draft with no words to edit. */
function editedDraftOf(draft: StoredDraft, edits: readonly BubbleEdit[]) {
  const old = bubblesOf(draft);
  const n = Math.max(old.length, 1);
  if (
    draft.reaction ||
    draft.forwards ||
    edits.length === 0 ||
    new Set(edits.map((e) => e.i)).size !== edits.length ||
    edits.some(
      (e) => !(Number.isInteger(e.i) && e.i >= 0 && e.i < n && e.text.trim())
    )
  ) {
    throw notDone(
      "only a draft's words can be edited by hand, each changed bubble once, into words."
    );
  }
  const changed = new Map(edits.map((e) => [e.i, e]));
  const texts = Array.from(
    { length: n },
    (_, i) => changed.get(i)?.text ?? old[i] ?? ""
  );
  const was =
    draft.translations ?? (draft.translation ? [draft.translation] : []);
  const translations = texts.map((_, i) =>
    changed.has(i) ? changed.get(i)?.translation : was[i]
  );
  // A bubble with no translation leaves none: never one his old words had.
  const isTranslated = translations.every((t) => t !== undefined);
  // A mention his first bubble no longer names is dropped, in order, so the send never fails on it.
  const mentions: NonNullable<StoredDraft["mentions"]> = [];
  for (const m of draft.mentions ?? []) {
    if (mentionsAt(texts[0] ?? "", [...mentions, m]).length > mentions.length) {
      mentions.push(m);
    }
  }
  return StoredDraft.parse({
    ...draft,
    bubbles: n > 1 ? texts : undefined,
    mentions: mentions.length > 0 ? mentions : undefined,
    text: n > 1 ? undefined : texts[0],
    translation: n === 1 && isTranslated ? translations[0] : undefined,
    translations: n > 1 && isTranslated ? translations : undefined,
  });
}

/**
 * His edit of card `id`'s draft (`edit`: each bubble he changed, bubble 0 for a one-message draft), in one call: the
 * open card is withdrawn (`replacedBy`) and its copy asked with his words (`changed: ["edit:hand"]`, which no asker can
 * claim), its files and reply kept, in one append. The copy keeps the card's ask time and gains its send cursor
 * (`since: sinceOf`), so a message that already blocked it never blocks the copy. His edit makes the card's matter his
 * (`take`): Life starts nothing on it until he sends, asks or hands it back. The new card's id and its `cardVersion`,
 * as committed in the edit's own turn.
 */
export async function editDraftByHand(
  id: string,
  edit: { bubbles: readonly BubbleEdit[] },
  now = clock(),
  version?: {
    closures?: readonly RequestVersionClosure[];
    named: string | undefined;
  },
  onCommitted?: () => void
) {
  // Read, check and append in one turn across processes: no answer, send or replacement lands between his read card and his edit.
  const { cardVersion, d, next } = await inOwnerRequestsTurn(() => {
    const card = requireOpenSubmittedRequest(id, now);
    if (
      version &&
      agentQuestionVersionOf(card, version.closures) !== version.named
    ) {
      throw cardMoved(STALE_WORDS);
    }
    const { draft } = card;
    if (!draft) {
      throw notDone(
        "only a draft's words can be edited by hand, each changed bubble once, into words."
      );
    }
    const edited = editedDraftOf(draft, edit.bubbles);
    const stored = readAll().get(id);
    if (!stored) {
      throw notDone(`no request ${id}.`);
    }
    if (card.answer || (card.sendStarted && !card.send)) {
      throw notDone(`${id}'s answer stands: its draft is no longer edited.`);
    }
    const nextId = newId("dec");
    const copy = SubmittedRequestEvent.parse({
      ...askedCopyOf(stored),
      // The card's own ask time; "someone wrote since" counts from its cursor (`sinceOf`), never from his edit.
      at: stored.at,
      changed: ["edit:hand"],
      draft: edited,
      id: nextId,
      kind: "asked",
      schemaVersion: OWNER_REQUESTS_VERSION,
      since: sinceOf(card),
    });
    appendJsonl(OWNER_REQUESTS, SubmittedRequestEvent, [
      withdrawnOf(id, now, EDITED_BY_HAND, { replacedBy: nextId }),
      copy,
      // His own card is never gated, held or pushed: delivered, silent, at his edit (the instant the unread refusal reads).
      {
        at: now.toISOString(),
        id: nextId,
        kind: "delivered",
        rules: ["hand edit"],
        schemaVersion: OWNER_REQUESTS_VERSION,
        silent: true,
        verdict: "deliver",
      },
    ]);
    // What he committed, read in the same turn: no later edit can stand in for it in his answer.
    const committed = readAll().get(nextId);
    onCommitted?.();
    return {
      cardVersion: committed
        ? agentQuestionVersionOf(committed, version?.closures)
        : "",
      d: card,
      next: nextId,
    };
  });
  log("requestForOwner.withdrawn", { by: "owner", id });
  log("requestForOwner.asked", {
    agent: d.agent,
    asker: d.asker,
    draft: true,
    id: next,
    options: d.options.length,
  });
  takeMattersHeAnswered([d.matter], now);
  return { cardVersion, id: next };
}
