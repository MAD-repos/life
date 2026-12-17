import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AssignmentRow } from "../../agent-service-reads/agent-service-read";
import {
  agentOf,
  assignmentOf,
  currentAssignmentOf,
  openAssignmentsOf,
  openTurn,
  turnOf,
} from "../../agent-service-reads/agent-service-read";
import { notDone, Refused } from "../../core/refused";
import { buildServer } from "../../host/http/mcp";
import { lifeServerOf, saysOf, tool } from "../../host/http/mcp-tool";
import type {
  AgentToolRole,
  SharedWrite,
} from "../../host/http/tools/shared-write";
import { ANY_TURN, inputAt } from "../../host/http/tools/shared-write";
import { SHARED_WRITES } from "../../host/http/tools/shared-writes";
import { BLOCKS, blockGuideOf } from "../../wire/answer-blocks";
import { pendingOwnerRequestsOf } from "../owner-requests/owner-request-asks";
import { isReadingViaAgentTools } from "../runtimes/connector-reads";
import type { TurnCredentialGrant } from "../runtimes/session-tool-credentials";
import type { AgentService } from "../store/agent-service-writes";
import { agentToolCallerOf } from "./agent-tool-caller";
import { mainSessionToolsOf } from "./main-session-tools";
import { outsideWorkToolsOf } from "./outside-work-tools";
import type { RegisteredAgentTool } from "./registered-agent-tool";
import { agentToolRoleOf } from "./registered-agent-tool";
import { refuseAgentToolCall } from "./turn-refusal";
import { workToolsOf } from "./work-tools";

// The agent tool server's MCP tool surface (`agent-tool-server.ts` serves it on `/mcp/<agt_…>`): an agent's own work (`work-tools.ts`), the
// main session's (`main-session-tools.ts`), outside work (`outside-work-tools.ts`), and the writes the connector shares
// (`SHARED_WRITES`), each shown as its role line then the connector's line, its tool page served beside the agent tool server
// (`readsServerOf`), or then its whole text to an agent with no reads there (`sharedWithAgentTools`). Each agent's tool server lists
// only the tools of its role (`allowedAgentRoles`, `agentToolRoleOf`); each tool's run gets its caller (`agentToolCallerOf`).

/** His words, as the agent tool server finds them in his ask: the main session's `said`. */
const HIS_WORDS =
  "on his words (`said`, his own words from this or a recent ask)";

/**
 * A shared write's first line through the agent tool server, by the roles whose agent tool server lists it (`allowedAgentRoles`): who may call it, on whose
 * words; none for one a worker may call too (`submit_request_for_owner`).
 */
function roleLineOf(roles: readonly AgentToolRole[]) {
  if (roles.includes("worker") || !roles.includes("main")) {
    return "";
  }
  return `The main session only, ${HIS_WORDS}: `;
}

/**
 * The connector's reads agent `id` gets beside its agent tool server (`/reads/<agt_…>`): `buildServer("reads")`, with the tool
 * pages of the shared writes its role holds (its turn's, `grant`), which its agent tool server points to (`sharedWithAgentTools`).
 */
export function readsServerOf(
  agentService: AgentService,
  id: string,
  grant?: TurnCredentialGrant
) {
  const server = buildServer("reads");
  const role = agentToolRoleOf(agentOf(agentService.db, id), grant?.power);
  if (role === "main") {
    server.pages.set(
      "answer_blocks",
      Object.entries(BLOCKS)
        .map(([kind, block]) => blockGuideOf(kind, block))
        .join("\n")
    );
  }
  const allowed = SHARED_WRITES.filter(
    (w) => w.allowedAgentRoles.includes(role) && w.isOffered?.() !== false
  );
  for (const w of allowed) {
    const [, page] = saysOf(w.says);
    if (page !== undefined && page.length > 0) {
      server.pages.set(w.name, page);
    }
  }
  return server;
}

const NO_TURN =
  "The agent service is not running your turn: he wrote in your session himself (the Life plugin provides your tools there, its tools named `mcp__life__<tool>`). Your tools act on the assignment you name with `assignment`, or on your one open assignment.";

/** One open assignment as a line: its id, its matter, its wait and its open card. */
const assignmentLineOf = (agentService: AgentService, s: AssignmentRow) =>
  `- \`${s.id}\`: ${s.matter_id ? `matter ${s.matter_id}` : "your own"}; waits until ${s.wait_until ?? "nothing"} (${s.wait_reason ?? "no reason"}); open cards: ${
    pendingOwnerRequestsOf(agentService.db, s)
      .map((d) => d.id)
      .join(", ") || "none"
  }`;

const grantedAssignmentOf = (
  agentService: AgentService,
  id: string,
  grant: TurnCredentialGrant,
  named?: string
): { s: AssignmentRow; turn: ReturnType<typeof turnOf> & object } => {
  const turn = turnOf(agentService.db, grant.turnId);
  const s = assignmentOf(agentService.db, grant.assignmentId);
  const isValid =
    turn !== null &&
    turn.ended_at === null &&
    turn.agent_id === id &&
    s !== null &&
    s.closed_at === null &&
    (s.matter_id ?? undefined) === (grant.subjectId ?? undefined);
  if (!(isValid && turn && s)) {
    throw notDone("this turn's authority has ended.");
  }
  if (named && named !== s.id) {
    throw notDone(`this agent service turn is on ${turn.assignment_id}.`);
  }
  return { s, turn };
};

const pickManualAssignment = (
  agentService: AgentService,
  id: string,
  state: {
    hasActiveTurn: boolean;
    named?: string;
    open: readonly AssignmentRow[];
  }
): AssignmentRow | null | undefined => {
  if (state.named) {
    return state.open.find((x) => x.id === state.named);
  }
  if (state.open.length === 1) {
    const [only] = state.open;
    return only;
  }
  return state.open.length === 0 && !state.hasActiveTurn
    ? currentAssignmentOf(agentService.db, id)
    : undefined;
};

const manualRefusalReason = (
  activeTurn: ReturnType<typeof openTurn>,
  openCount: number,
  named?: string
): string => {
  if (activeTurn && openCount === 0) {
    return `a managed turn is running on ${activeTurn.assignment_id}; manual session calls cannot inherit managed-turn authority`;
  }
  return named
    ? `${named} is not one of your open assignments`
    : "You hold several: name one";
};

const manualAssignmentOf = (
  agentService: AgentService,
  id: string,
  named?: string
): { s: AssignmentRow; turn: undefined } => {
  const activeTurn = openTurn(agentService.db, id);
  if (activeTurn && named === activeTurn.assignment_id) {
    throw notDone(
      `assignment ${activeTurn.assignment_id} is running a managed turn; manual session calls cannot inherit managed-turn authority.`
    );
  }
  const open = openAssignmentsOf(agentService.db, id).filter(
    (x) => !activeTurn || x.id !== activeTurn.assignment_id
  );
  const s = pickManualAssignment(agentService, id, {
    hasActiveTurn: Boolean(activeTurn),
    named,
    open,
  });
  if (!s) {
    const why = manualRefusalReason(activeTurn, open.length, named);
    throw new Refused(
      "not_done",
      `${NO_TURN} ${why}:\n${open.map((x) => assignmentLineOf(agentService, x)).join("\n")}`
    );
  }
  return { s, turn: undefined };
};

/**
 * The assignment a call acts on:
 * - For a turn-scoped credential (`grant`), strictly the granted `(turnId, assignmentId, subjectId)`.
 * - For a manual owner-opened Mac session (no `grant`), kept strictly separate from managed-turn authority.
 */
const assignmentOfCall = (
  agentService: AgentService,
  id: string,
  named?: string,
  grant?: TurnCredentialGrant
): { s: AssignmentRow; turn: ReturnType<typeof openTurn> | undefined } =>
  grant
    ? grantedAssignmentOf(agentService, id, grant, named)
    : manualAssignmentOf(agentService, id, named);

/** An agent service act's answer, or its refusal (`{ error }`) thrown as the agent tool server's: its words unchanged. */
const refusedOrAnswerOf = <T>(r: T): T => {
  if (typeof r === "object" && r !== null && "error" in r) {
    const why = r.error;
    throw new Refused(
      "not_done",
      typeof why === "string" ? why : JSON.stringify(why)
    );
  }
  return r;
};

const ASSIGNMENT = z
  .string()
  .optional()
  .describe(
    "Only outside an agent service turn (he wrote in your session himself): which of your open assignments this is on; with one open, leave it out."
  );
const AGENT_TOOL_INPUTS = new Map<string, z.ZodObject>();

/**
 * Registered agent tool `name`'s input with `assignment`, made on its first server and reused (`compiledToolOf` then compiles it
 * once): the agent tool server's definitions are made per request, but a name's input never changes (ponytail: keyed by name, as
 * each registered agent tool's input is fixed by its definition; a per-agent input would need its own key).
 */
const agentToolInputOf = (name: string, input: z.ZodObject): z.ZodObject => {
  const known =
    AGENT_TOOL_INPUTS.get(name) ?? input.extend({ assignment: ASSIGNMENT });
  AGENT_TOOL_INPUTS.set(name, known);
  return known;
};

/**
 * Agent `id`'s tool server: the tools of its role (`agentToolRoleOf`, its turn's power from `grant`), registered as the connector's are (`tool()`), each refused
 * unless the agent is active (`read_agent_turn_context` aside), and each acting on the assignment its call is on
 * (`assignmentOfCall`): its agent service turn's, or, outside one, the one named.
 */
export function registeredAgentToolServer(
  agentService: AgentService,
  id: string,
  grant?: TurnCredentialGrant
) {
  const server = lifeServerOf(
    "registered-agent-tools",
    // Declared here, not by the first tool: a role with none (the Siri session's) still answers an empty list.
    new McpServer(
      { name: "agent_service", version: "1" },
      { capabilities: { tools: {} } }
    )
  );
  // A turn of read-only power gets the reader's tools alone, whatever its runtime let through (`AgentPower`).
  const role = agentToolRoleOf(agentOf(agentService.db, id), grant?.power);
  const agentTool = ({
    allowedAgentRoles,
    run,
    turnRules = ANY_TURN,
    ...def
  }: RegisteredAgentTool<z.ZodObject>) =>
    allowedAgentRoles.includes(role) &&
    tool(server, {
      ...def,
      input: agentToolInputOf(def.name, def.input),
      run: async ({ assignment, ...args }, call) => {
        const a = agentOf(agentService.db, id);
        if (!turnRules.whileInactive && a?.status !== "active") {
          throw notDone(`${id} is not active.`);
        }
        const at = assignmentOfCall(
          agentService,
          id,
          typeof assignment === "string" ? assignment : undefined,
          grant
        );
        refuseAgentToolCall(agentService, turnRules, args, at.turn, a, at.s);
        const r = await run(
          args,
          at.s,
          at.turn,
          agentToolCallerOf(agentService, a, at.s, at.turn, call)
        );
        const done = refusedOrAnswerOf(r) ?? "Done.";
        return turnRules.notesOffTurn && !at.turn
          ? `${NO_TURN}\n\n${done}`
          : done;
      },
    });
  const hasReads = isReadingViaAgentTools(role === "main" || role === "reader");
  /**
   * A write the connector shares (`SharedWrite`), a `write` as every tool here but a read: its role line, then the
   * connector's line and its tool page (opened from the reads beside the agent tool server, `readsServerOf`), or, to an agent
   * with no reads there, its whole text.
   */
  const sharedWithAgentTools = (w: SharedWrite<z.ZodObject>) => {
    const roleLine = roleLineOf(w.allowedAgentRoles);
    const [line, page] = saysOf(w.says);
    return agentTool({
      access: "write",
      allowedAgentRoles: w.allowedAgentRoles,
      input: inputAt(w.input, w.agentTool),
      isOffered: w.isOffered,
      name: w.name,
      run: (args, _s, _turn, caller) => w.run(args, caller),
      says:
        hasReads && page
          ? [`${roleLine}${line}`, page]
          : `${roleLine}${page ?? line}`,
      turnRules: w.turnRules,
    });
  };
  for (const t of [
    ...workToolsOf(agentService, id),
    ...mainSessionToolsOf(agentService),
    ...outsideWorkToolsOf(agentService, id),
  ]) {
    agentTool(t);
  }
  for (const w of SHARED_WRITES) {
    sharedWithAgentTools(w);
  }
  return server;
}
