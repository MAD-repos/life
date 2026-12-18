import { readMatterBookAndRecords } from "../../memory/matters/matters";
import {
  optionClosuresFor,
  versionClosuresOf,
} from "../../memory/owner-requests/owner-request-context";
import type { RequestVersionClosure } from "../../memory/owner-requests/owner-request-version";
import type { SubmittedRequestForOwner } from "../../memory/owner-requests/submitted-request-events";
import { agentQuestionVersionOf } from "../../memory/owner-requests/submitted-request-summary";
import { readPeople } from "../../memory/people/read-people";
import { dayNow } from "../../memory/time/zone-store";

/** `cardVersion` of an open `SubmittedRequestForOwner` (reads matters whenever any option closes a step or matter). */
export const readSubmittedRequestVersion = async (
  d: Omit<SubmittedRequestForOwner, "state">
): Promise<string> => {
  let closures: RequestVersionClosure[] | undefined;
  if (d.options.some((o) => o.ends === "matter" || o.ends === "step")) {
    const { book, ownerSteps } = await readMatterBookAndRecords(
      await readPeople(),
      dayNow()
    );
    closures = versionClosuresOf(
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
  }
  return agentQuestionVersionOf(d, closures);
};
