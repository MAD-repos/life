import { clock } from "../../core/clock";
import { deletionsNow } from "../corrections/corrections";
import { readLaterUntil } from "./defer-owner-request";
import type { DraftVisibility } from "./draft-visibility";
import { draftVisibilityOf } from "./draft-visibility";
import type { SubmittedRequestForOwner } from "./submitted-request-events";
import { isOwnerComposedMessage } from "./submitted-request-events";

/**
 * Every card's visibility now (`draftVisibilityOf`), its reads done once: his deletions and his Laters. The payment
 * check stays the caller's (`isUnsafe`): it reads the records, and only an agent's open payment card needs it.
 */
export function readDraftVisibility(now = clock()) {
  const deleted = deletionsNow().refs;
  let later: ReturnType<typeof readLaterUntil> | undefined;
  return (
    d: Parameters<typeof draftVisibilityOf>[0] &
      Pick<SubmittedRequestForOwner, "deadline">,
    isUnsafe = false
  ): DraftVisibility => {
    // His Later stands only on an open card of an asker, never on his own typed card.
    const isPutOffable = d.state === "open" && !isOwnerComposedMessage(d);
    later ??= isPutOffable ? readLaterUntil(now) : undefined;
    const laterUntil = isPutOffable ? later?.(d.id, d.deadline) : undefined;
    return draftVisibilityOf(d, { deleted, isUnsafe, laterUntil, now });
  };
}
