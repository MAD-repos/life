import { z } from "zod";

/**
 * A standing agent's role, one active or stopped at most: `main` (the main session: answers his words through Ask Life,
 * Siri's included). Every other agent is a worker, with no role.
 */
export const AgentRole = z.enum(["main"]);

export type AgentRole = z.infer<typeof AgentRole>;
