// The connector's reads for the agent service's sessions (`READS_SERVER`): served by the agent tool server at `/reads/<agt_…>` (`agent-tool-server.ts`),
// and to whom.

import { isOwnLife } from "../../core/platform";

/**
 * Whether the agent tool server serves the connector's reads at all: on his own Life only, to every session it starts
 * (`t3-runtime.ts`), so a tool page it is pointed to opens. A second Life's agents keep their agent tool server alone:
 * some reads reach the Mac's own stores (its contacts), which are his, not that Life's.
 */
export const isReadingThisLife = () => isOwnLife();
