import { McpServer } from "@modelcontextprotocol/server";
import type { z } from "zod";
import type { AssignmentRow } from "../../agent-service-reads/agent-service-read";
import {
  agentOf,
  assignmentOf,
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

/** The assignment a managed-turn call acts on: strictly the granted `(turnId, assignmentId, subjectId)`. */
const grantedAssignmentOf = (
  agentService: AgentService,
  id: string,
  grant: TurnCredentialGrant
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
  return { s, turn };
};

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

const AGENT_TOOL_INPUTS = new Map<string, z.ZodObject>();

/**
 * Registered agent tool `name`'s input, cached on its first server and reused (`compiledToolOf` then compiles it once):
 * the agent tool server's definitions are built per request, while each tool's input shape is fixed by its name.
 */
const agentToolInputOf = (name: string, input: z.ZodObject): z.ZodObject => {
  const known = AGENT_TOOL_INPUTS.get(name) ?? input;
  AGENT_TOOL_INPUTS.set(name, known);
  return known;
};

/**
 * Agent `id`'s tool server: the tools of its role (`agentToolRoleOf`, its turn's power from `grant`), registered as the connector's are (`tool()`), each refused
 * unless the agent is active (`read_agent_turn_context` aside), and each acting strictly on its managed turn's granted assignment (`grantedAssignmentOf`).
 */
export function registeredAgentToolServer(
  agentService: AgentService,
  id: string,
  grant: TurnCredentialGrant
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
  const role = agentToolRoleOf(agentOf(agentService.db, id), grant.power);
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
      run: async (args, call) => {
        const a = agentOf(agentService.db, id);
        if (!turnRules.whileInactive && a?.status !== "active") {
          throw notDone(`${id} is not active.`);
        }
        const at = grantedAssignmentOf(agentService, id, grant);
        refuseAgentToolCall(agentService, turnRules, args, at.turn, a, at.s);
        const r = await run(
          args,
          at.s,
          at.turn,
          agentToolCallerOf(agentService, a, at.s, at.turn, call)
        );
        return refusedOrAnswerOf(r) ?? "Done.";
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
