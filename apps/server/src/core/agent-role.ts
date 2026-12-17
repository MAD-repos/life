import { z } from "zod";

/**
 * A standing agent's role, one active or stopped at most of each: `main` (the main session: answers his words through
 * Ask Life) and `siri` (the Siri session: answers what Siri hands over, reading alone). Every other agent is a worker,
 * with no role.
 */
export const AgentRole = z.enum(["main", "siri"]);

export type AgentRole = z.infer<typeof AgentRole>;
