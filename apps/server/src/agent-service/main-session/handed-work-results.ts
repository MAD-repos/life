import type { AssignmentRow } from "../../agent-service-reads/agent-service-read";
import { notDone } from "../../core/refused";
import type { AgentService } from "../store/agent-service-writes";
import { runAgentServiceTransaction } from "../store/agent-service-writes";
import { deliverHandedWork, takeHandedResult } from "../store/handed-results";
import { checkedTextOf } from "./main-session-lines";
import { blankDeletedThreadEntries } from "./thread-deletions";

// A worker's result of work he asked for through Ask Life: given once to the conversation it came from, or to the
// assignment responsible for the whole (`agent-service/store/handed-results.ts` keeps it across a restart).

/**
 * `report_work_result`: `text` as the result of every ask handed to assignment `s` that still owes one, its blocks
 * checked. `admit` is asked again right before the write, so words of his that came meanwhile are read first.
 */
export async function reportWorkResult(
  { db }: AgentService,
  s: Pick<AssignmentRow, "id">,
  text: string,
  admit: () => unknown
): Promise<{ delivered: string }> {
  const checked = await checkedTextOf(db, text);
  if (!checked.text) {
    throw notDone("nothing of that result could be shown. Say it in words.");
  }
  const to = runAgentServiceTransaction(db, () => {
    admit();
    blankDeletedThreadEntries(db);
    return deliverHandedWork(db, s.id, { ...checked, isFailure: false });
  });
  if (to === undefined) {
    throw notDone(
      "no ask handed to you still waits for a result: it was delivered, deleted or never handed."
    );
  }
  return {
    delivered:
      "assignment" in to
        ? `to ${to.assignment}, which answers for the whole`
        : "in the conversation it was asked in",
  };
}

/** `read_work_result`: the result of assignment `from` for work that reports to `s`, as data; read, it wakes nothing more. */
export function readWorkResult(
  { db }: AgentService,
  s: Pick<AssignmentRow, "id">,
  from: string
): { entry: number; isFailure: boolean; text: string } | { result: null } {
  blankDeletedThreadEntries(db);
  return (
    runAgentServiceTransaction(db, () => takeHandedResult(db, s.id, from)) ?? {
      result: null,
    }
  );
}
