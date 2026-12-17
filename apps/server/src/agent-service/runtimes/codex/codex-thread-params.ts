import { AGENT_SERVICE_ID, RULES_HEADING } from "../../../core/life-names";
import { WINDOWS } from "../../../core/platform";
import { TRACE_HEADER } from "../../../core/trace";
import { CODEX_AGENT_OFF, CODEX_OFF } from "../../../models/runtime-auth";
import { hostReadsOf } from "../connector-reads";
import type { Agent } from "../contract";
import { AGENT_CONTEXT_TOKENS, isFullSession, READS_SERVER } from "../contract";
import type { OwnerTools } from "./codex-owner-tools";
import { readOwnerTools } from "./codex-owner-tools";

/**
 * A thread's approvals and sandbox, by its power (`isFull`, `isFullSession`) and its Life (`isOwn`): his own in full; a
 * read-only turn of his Life read-only, every approval declined by its server; a second Life's in its workspace.
 */
const accessOf = (
  isFull: boolean,
  isOwn: boolean
): { approvalPolicy: string; sandbox: string } => {
  if (isFull) {
    return { approvalPolicy: "never", sandbox: "danger-full-access" };
  }
  return {
    approvalPolicy: "on-request",
    sandbox: isOwn ? "read-only" : "workspace-write",
  };
};

/**
 * Agent `a`'s tool servers: the agent tool server, and Life's reads when it has them. On a read-only turn the first is
 * approved whole: Codex asks before a tool marked as writing and the readers' server declines every ask, so without it
 * such a turn could never finish, wait or save its notes. That server lists a reader's tools only.
 */
function mcpServersOf(
  a: Agent,
  reads: ReturnType<typeof hostReadsOf>
): Record<string, unknown> {
  const traceHeaders = a.agentToolConnection.traceId
    ? { [TRACE_HEADER]: a.agentToolConnection.traceId }
    : {};
  return {
    [AGENT_SERVICE_ID]: {
      ...(a.power === "reads"
        ? { default_tools_approval_mode: "approve" }
        : {}),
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
}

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
 * A read-only turn's Codex on his own Life (`AgentPower` `reads`), on its own server and config home (`readerCodexHome`):
 * a second Life's shape, without an image viewer either, so its tool servers are all it has.
 */
export const READER_CODEX: Record<string, unknown> = {
  ...SECOND_LIFE_CODEX,
  features: Object.fromEntries(
    [...CODEX_OFF, ...CODEX_AGENT_OFF, "view_image"].map((f) => [f, false])
  ),
};

/** Native project instructions, skills and helpers. Plugin hooks, account apps
 * and independent memory stores stay outside the per-turn Life credential boundary. */
export const MAIN_SESSION_CODEX = {
  features: { apps: false, memories: false, plugins: false },
};

/** Agent `a`'s thread params on the shared server: its agent tool server, model, folder, rules, and its tools' agent. */
export function codexThreadParamsOf(
  a: Agent,
  isOwn: boolean,
  isWindows = WINDOWS,
  hasExternalTools = false,
  owner: OwnerTools = {}
) {
  const reads = hostReadsOf(a, isOwn);
  const isFull = isFullSession(a, isOwn);
  const isMain = isFull && a.isMainSession === true;
  const personal = isMain ? owner : {};
  const servers = hasExternalTools
    ? personal.servers
    : { ...personal.servers, ...mcpServersOf(a, reads) };
  // `LIFE_AGENT_SERVICE_AGENT`: the resource sample sums every tool the thread runs under its agent (`agentPidsOf`).
  const agentEnv = { set: { LIFE_AGENT_SERVICE_AGENT: a.id } };
  const config: Record<string, unknown> = {
    ...(isFull
      ? {
          shell_environment_policy: {
            ignore_default_excludes: true,
            inherit: "all",
            ...agentEnv,
          },
        }
      : {
          ...(isOwn ? READER_CODEX : SECOND_LIFE_CODEX),
          ...(isWindows ? { windows: { sandbox: "unelevated" } } : {}),
          shell_environment_policy: agentEnv,
        }),
    ...(isMain ? MAIN_SESSION_CODEX : {}),
    ...(personal.skills ? { skills: personal.skills } : {}),
    ...(servers ? { mcp_servers: servers } : {}),
    // A worker's thread compacts past an agent's window; the main session's as Codex does by itself (near its model's).
    ...(isMain ? {} : { model_auto_compact_token_limit: AGENT_CONTEXT_TOKENS }),
    // A thinking model shows an open reasoning item, so the silent-model timer never cuts it (`SILENT_CODEX_MS`).
    model_reasoning_summary: "auto",
    ...(a.model === null ? {} : { model: a.model }),
    ...(a.effort === null ? {} : { model_reasoning_effort: a.effort }),
  };
  const threadParams = {
    ...accessOf(isFull, isOwn),
    config,
    cwd: a.folder,
    ...(a.model === null ? {} : { model: a.model }),
    ...(a.rules !== undefined && a.rules.length > 0
      ? { developerInstructions: `${RULES_HEADING}\n\n${a.rules}` }
      : {}),
  };
  return threadParams;
}

export const readCodexThreadParams: (
  a: Agent,
  isOwn: boolean,
  isWindows: boolean,
  hasExternalTools: boolean
) => Promise<ReturnType<typeof codexThreadParamsOf>> = async (
  a: Agent,
  isOwn: boolean,
  isWindows: boolean,
  hasExternalTools: boolean
): Promise<ReturnType<typeof codexThreadParamsOf>> =>
  codexThreadParamsOf(
    a,
    isOwn,
    isWindows,
    hasExternalTools,
    a.isMainSession === true && isFullSession(a, isOwn)
      ? await readOwnerTools()
      : undefined
  );
