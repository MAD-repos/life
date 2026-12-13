import { main } from "../host/cli";
import { buildAgentServiceCommand } from "../host/commands/agent-service-command";
import type { ExitSlot } from "../host/commands/cli-output";
import { buildMigrationRehearsal } from "../host/commands/migration-rehearsal-command";
import { runVelopackHook } from "../host/windows/velopack";
import { postAgentServiceReportLine, runAgentService } from "./agent-service";
import { inspectNaming, stageNaming, verifyNaming } from "./naming-migration";
import { stageServiceHistory } from "./store/preserve-service-history";

import { rehearseStoreRestore } from "./store/rehearse-store-restore";

// Velopack's installer and updater start the app with a `--veloapp-` hook: it runs that hook only and ends at once,
// before Life's own start (the Windows host among them): the imports above, paths.ts' re-run included, have run.
if (runVelopackHook(process.argv.slice(2))) {
  process.exit(0);
}

// Life's command line and the app's helper binary: host's commands and the agent service's, from the top layer (nothing
// imports the agent service).

await main([
  (slot: ExitSlot): ReturnType<typeof buildMigrationRehearsal> =>
    buildMigrationRehearsal(slot, {
      inspectNaming,
      stageNaming,
      verifyNaming,
      rehearseStoreRestore,
      stageServiceHistory,
    }),
  (slot) =>
    buildAgentServiceCommand(slot, {
      run: runAgentService,
      reportLine: postAgentServiceReportLine,
    }),
]);
