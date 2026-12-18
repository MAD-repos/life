import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { clock } from "./clock";

// Agents' acts (`AGENT_ACTS`, `core/paths.ts`): what an agent of his did on his Mac beyond reading, one short line per
// call: a shell's programs, the files it wrote, an outside tool it called. Never a command's arguments, a file's contents
// or a tool's input. Written beside the send guard on each runtime, which sees every call (`agentActOf`,
// `agent-service/runtimes/send-guard.ts`): the guard's hook run again on `PostToolUse`, once the call ran;
// read by the action log, which finds the call's assignment by its session and instant. This file stays off
// `core/paths.ts` and `core/files.ts`, so the hook's bundle stays small: the file is named by the caller or `AGENT_ACTS_ENV`.

/** The environment variable naming the acts' file to the guard outside the agent service's process (the send guard's hook). */
export const AGENT_ACTS_ENV = "LIFE_AGENT_ACTS";

export const AgentAct = z
  .object({
    at: z.iso.datetime({ offset: true }),
    schemaVersion: z.literal(1),
    /** The runtime's session the call ran in, by the runtime's own id (its hook's `session_id`); the action log reads it back through `native_session`. */
    session: z.string().min(1),
    /** What it acted on: the programs a shell ran, the files written; none for an outside tool. */
    target: z.string(),
    tool: z.string().min(1),
  })
  .strict();
export type AgentAct = z.infer<typeof AgentAct>;

/** Appends one act, stamped now, to `file` (none: nowhere). Never throws: a lost line must not fail the agent's call. */
export function recordAgentAct(
  act: Omit<AgentAct, "at" | "schemaVersion">,
  file = process.env[AGENT_ACTS_ENV]
) {
  if (!file) {
    return;
  }
  try {
    const line = AgentAct.parse({
      ...act,
      at: clock().toISOString(),
      schemaVersion: 1,
    });
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify(line)}\n`);
  } catch {
    // best effort
  }
}
