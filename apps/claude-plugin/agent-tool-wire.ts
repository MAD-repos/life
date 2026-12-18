// The agent tool server's wire, said once: its paths (`apps/server/src/agent-service/registered-agent-tools/agent-tool-server.ts`
// serves them), its answers and its callers' helpers, shared by the agent service and its runtimes. Imports nothing.

/** The agent tool server's paths for one agent (`/<path>/<agt_…>`), as the agent service serves them. */
export const DOOR_PATH =
  /^\/(?<path>mcp|reads|guard|spending)\/(?<agent>agt_[0-9a-f]+)$/u;

/** Agent `agent`'s agent tool server URLs on the agent service at `origin`: its tools, the connector's reads, the send guard, the spending stop. */
export const agentToolUrlsOf = (origin: string, agent: string) => ({
  guard: `${origin}/guard/${agent}`,
  mcp: `${origin}/mcp/${agent}`,
  reads: `${origin}/reads/${agent}`,
  spending: `${origin}/spending/${agent}`,
});

/** The agent tool server URLs beside agent tool server URL `url` (any of them: its origin and agent read off it); none when it is not one. */
export const agentToolUrlsAt = (
  url: string
): ReturnType<typeof agentToolUrlsOf> | undefined => {
  const at = new URL(url);
  const agent = DOOR_PATH.exec(at.pathname)?.groups?.agent;
  return agent === undefined ? undefined : agentToolUrlsOf(at.origin, agent);
};

/** A parsed JSON value as an object's fields; none when it is not one. */
const fieldsOf = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v))
    : undefined;

/** The field naming a guarded call's tool, as Claude's hooks name it. */
const TOOL_NAME = "tool_name";

/** What `POST /guard/<agt_…>` takes: one tool call as its hook read it (its tool in `tool_name`, its input in `tool_input`), the hook's other fields kept beside it. */
export type GuardBody = Record<string, unknown> &
  Record<typeof TOOL_NAME, string> & { isHelper?: boolean };

/** Whether fields `f` are a guard's call. */
const isGuardBody = (f: Record<string, unknown>): f is GuardBody =>
  typeof f[TOOL_NAME] === "string" &&
  (f.isHelper === undefined || typeof f.isHelper === "boolean");

/** A body as the guard's call; none when it is not one. */
export const parseGuardBody = (v: unknown): GuardBody | undefined => {
  const f = fieldsOf(v);
  return f !== undefined && isGuardBody(f) ? f : undefined;
};

/** What `POST /spending/<agt_…>` takes: `usd`, billed so far in the turn; none when it is not one. */
export const parseSpend = (v: unknown): { usd: number } | undefined => {
  const usd = fieldsOf(v)?.usd;
  return typeof usd === "number" && usd >= 0 ? { usd } : undefined;
};

/** The guard's answer: `refusal`, null (on the wire) when the call may run; none for a body that is not one. */
export const parseGuardAnswer = (
  v: unknown
): { refusal: string | null } | undefined => {
  const refusal = fieldsOf(v)?.refusal;
  return typeof refusal === "string" || refusal === null
    ? { refusal }
    : undefined;
};

/** The spending stop's answer: `stop`, the line that ends the turn, null (on the wire) while under it; none for a body that is not one. */
export const parseSpendingAnswer = (
  v: unknown
): { stop: string | null } | undefined => {
  const stop = fieldsOf(v)?.stop;
  return typeof stop === "string" || stop === null ? { stop } : undefined;
};

/**
 * The tools that only read or write his files (Claude's, Codex's and pi's names, as a runtime may name them): what they hold is never sent, so the
 * guard reads none of it (`send-guard.ts`). A script one writes is
 * guarded when a shell runs it.
 */
export const FILE_TOOLS = new Set([
  "Edit",
  "Glob",
  "Grep",
  "LS",
  "MultiEdit",
  "NotebookEdit",
  "Read",
  "Write",
  "apply_patch",
  "edit",
  "find",
  "grep",
  "ls",
  "read",
  "write",
]);

/** How the agent service titles an agent's session (`settle-agent-turn.ts`). */
export const AGENT_TITLE = "Agent: ";
