import { AGENT_SERVICE_ID, RULES_HEADING } from "../../../core/life-names";
import { WINDOWS } from "../../../core/platform";
import { TRACE_HEADER } from "../../../core/trace";
import { CODEX_AGENT_OFF, CODEX_OFF } from "../../../models/runtime-auth";
import { hostReadsOf } from "../connector-reads";
import type { Agent } from "../contract";
import { AGENT_CONTEXT_TOKENS, READS_SERVER } from "../contract";
/** A second Life uses its own CODEX_HOME, without personal config, project docs, skills, extra features or web search. */
export const SECOND_LIFE_CODEX = {
  features: Object.fromEntries(
    [...CODEX_OFF, ...CODEX_AGENT_OFF].map((f) => [f, false])
  ),
  project_doc_max_bytes: 0,
  skills: { bundled: { enabled: false }, include_instructions: false },
  web_search: "disabled",
};

/**
 * The main session's Codex on his own Life, kept small like Claude's (`MAIN_SESSION_TOOLS`, `settingSources: []`):
 * no personal instructions, plugins, apps, project docs, skills or MCP servers. Keep the guard, shell and web.
 */
export const MAIN_SESSION_CODEX = {
  features: Object.fromEntries(
    CODEX_OFF.filter((f) => f !== "hooks").map((f) => [f, false])
  ),
  project_doc_max_bytes: 0,
  skills: { bundled: { enabled: false }, include_instructions: false },
};

/** Agent `a`'s thread params on the shared server: its agent tool server, model, folder, rules, and its tools' agent. */
export function codexThreadParamsOf(
  a: Agent,
  isOwn: boolean,
  isWindows = WINDOWS,
  hasExternalTools = false
) {
  const reads = hostReadsOf(a, isOwn);
  const isSlim = isOwn && a.isMainSession === true;
  const traceHeaders = a.agentToolConnection.traceId
    ? { [TRACE_HEADER]: a.agentToolConnection.traceId }
    : {};
  const mcpServers: Record<string, unknown> = {
    [AGENT_SERVICE_ID]: {
      http_headers: {
        Authorization: `Bearer ${a.agentToolConnection.key}`,
        ...traceHeaders,
      },
      url: a.agentToolConnection.url,
    },
    ...(reads
      ? {
          [READS_SERVER]: {
            http_headers: {
              Authorization: `Bearer ${reads.key}`,
              ...traceHeaders,
            },
            url: reads.url,
          },
        }
      : {}),
  };
  // `LIFE_AGENT_SERVICE_AGENT`: the resource sample sums every tool the thread runs under its agent (`agentPidsOf`).
  const agentEnv = { set: { LIFE_AGENT_SERVICE_AGENT: a.id } };
  const config: Record<string, unknown> = {
    ...(isOwn
      ? {
          shell_environment_policy: {
            ignore_default_excludes: true,
            inherit: "all",
            ...agentEnv,
          },
        }
      : {
          ...SECOND_LIFE_CODEX,
          ...(isWindows ? { windows: { sandbox: "unelevated" } } : {}),
          shell_environment_policy: agentEnv,
        }),
    ...(isSlim ? MAIN_SESSION_CODEX : {}),
    ...(hasExternalTools ? {} : { mcp_servers: mcpServers }),
    // The thread compacts past an agent's window (Codex's own: near its model's, 500k on Sol).
    model_auto_compact_token_limit: AGENT_CONTEXT_TOKENS,
    // A thinking model shows an open reasoning item, so the silent-model timer never cuts it (`SILENT_CODEX_MS`).
    model_reasoning_summary: "auto",
    ...(a.model === null ? {} : { model: a.model }),
    ...(a.effort === null ? {} : { model_reasoning_effort: a.effort }),
  };
  const threadParams: Record<string, unknown> = {
    approvalPolicy: isOwn ? "never" : "on-request",
    config,
    cwd: a.folder,
    sandbox: isOwn ? "danger-full-access" : "workspace-write",
    ...(a.model === null ? {} : { model: a.model }),
    ...(a.rules !== undefined && a.rules.length > 0
      ? { developerInstructions: `${RULES_HEADING}\n\n${a.rules}` }
      : {}),
  };
  return threadParams;
}
