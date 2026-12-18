import { readMatterBookAndRecords } from "../matters/matters";
import { readPeople } from "../people/read-people";
import { dayNow } from "../time/zone-store";
import { optionClosuresFor, versionClosuresOf } from "./owner-request-context";
import type { RequestVersionClosure } from "./owner-request-version";
import type { SubmittedRequestForOwner } from "./submitted-request-events";
import { agentQuestionVersionOf } from "./submitted-request-summary";

/** What card `d`'s closing options would close, as its `cardVersion` reads them; undefined (no matter read) when no option closes a step or matter. */
export const readVersionClosures = async (
  d: Pick<SubmittedRequestForOwner, "matter" | "options" | "subject">
): Promise<RequestVersionClosure[] | undefined> => {
  if (!d.options.some((o) => o.ends === "matter" || o.ends === "step")) {
    return undefined;
  }
  const { book, ownerSteps } = await readMatterBookAndRecords(
    await readPeople(),
    dayNow()
  );
  return versionClosuresOf(
    optionClosuresFor(
      {
        group: "agent question",
        matter: d.matter,
        options: d.options,
        subject: d.subject,
      },
      book,
      ownerSteps
    )
  );
};

/** `cardVersion` of an open `SubmittedRequestForOwner` (reads matters whenever any option closes a step or matter). */
export const readSubmittedRequestVersion = async (
  d: Omit<SubmittedRequestForOwner, "state">
): Promise<string> =>
  agentQuestionVersionOf(d, await readVersionClosures(d));
