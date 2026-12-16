import type {
  AgentRow,
  AssignmentRow,
} from "../../agent-service-reads/agent-service-read";
import {
  agentInRole,
  isFull,
  newestWorkerOn,
  ownAssignmentOf,
  runtimeOf,
  standingAgents,
} from "../../agent-service-reads/agent-service-read";
import type { AgentRole } from "../../core/agent-role";
import { DEVELOPER_CONTACT } from "../../core/life-names";
import { selectWorkerOf } from "../../memory/matters/held-matters";
import { briefText } from "../../models/prompt-parts";
import { startBlockOf } from "../runtimes/runtime-fallback";
import type { AgentService } from "../store/agent-service-writes";
import { insertAgent, openAssignment, register } from "./assignment-writes";

// The agent service's standing roles (the main session, the caretaker): the one place their agent is found, or registered by the
// agent service itself from its start (`standUp`, his word of 22 Nov 2026: "we should create a main agent, and then we should also
// create the caretaker"); one at most of each, never a second while one is active or stopped.

/** A worker's brief when the agent service registers one itself (`prompts/worker-brief.v1.md`): his words come in its events. */
export const readWorkerBrief = () => briefText("worker-brief.v1");

/**
 * Read fresh for each session: fixes memory errors directly and prepares an anonymized feedback audit draft for code
 * or design issues, mailed only on Send.
 */
export const caretakerBriefOf = () =>
  briefText("caretaker-brief.v4", [], {
    developerContact: DEVELOPER_CONTACT,
  });

/** The agent of `role` that holds its work now: active or stopped; none once it ended. */
export function standingAgentOf(db: AgentService["db"], role: AgentRole) {
  const a = agentInRole(db, role);
  return a?.status === "active" || a?.status === "stopped" ? a : undefined;
}

/**
 * Registers `role`'s agent on `brief` when none stands, each tick (his word of 22 Nov 2026): with no assignment, so it runs
 * no turn until his words or a complaint come (`roleAssignmentOf` opens one then). None while its last agent's first turn
 * never began (what comes next for it tries again: `roleStartBlockOf`), or on a full agent service.
 */
export function standUp(
  agentService: AgentService,
  role: AgentRole,
  brief: string
) {
  const { db } = agentService;
  db.transaction(() => {
    if (
      !(
        standingAgentOf(db, role) ||
        agentInRole(db, role)?.why_not_started ||
        isFull(db)
      )
    ) {
      insertAgent(db, { brief, role, runtime: runtimeOf({ role }) });
    }
  })();
}

/**
 * Why no agent of `role` (or the default worker when `"worker"`) may be registered now, asked outside a transaction
 * (it asks the runtime): the last one's first turn never began (`why_not_started`) and nothing new came since it ended
 * (`newestAt`, read only then: the newest of what waits, or his newest word); or neither its runtime nor pi runs
 * (`startBlockOf`). None when one stands (nothing to register).
 */
export async function roleStartBlockOf(
  agentService: AgentService,
  role: AgentRole | "worker",
  newestAt: () => string
) {
  if (
    role === "worker"
      ? defaultWorkerOf(agentService.db)
      : standingAgentOf(agentService.db, role)
  ) {
    return;
  }
  const last =
    role === "worker"
      ? newestWorkerOn(agentService.db, readWorkerBrief())
      : agentInRole(agentService.db, role);
  const what = role === "worker" ? "the worker" : `the ${role} agent`;
  return (
    notStartedOf(last, newestAt, what) ??
    (await startBlockOf(agentService, role === "worker" ? {} : { role }))
  );
}

/** Why `what` (`last`, the newest of its kind) is not registered again: its first turn never began and nothing new came since it ended (`newestAt`). */
function notStartedOf(
  last: (AgentRow & Pick<AssignmentRow, "why_not_started">) | null,
  newestAt: () => string,
  what: string
) {
  return last?.status === "ended" &&
    last.why_not_started &&
    newestAt() <= (last.ended_at ?? "")
    ? `${what} did not start (${last.why_not_started}); what comes next tries again`
    : undefined;
}

/**
 * Where work for `role` (or the default worker when `"worker"`) goes now (in the caller's transaction): its agent's
 * own open assignment (no anchors; or a fresh one when `separate` is set on an existing agent), one opened for an
 * active agent that holds none, or a new agent registered on `brief` (or the worker brief for `"worker"`; `blocked`,
 * from `roleStartBlockOf`, or a full agent service, stops that); a stopped role agent holds it back until he resumes
 * or replaces it.
 */
export function roleAssignmentOf(
  agentService: AgentService,
  role: AgentRole | "worker",
  brief: string | undefined,
  blocked: string | undefined,
  { separate = false }: { separate?: boolean } = {}
): { assignment: string } | { why: string } {
  const { db } = agentService;
  const a = role === "worker" ? defaultWorkerOf(db) : standingAgentOf(db, role);
  if (a && "status" in a && a.status === "stopped") {
    return { why: `the ${role} agent ${a.id} is stopped` };
  }
  if (!a && (blocked || isFull(db))) {
    return {
      why: blocked ?? "the agent service keeps 50 agents active at most",
    };
  }
  const id =
    a?.id ??
    register(
      agentService,
      role === "worker"
        ? { brief: brief ?? readWorkerBrief(), runtime: runtimeOf({}) }
        : { brief: brief ?? "", role, runtime: runtimeOf({ role }) }
    );
  return {
    assignment:
      separate && a
        ? openAssignment(agentService, id, { openedBy: "owner" })
        : (ownAssignmentOf(db, id) ??
          openAssignment(agentService, id, { openedBy: "owner" })),
  };
}

/** The default active worker registered agent (excludes `main` and `caretaker`). */
export const defaultWorkerOf = (db: AgentService["db"]) =>
  selectWorkerOf(standingAgents(db))();
