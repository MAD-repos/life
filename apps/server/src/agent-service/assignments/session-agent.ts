import { AGENT_TITLE } from "../../../../claude-plugin/agent-tool-wire";
import type { AgentRow } from "../../agent-service-reads/agent-service-read";
import {
  AGENT_SERVICE_RUN,
  assignmentOf,
  modelOf,
} from "../../agent-service-reads/agent-service-read";
import { isRegistrationAssignment } from "../../agent-service-reads/requested-work";
import type { AgentRole } from "../../core/agent-role";
import { clock } from "../../core/clock";
import { isOwnLife } from "../../core/platform";
import { requestedWorkSince } from "../../core/settings";
import { MAIN_QUESTION } from "../../events/events";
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

// Single session-agent builder for every agent service runtime call (`wakeDue`, `tryRemind`, `continueOnMac`, `main-session`):
// resolves sticky routing speed and standing rules (`rulesOf`, including `main`) in one place.

const now = () => clock().toISOString();

/** The names of the standing roles whose brief is Life's, not his: what their sessions are called until he names them. */
const ROLE_NAMES: Record<AgentRole, string> = {
  main: "Ask Life",
  siri: "Ask Life from Siri",
};

/** The main and Siri sessions' effort when neither he nor the agent service's settings set one: every runtime takes `low`. */
const MAIN_EFFORT = "low";

/** Whether a session started by this turn is interactive (Ask Life, user-initiated agent/matter, card answer, main question, or work handed from Ask Life). */
function isInteractiveStart(
  db: AgentService["db"],
  a: Pick<AgentRow, "role">,
  start: { assignmentId: string; at: string; cause: string }
) {
  if (
    a.role !== null ||
    start.cause === MAIN_QUESTION ||
    start.cause === "answer"
  ) {
    return true;
  }
  const handed = db
    .query<{ n: number }, [string, string]>(
      "select 1 as n from handed_work where assignment_id = ? and handed_at <= ? limit 1"
    )
    .get(start.assignmentId, start.at);
  if (handed) {
    return true;
  }
  return (
    a.role === null &&
    assignmentOf(db, start.assignmentId)?.opened_by === "owner"
  );
}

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

/**
 * The OpenRouter/pi routing speed for a session (`fast` for interactive & follow-throughs, `cheap` for background),
 * sticky to what started that session so a session never switches hosts mid-task (#1931).
 */
export function sessionSpeedOf(
  db: AgentService["db"],
  a: Pick<AgentRow, "id" | "role">,
  start: {
    assignmentId?: string;
    at?: string;
    cause?: string;
    session: string | null;
  }
): "cheap" | "fast" {
  if (a.role !== null) {
    return "fast";
  }
  if (start.session) {
    const first = db
      .query<
        { assignment_id: string; cause: string; started_at: string },
        [string, string]
      >(
        `select assignment_id, cause, started_at from turn where agent_id = ? and session = ? and ${AGENT_SERVICE_RUN} order by id limit 1`
      )
      .get(a.id, start.session);
    if (first) {
      return isInteractiveStart(db, a, {
        assignmentId: first.assignment_id,
        at: first.started_at,
        cause: first.cause,
      })
        ? "fast"
        : "cheap";
    }
  }
  if (start.assignmentId && start.cause) {
    return isInteractiveStart(db, a, {
      assignmentId: start.assignmentId,
      at: start.at ?? now(),
      cause: start.cause,
    })
      ? "fast"
      : "cheap";
  }
  return "cheap";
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
 * Builds the runtime `SessionAgent` for `a`: its agent tool server, working folder, title, model/effort, sticky routing
 * speed (`sessionSpeedOf`), standing rules (`rulesOf`, including `main`), `readInForce`, read fresh, and the power its
 * turn's credential carries (`AgentPower`).
 */
export function sessionAgentFor(
  db: AgentService["db"],
  a: AgentRow,
  start: Parameters<typeof sessionSpeedOf>[2] & {
    subjectKey?: string;
    turnId?: number;
  } = { session: a.session }
): SessionAgent {
  const model = modelOf(a);
  const since = requestedWorkSince();
  const isOtherWork =
    since !== undefined &&
    !a.role &&
    (Date.parse(a.created_at) < Date.parse(since) ||
      !isRegistrationAssignment(db, a.id, start.assignmentId));
  const profile = isOtherWork ? { ...a, brief: readWorkerBrief() } : a;
  const routeSpeed = sessionSpeedOf(db, a, start);
  const grant = turnGrantOf(db, a, start);
  const { subjectKey } = start;
  return {
    ...model,
    routeSpeed,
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
          routeSpeed: "fast" as const,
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
    ...(subjectKey ? { subjectKey } : {}),
    title: `${AGENT_TITLE}${a.name ?? (a.role ? ROLE_NAMES[a.role] : undefined) ?? (profile.brief.trim().split("\n")[0] ?? "").slice(0, 60)}`,
  };
}
