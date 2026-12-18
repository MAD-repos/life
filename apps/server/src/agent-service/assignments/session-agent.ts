import { AGENT_TITLE } from "../../../../claude-plugin/agent-tool-wire";
import type { AgentRow } from "../../agent-service-reads/agent-service-read";
import { modelOf } from "../../agent-service-reads/agent-service-read";
import { isRegistrationAssignment } from "../../agent-service-reads/requested-work";
import type { AgentRole } from "../../core/agent-role";
import { isOwnLife } from "../../core/platform";
import { requestedWorkSince } from "../../core/settings";
import { readInForce } from "../../memory/ledger/instructions";
import { isReadsOnlyRole } from "../../records/registered-agent";
import type { AgentPower, Agent as SessionAgent } from "../runtimes/contract";
import { PrePromptCancelled } from "../runtimes/contract";
import type { TurnCredentialGrant } from "../runtimes/session-tool-credentials";
import {
  activeTurnCredentialOf,
  agentToolConnectionOf,
} from "../runtimes/session-tool-credentials";
import type { AgentService } from "../store/agent-service-writes";
import { rulesOf } from "./agent-packet";
import { readSiriBrief, readWorkerBrief } from "./role-agents";

/** Whose standing-instructions reading a session gets: the main session's (the Siri session answers him too), else an agent's. Pure. */
const standingStepOf = (role: AgentRole | null): "agent" | "main" =>
  role === null ? "agent" : "main";

// Single session-agent builder for every agent service runtime call (`wakeDue`, `tryRemind`, `main-session`):
// resolves standing rules (`rulesOf`, including `main`) in one place.

/** The names of the standing roles whose brief is Life's, not his: what their sessions are called until he names them. */
const ROLE_NAMES: Record<AgentRole, string> = {
  main: "Ask Life",
  siri: "Ask Life from Siri",
};

/** The main and Siri sessions' effort when neither he nor the agent service's settings set one: every runtime takes `low`. */
const MAIN_EFFORT = "low";

/** Turn `start.turnId`'s credential, refused unless it is this agent's on this assignment; none outside a turn. */
const turnGrantOf = (
  db: AgentService["db"],
  a: AgentRow,
  start: { assignmentId?: string; turnId?: number }
): TurnCredentialGrant | undefined => {
  if (start.turnId === undefined) {
    return undefined;
  }
  const grant = activeTurnCredentialOf(db, start.turnId);
  if (
    !grant ||
    grant.agentId !== a.id ||
    grant.assignmentId !== start.assignmentId
  ) {
    throw new PrePromptCancelled("turn credential unavailable");
  }
  return grant;
};

/** What starts a session: its assignment and cause, the session it resumes, and its turn. */
interface SessionStart {
  assignmentId?: string;
  at?: string;
  cause?: string;
  session: string | null;
  turnId?: number;
}

/**
 * What a session of `a` may do: the main session's is his in full, a reads-only role's always `reads` and only on a
 * turn's own credential, any other's its turn's, or full when he runs it himself.
 */
function powerOfSession(
  { role }: Pick<AgentRow, "role">,
  grant: TurnCredentialGrant | undefined
): AgentPower {
  if (isReadsOnlyRole(role)) {
    if (grant?.power !== "reads") {
      throw new PrePromptCancelled("a Siri session runs only on its own turn");
    }
    return "reads";
  }
  return role === "main" ? "full" : (grant?.power ?? "full");
}

/**
 * Builds the runtime `SessionAgent` for `a`: its agent tool server, working folder, title, model/effort, standing rules (`rulesOf`, including `main`), `readInForce`, read fresh, and the power its
 * turn's credential carries (`AgentPower`).
 */
export function sessionAgentFor(
  db: AgentService["db"],
  a: AgentRow,
  start: SessionStart = { session: a.session }
): SessionAgent {
  const model = modelOf(a);
  const since = requestedWorkSince();
  const isOtherWork =
    since !== undefined &&
    !a.role &&
    (Date.parse(a.created_at) < Date.parse(since) ||
      !isRegistrationAssignment(db, a.id, start.assignmentId));
  const profile = isOtherWork ? { ...a, brief: readWorkerBrief() } : a;
  const grant = turnGrantOf(db, a, start);
  return {
    ...model,
    ...(a.role === "main"
      ? {
          effort: model.effort ?? MAIN_EFFORT,
          isMainSession: true,
          ...(grant
            ? {
                hasTurnGrant: (): boolean =>
                  activeTurnCredentialOf(db, grant.turnId) === grant,
              }
            : {}),
        }
      : {}),
    ...(a.role === "siri" ? { effort: model.effort ?? MAIN_EFFORT } : {}),
    agentToolConnection: agentToolConnectionOf(
      a.id,
      grant?.key,
      grant?.traceId
    ),
    folder: a.folder,
    id: a.id,
    inForce: readInForce(standingStepOf(a.role)),
    // The turn's power, read as it was claimed (`readAssignmentPower`); a session he runs himself (no agent service turn: his Mac,
    // a main session's warm-up or compaction) is his own.
    power: powerOfSession(a, grant),
    // The Siri session's brief is all it holds: no agent tool contract, for it has no agent tool.
    rules: a.role === "siri" ? readSiriBrief() : rulesOf(profile, isOwnLife()),
    title: `${AGENT_TITLE}${a.name ?? (a.role ? ROLE_NAMES[a.role] : undefined) ?? (profile.brief.trim().split("\n")[0] ?? "").slice(0, 60)}`,
  };
}
