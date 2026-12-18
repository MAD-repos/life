// The connector's reads for the agent service's sessions (`READS_SERVER`): served by the agent tool server at `/reads/<agt_…>` (`agent-tool-server.ts`),
// and to whom.

import { isOwnLife } from "../../core/platform";

/**
 * Whether the agent tool server serves the connector's reads at all: on his own Life only. A second Life's agents keep
 * their agent tool server alone: some reads reach the Mac's own stores (its contacts), which are his, not that Life's.
 */
export const isReadingThisLife = () => isOwnLife();

/**
 * Whether an agent tool server's agent has the connector's reads beside it on every runtime, so a tool page it is
 * pointed to opens: on his own Life, his main session's or a read-only turn's (`isLimited`: its tool servers are all it
 * has).
 */
export const isReadingViaAgentTools = (
  isLimited: boolean,
  isOwn = isOwnLife()
) => isOwn && isLimited;
