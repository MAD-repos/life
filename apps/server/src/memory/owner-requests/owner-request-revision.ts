import { clock } from "../../core/clock";
import { appendJsonl } from "../../core/jsonl";
import { LIFE_ASKER, OWNER_ASKER } from "../../core/life-names";
import { notDone } from "../../core/refused";
import { requireOpenSubmittedRequest } from "./hand-edit";
import { inOwnerRequestsTurn } from "./owner-requests-lock";
import {
  OWNER_REQUESTS,
  OWNER_REQUESTS_VERSION,
  SubmittedRequestEvent,
} from "./submitted-request-events";

// His "Change something…" on a draft card (his ruling of 4 Dec 2026): his words go to the agent that asked it, never
// to Ask Life, and the card stays where it is, being redone, until its asker's card `revises` it in its place
// (`contestOfAskIn`) or `REVISION_WAIT` passes. Only this gesture revises a card: his other words never do.

/**
 * His words `words` asking card `id`'s asker to change its draft: one `revision-asked` line; its asker hears
 * `requestForOwner.revision_asked` (a paired agent's poll, the agent service's wake). Refused on a card not open, with no draft,
 * or asked by no agent (his own app's, Life's).
 */
export function askRevision(id: string, words: string, now = clock()) {
  // The open check and the line in one turn: an answer or a replacement landing between them is never asked to change.
  return inOwnerRequestsTurn(() => {
    const d = requireOpenSubmittedRequest(id, now);
    if (!d.draft) {
      throw notDone("only one draft can be changed this way.");
    }
    if (d.asker === OWNER_ASKER || d.asker === LIFE_ASKER) {
      throw notDone("no agent asked it: edit its draft by hand.");
    }
    appendJsonl(OWNER_REQUESTS, SubmittedRequestEvent, [
      {
        at: now.toISOString(),
        id,
        kind: "revision-asked",
        schemaVersion: OWNER_REQUESTS_VERSION,
        words,
      },
    ]);
    return { kind: "revising" as const, ref: id };
  });
}
