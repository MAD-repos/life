import { existsSync } from "node:fs";
import { join } from "node:path";
import { AGENT_ACTS_ENV } from "../../core/agent-acts";
import { AGENT_ACTS, LIFE_CODE_DIR } from "../../core/paths";
import { mailedTo } from "../../host/outputs/report";
import { ownMailAddressesNow } from "../../memory/units/sources";
import type { SendFacts } from "./send-guard";
import { SEND_FACTS_ENV } from "./send-guard";

// What the send guard's hook (`send-guard-hook.ts`, `SEND_GUARD_HOOK`) reads in its environment, wherever a runtime
// spawns it: the bun that runs it, the script, the facts beside a call (`SendFacts`) and the action log it appends to.

/** The guard's script: bundled under the app's resources (`scripts/packaging/helper.ts`), the source in a checkout. */
const SEND_GUARD = ["js", "ts"]
  .map((e) =>
    join(
      LIFE_CODE_DIR,
      "apps",
      "server",
      "src",
      "agent-service",
      "runtimes",
      `send-guard-hook.${e}`
    )
  )
  .find(existsSync);

/** What the guard reads beside a call (`SendFacts`): his own addresses, as Mail and his Google accounts know them, and Life's mail to him. */
export const readSendFacts = (): SendFacts => {
  const to = mailedTo();
  return { ownAddresses: [...ownMailAddressesNow(), ...(to ? [to] : [])] };
};

/** The environment the guard's hook reads, the facts as now. Throws with no script: no agent starts unguarded. */
export function readGuardEnv(): Record<string, string> {
  if (SEND_GUARD === undefined) {
    throw new Error("Life's send guard is missing: no agent starts unguarded");
  }
  return {
    [AGENT_ACTS_ENV]: AGENT_ACTS,
    LIFE_BUN: process.execPath,
    LIFE_SEND_GUARD: SEND_GUARD,
    [SEND_FACTS_ENV]: JSON.stringify(readSendFacts()),
  };
}
