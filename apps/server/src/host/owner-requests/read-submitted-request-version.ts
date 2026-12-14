import { readMatterBookAndRecords } from "../../memory/matters/matters";
import { closingStepsForVersion } from "../../memory/owner-requests/owner-request-context";
import type { SubmittedRequestForOwner } from "../../memory/owner-requests/submitted-request-events";
import { agentQuestionVersionOf } from "../../memory/owner-requests/submitted-request-summary";
import { readPeople } from "../../memory/people/read-people";
import { dayNow } from "../../memory/time/zone-store";

/** `cardVersion` of an open `SubmittedRequestForOwner` (reads matters only when an option has `ends: "matter"`). */
export const readSubmittedRequestVersion = async (
  d: Omit<SubmittedRequestForOwner, "state">
): Promise<string> => {
  let closingSteps: string[] | undefined;
  if (d.options.some((o) => o.ends === "matter")) {
    const { book, ownerSteps } = await readMatterBookAndRecords(
      await readPeople(),
      dayNow()
    );
    closingSteps = closingStepsForVersion(
      {
        group: "agent question",
        matter: d.matter,
        options: d.options,
        subject: d.subject,
      },
      book,
      ownerSteps
    );
  }
  return agentQuestionVersionOf(d, closingSteps);
};
