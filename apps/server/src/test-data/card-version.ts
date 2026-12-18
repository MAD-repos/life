import { readSubmittedRequestVersion } from "../memory/owner-requests/read-submitted-request-version";
import { readAll } from "../memory/owner-requests/submitted-request-state";
import { agentQuestionVersionOf } from "../memory/owner-requests/submitted-request-summary";
import { agentQuestionsNow } from "../memory/owner-requests/submitted-requests";

/** A made-up version, for a card with no stored line (a guess, a made-up inbox entry). */
export const MADE_UP_VERSION = "0000000000000000";

/** Card `ref` as his app reads it now (its read-time voids worked out), else as stored. */
const cardNow = (ref: string) =>
  agentQuestionsNow(new Date(), { includeOwnerComposedMessages: true }).find(
    (d) => d.id === ref
  ) ?? readAll().get(ref);

/** Card `ref`'s `cardVersion` as his app reads it: the card's own (its matter's closing steps included), else `MADE_UP_VERSION`. An answer naming any other is refused in its own turn. */
export const storedCardVersion = async (ref: string) => {
  const d = cardNow(ref);
  return d ? await readSubmittedRequestVersion(d) : MADE_UP_VERSION;
};

/** `storedCardVersion` without a matter read: for a card with no `ends: "matter"` option. */
export const storedCardVersionNow = (ref: string) => {
  const d = cardNow(ref);
  return d ? agentQuestionVersionOf(d) : MADE_UP_VERSION;
};
