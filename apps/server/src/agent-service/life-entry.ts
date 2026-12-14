import { log } from "../core/log";
import { errorOf } from "../core/log-line";
import { upgradeApp } from "../host/backups/migration-install";
import { main } from "../host/cli";
import { buildAgentServiceCommand } from "../host/commands/agent-service-command";
import { runVelopackHook } from "../host/windows/velopack";
import { registerCodexCheck, seedExistingCodex } from "../models/runtime-auth";
import { postAgentServiceReportLine, runAgentService } from "./agent-service";
import { convertInstallation } from "./convert-installation";
import { verifyCodexAgentUpgrade } from "./runtimes/codex/codex-upgrade";

// Velopack's installer and updater start the app with a `--veloapp-` hook: it runs that hook only and ends at once,
// before Life's own start (the Windows host among them): the imports above, paths.ts' re-run included, have run.
if (runVelopackHook(process.argv.slice(2))) {
  process.exit(0);
}

// Life's command line and the app's helper binary: host's commands and the agent service's, from the top layer (nothing
// imports the agent service).

registerCodexCheck(verifyCodexAgentUpgrade);
await upgradeApp(convertInstallation);
await seedExistingCodex().catch((error) =>
  log("run.error", { ...errorOf(error), step: "codex.seed" })
);

await main(
  [
    (slot) =>
      buildAgentServiceCommand(slot, {
        run: runAgentService,
        reportLine: postAgentServiceReportLine,
      }),
  ],
  convertInstallation
);
