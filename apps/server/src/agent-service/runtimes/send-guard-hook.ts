import { recordAgentAct } from "../../core/agent-acts";
import { agentActOf, SEND_FACTS_ENV, sendRefusalOf } from "./send-guard";
import {
  AGENT_TOOL_PREFIX,
  CONNECTOR_TOOL,
  OUTSIDE_NOTICE,
} from "./tool-results";

// The send guard's hook (`SEND_GUARD_HOOK`): reads the tool call on stdin and the row's facts from `SEND_FACTS_ENV`;
// exits 2 with the refusal on stderr, which the runtime shows the agent. Any failure refuses (fails closed). Kept apart
// from Life's command line so a tool call waits for this file alone (`scripts/packaging/helper.ts` bundles it).
// Run again after the call (`PostToolUse`), it never fails it: it records the call as an agent's act
// (`core/agent-acts.ts`) under its runtime's own session id (the T3 runtime notes its thread, `native_session`), once it
// ran, never when it was asked; and gives a shell's or an MCP
// server's result but the agent tool server's `OUTSIDE_NOTICE` beside it (`tool-results.ts`). The connector's reads
// come wrapped from their source: none. The embedded T3's Codex runs it as both hooks (`codexHookArgsOf`,
// `runtimes/t3/t3-codex-home.ts`).

/** A result the notice goes beside: a shell's or an MCP server's, never the agent tool server's or the connector's. */
const OUTSIDE_RESULT = /^(Bash|PowerShell|powershell|mcp__.*)$/;
const NOTICE = JSON.stringify({
  hookSpecificOutput: {
    additionalContext: OUTSIDE_NOTICE,
    hookEventName: "PostToolUse",
  },
});

/** Records the call that ran as an agent's act; never fails it (it already ran). */
const recordRan = (
  call: Parameters<typeof agentActOf>[0] & { session_id?: unknown }
) => {
  const act = agentActOf(call);
  if (act && typeof call.session_id === "string") {
    recordAgentAct({ ...act, session: call.session_id });
  }
};

try {
  const call = JSON.parse(await Bun.stdin.text());
  if (call.hook_event_name === "PostToolUse") {
    try {
      recordRan(call);
    } catch {
      // It already ran: a record that fails never fails the call.
    }
    const tool = String(call.tool_name);
    if (
      OUTSIDE_RESULT.test(tool) &&
      !(tool.startsWith(AGENT_TOOL_PREFIX) || tool.startsWith(CONNECTOR_TOOL))
    ) {
      process.stdout.write(NOTICE);
    }
    process.exit(0);
  }
  const why = sendRefusalOf(
    { ...call, isHelper: call.agent_id !== undefined },
    JSON.parse(process.env[SEND_FACTS_ENV] ?? "")
  );
  if (why !== undefined) {
    console.error(why);
    process.exit(2);
  }
} catch (e) {
  console.error(`Life's send guard failed, so this call is refused: ${e}`);
  process.exit(2);
}
