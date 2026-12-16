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
import type { Agent as SessionAgent } from "../runtimes/contract";
import { PrePromptCancelled } from "../runtimes/contract";
import {
  activeTurnCredentialOf,
  agentToolConnectionOf,
} from "../runtimes/session-tool-credentials";
import type { AgentService } from "../store/agent-service-writes";
import { rulesOf } from "./agent-packet";
import { readWorkerBrief } from "./role-agents";

// Single session-agent builder for every agent service runtime call (`wakeDue`, `tryRemind`, `continueOnMac`, `main-session`):
// resolves sticky routing speed and standing rules (`rulesOf`, including `main`) in one place.

const now = () => clock().toISOString();

/** The names of the standing roles whose brief is Life's, not his: what their sessions are called until he names them. */
const ROLE_NAMES: Record<AgentRole, string> = {
  main: "Ask Life",
};

/** The main session's effort when neither he nor the agent service's settings set one: every runtime takes `low`. */
const MAIN_EFFORT = "low";

/** Whether a session started by this turn is interactive (Ask Life, user-initiated agent/matter, card answer, main question, or work handed from Ask Life). */
function isInteractiveStart(
  db: AgentService["db"],
  a: Pick<AgentRow, "role">,
  start: { assignmentId: string; at: string; cause: string }
) {
  if (
    a.role === "main" ||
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
  if (a.role === "main") {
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

/** Standing rules pinned for agent `a` on assignment `assignmentId` (`rulesOf`, using the worker brief on other work in requests-only mode). */
export const sessionRulesOf = (
  db: AgentService["db"],
  a: Pick<AgentRow, "brief" | "created_at" | "id" | "role">,
  assignmentId?: string
): string => {
  const since = requestedWorkSince();
  const isOtherWork =
    since !== undefined &&
    !a.role &&
    (Date.parse(a.created_at) < Date.parse(since) ||
      !isRegistrationAssignment(db, a.id, assignmentId));
  const profile = isOtherWork ? { ...a, brief: readWorkerBrief() } : a;
  return rulesOf(profile, isOwnLife());
};

/**
 * Builds the runtime `SessionAgent` for `a`: its agent tool server, working folder, title, model/effort, sticky routing
 * speed (`sessionSpeedOf`), standing rules (`rulesOf`, including `main`), and `readInForce`, read fresh.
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
  const grant =
    start.turnId === undefined
      ? undefined
      : activeTurnCredentialOf(db, start.turnId);
  if (
    start.turnId !== undefined &&
    (!grant ||
      grant.agentId !== a.id ||
      grant.assignmentId !== start.assignmentId)
  ) {
    throw new PrePromptCancelled("turn credential unavailable");
  }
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
    agentToolConnection: agentToolConnectionOf(a.id, grant?.key),
    folder: a.folder,
    id: a.id,
    inForce: readInForce(),
    rules: sessionRulesOf(db, a, start.assignmentId),
    ...(subjectKey ? { subjectKey } : {}),
    title: `${AGENT_TITLE}${a.name ?? (a.role ? ROLE_NAMES[a.role] : undefined) ?? (profile.brief.trim().split("\n")[0] ?? "").slice(0, 60)}`,
  };
}
