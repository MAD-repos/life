import type { AgentRow } from "../../agent-service-reads/agent-service-read";
import { agentSelectionOf } from "../../agent-service-reads/agent-service-read";
import { withReasoningOf } from "../../agent-service-reads/agent-choices";
import { isRegistrationAssignment } from "../../agent-service-reads/requested-work";
import type { AgentRole } from "../../core/agent-role";
import { sliceWellFormedOf } from "../../core/clip-words";
import { log } from "../../core/log";
import { errorOf } from "../../core/log-line";
import { isOwnLife } from "../../core/platform";
import { requestedWorkSince } from "../../core/settings";
import { readInForce } from "../../memory/ledger/instructions";
import {
  readMatterById,
  readMergedInto,
} from "../../memory/matters/matter-index-reads";
import { titleOfMatter } from "../../records/matter-event";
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

/** The longest matter title a worker's session title carries, in characters: past it, cut with "…". */
const MATTER_TITLE_MAX = 60;

/**
 * A session's title (the runtime tags it as Life's): a standing role's name, else the worker's name (or "Worker"),
 * followed for a worker by `matterTitle`, the title of the matter its turn works on, trimmed to `MATTER_TITLE_MAX`. Pure.
 */
export function sessionTitleOf(
  a: Pick<AgentRow, "name" | "role">,
  matterTitle?: string
): string {
  const base = a.name ?? (a.role ? ROLE_NAMES[a.role] : undefined) ?? "Worker";
  const matter = matterTitle?.replace(/\s+/g, " ").trim();
  if (a.role || !matter) {
    return base;
  }
  const cut =
    matter.length > MATTER_TITLE_MAX
      ? `${sliceWellFormedOf(matter, MATTER_TITLE_MAX - 1).trimEnd()}…`
      : matter;
  return `${base} · ${cut}`;
}

/** Matter `id`'s current title in Life's matter record, its merges followed; none when absent. */
const readMatterTitle = (id: string): string | undefined => {
  const m = readMatterById(readMergedInto()(id));
  return m ? titleOfMatter(m) : undefined;
};

/**
 * The title of the matter assignment `assignmentId` works on, from Life's own matter record (never a brief or an
 * event's words); none without an assignment or a matter. Best effort: a failed read is logged and answers none.
 */
export function readAssignmentMatterTitle(
  db: AgentService["db"],
  assignmentId: string | undefined,
  readTitle: (matterId: string) => string | undefined = readMatterTitle
): string | undefined {
  if (assignmentId === undefined) {
    return undefined;
  }
  try {
    const row = db
      .query<{ matter_id: string | null }, [string]>(
        "select matter_id from assignment where id = ?"
      )
      .get(assignmentId);
    return row?.matter_id ? readTitle(row.matter_id) : undefined;
  } catch (error) {
    log("agent-service.turn", {
      assignment: assignmentId,
      what: "matter_title_unread",
      ...errorOf(error),
    });
    return undefined;
  }
}

/** The reasoning the main and Siri sessions run at when nothing he set names one (`withReasoningOf`). */
const QUICK_REASONING = "low";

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
 * turn's own credential, any other's its turn's (defaulting to `full` when no turn is claimed, as in `keepMainSession`).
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
 * Builds the runtime `SessionAgent` for `a`: its agent tool server, working folder, title, selection, standing rules (`rulesOf`, including `main`), `readInForce`, read fresh, and the power its
 * turn's credential carries (`AgentPower`).
 */
export function sessionAgentFor(
  db: AgentService["db"],
  a: AgentRow,
  start: SessionStart = { session: a.session }
): SessionAgent {
  const own = agentSelectionOf(a);
  const isQuick = a.role === "main" || a.role === "siri";
  // The main and Siri sessions stay quick: `low` reasoning when nothing he set names one and T3 offers it.
  const selection = isQuick ? withReasoningOf(own, QUICK_REASONING) : own;
  const effort = own.options?.find((o) => typeof o.value === "string");
  const since = requestedWorkSince();
  const isOtherWork =
    since !== undefined &&
    !a.role &&
    (Date.parse(a.created_at) < Date.parse(since) ||
      !isRegistrationAssignment(db, a.id, start.assignmentId));
  const profile = isOtherWork ? { ...a, brief: readWorkerBrief() } : a;
  const grant = turnGrantOf(db, a, start);
  return {
    // The runtime's seam until it takes `selection` alone: the same quick default, whatever T3 last listed.
    effort:
      typeof effort?.value === "string"
        ? effort.value
        : isQuick
          ? QUICK_REASONING
          : null,
    model: selection.model,
    selection,
    ...(a.role === "main"
      ? {
          isMainSession: true,
          ...(grant
            ? {
                hasTurnGrant: (): boolean =>
                  activeTurnCredentialOf(db, grant.turnId) === grant,
              }
            : {}),
        }
      : {}),
    agentToolConnection: agentToolConnectionOf(
      a.id,
      grant?.key,
      grant?.traceId
    ),
    folder: a.folder,
    id: a.id,
    inForce: readInForce(standingStepOf(a.role)),
    // The turn's power, read as it was claimed (`readAssignmentPower`); a keep call has no turn grant and arms no tools.
    power: powerOfSession(a, grant),
    // The Siri session's brief is all it holds: no agent tool contract, for it has no agent tool.
    rules: a.role === "siri" ? readSiriBrief() : rulesOf(profile, isOwnLife()),
    title: sessionTitleOf(
      a,
      a.role ? undefined : readAssignmentMatterTitle(db, start.assignmentId)
    ),
  };
}
