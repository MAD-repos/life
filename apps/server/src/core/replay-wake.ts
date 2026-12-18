import { z } from "zod";

/**
 * One wake of an outside agent on the replay, as the run keeps it (`wakes.jsonl` in the copy): a pointer to the
 * session it wrote, never its words. An empty session is a wake that woke no session.
 */
export const WakePointer = z
  .object({
    agent: z.string(),
    arrivals: z.array(z.string()),
    at: z.iso.datetime(),
    dollars: z.number(),
    path: z.string(),
    session: z.string(),
  })
  .strict();
export type WakePointer = z.infer<typeof WakePointer>;
