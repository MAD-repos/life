import type { Database } from "bun:sqlite";
import type { AssignmentRow } from "../../agent-service-reads/agent-service-read";
import { assignmentOf } from "../../agent-service-reads/agent-service-read";
import {
  readMatterById,
  readMergedInto,
} from "../../memory/matters/matter-index-reads";
import { isMatterAuthorizedForUnattendedWork } from "../../memory/matters/matter-subject";
import type { People } from "../../memory/people/read-people";
import { readPeople } from "../../memory/people/read-people";
import type { MatterNow } from "../../records/matter-event";
import type { AgentPower } from "../runtimes/contract";

// An agent's power matches who started its work (SECURITY.md, "Agents"; the owner's yes of 17 Dec 2026): work he opened,
// or a matter involving someone he knows or holding a step of his own, runs as one of his sessions in full; work an
// unknown sender's words alone started runs read-only (`reads`) on every runtime. Read per turn, never stored.

/**
 * What assignment `s`'s turn may do: `full` when he opened it, or its matter passes the trust boundary
 * (`isMatterAuthorizedForUnattendedWork`); `reads` otherwise, a matter not read (none, or its index unavailable) included.
 */
export const powerOf = (
  s: Pick<AssignmentRow, "opened_by">,
  matter: Pick<MatterNow, "origin" | "people" | "steps"> | null | undefined,
  people: Pick<People, "isKnownToHim">
): AgentPower =>
  s.opened_by === "owner" ||
  (matter && isMatterAuthorizedForUnattendedWork(matter, people))
    ? "full"
    : "reads";

/**
 * `powerOf` assignment `s`, its matter and the people read now; `reads` for no assignment or a read that fails.
 */
export const readAssignmentPower = async (
  s: Pick<AssignmentRow, "matter_id" | "opened_by"> | null | undefined
): Promise<AgentPower> => {
  if (s === null || s === undefined) {
    return "reads";
  }
  if (s.opened_by === "owner") {
    return "full";
  }
  const id = s.matter_id;
  try {
    const people = await readPeople();
    return powerOf(
      s,
      id === null ? undefined : readMatterById(readMergedInto()(id)),
      people
    );
  } catch {
    return "reads";
  }
};

/**
 * Whether session `session` may be resumed at full power by turn `turn`: the assignment of the first turn that ran in
 * it is of full power now. A `reads` turn always starts a fresh session, so a session it opened is never resumed in
 * full while its work's power stays `reads` (a stranger's words never reach a full session that way). A session no
 * turn of the agent service ran is his own.
 */
export const isFullPowerSession = async (
  db: Database,
  session: string,
  turn: number
): Promise<boolean> => {
  const first = db
    .query<{ assignmentId: string }, [string, number]>(
      "select assignment_id as assignmentId from turn where session = ? and id < ? order by id limit 1"
    )
    .get(session, turn);
  if (!first) {
    return true;
  }
  const s = assignmentOf(db, first.assignmentId);
  return s !== null && (await readAssignmentPower(s)) === "full";
};
