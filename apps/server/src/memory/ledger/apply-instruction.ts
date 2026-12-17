import type { z } from "zod";
import { clock } from "../../core/clock";
import { newId } from "../../core/hash";
import { appendJsonl } from "../../core/jsonl";
import {
  INSTRUCTIONS,
  InstructionRequest,
  isLiveOf,
  OwnerInstruction,
} from "./instructions";
import { applyRuleToOpenMatters } from "./rule-matches";

// The one way an instruction of his comes in, whatever the door (the connector's and the main session's
// `apply_owner_instruction`, `bun life instructions`): the line kept, then what it does to the open work at once. Its own file:
// `instructions.ts` importing the rule's readers would close an import cycle. What it does to matters is passed in
// (`matterOpsOf`): matters sit above the ledger.

/** What an instruction does to matters: a rule's (`RuleMatterOps`). */
export type InstructionMatterOps = Parameters<typeof applyRuleToOpenMatters>[1];

/**
 * Keeps his instruction `r` (`appendOwnerInstruction`), then, while it holds, applies it: words with no code effect go
 * to the model that judges which open matters they tell Life to drop (`applyRuleToOpenMatters`), and those close. No
 * model runs for a code effect; a line already ended (End: `until` now) changes nothing more. Returns the line and the
 * matters it closed.
 */
export async function applyInstruction(
  r: z.input<typeof InstructionRequest>,
  apply: InstructionMatterOps
) {
  const line = appendOwnerInstruction(r);
  if (!isLiveOf(line, new Set(), clock())) {
    return { closed: [], line };
  }
  const closed = await applyRuleToOpenMatters(line, apply);
  return { closed, line };
}

/**
 * Appends his instruction `r`, stamped now; `until: "now"` stamps that same instant on Life's clock. A code effect is
 * held to `about`, or to `scope` when that is already a subject key.
 */
export function appendOwnerInstruction(r: z.input<typeof InstructionRequest>) {
  const { about, alert, effect, until, ...parsed } =
    InstructionRequest.parse(r);
  const at = clock().toISOString();
  const line: OwnerInstruction = {
    ...parsed,
    at,
    id: newId("ins"),
    schemaVersion: 2,
    ...(effect !== undefined && {
      effect: {
        about: about ?? parsed.scope,
        kind: effect,
        ...(alert === undefined ? {} : { spec: alert }),
      },
    }),
    ...(until !== undefined && { until: until === "now" ? at : until }),
  };
  appendJsonl(INSTRUCTIONS, OwnerInstruction, [line]);
  return line;
}
