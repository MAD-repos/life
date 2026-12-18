// The connector's reads for the agent service's sessions (`READS_SERVER`): served by the agent tool server at `/reads/<agt_…>` (`agent-tool-server.ts`),
// and to whom.

import { isMeasuredCopy } from "../../core/clock";
import { isOwnLife } from "../../core/platform";

/**
 * Whether a second Life's agents read that Life (the connector's reads beside their agent tool server): only a frozen copy measured
 * (`isMeasuredCopy`). A demo's made-up Life keeps its agent tool server alone: some reads reach the Mac's own
 * stores (its contacts), which are his, not the demo's.
 */
export const isSecondLifeReading = () => isMeasuredCopy();

/** Whether the agent tool server serves the connector's reads at all: his own Life, or a frozen copy measured (`isSecondLifeReading`). */
export const isReadingThisLife = () => isOwnLife() || isSecondLifeReading();

/**
 * Whether an agent tool server's agent has the connector's reads beside it on every runtime, so a
 * tool page it is pointed to opens: on his own Life, his main session's or a read-only turn's (`isLimited`: its tool
 * servers are all it has), or a frozen copy's agents, on a Life whose agent tool server serves them (`isReadingThisLife`).
 */
export const isReadingViaAgentTools = (
  isLimited: boolean,
  isOwn = isOwnLife()
) => (isOwn && isLimited) || (!isOwn && isSecondLifeReading());
