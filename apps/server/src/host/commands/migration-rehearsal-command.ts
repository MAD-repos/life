import { Command } from "commander";
import { rehearseNaming } from "../backups/final-migration";
import type { ExitSlot } from "./cli-output";
import { printJson, setExit } from "./cli-output";

/** Packaged-helper rehearsal with fixed synthetic inputs and no activation. */
export const buildMigrationRehearsal = (
  slot: ExitSlot,
  naming: Parameters<typeof rehearseNaming>[0]
): Command =>
  new Command("rehearse-migration")
    .description("Check disabled services on a synthetic settings upgrade")
    .action(
      setExit(slot, async (): Promise<0 | 2> => {
        const report = await rehearseNaming(naming);
        printJson(report);
        return report.blockers.length > 0 ? 2 : 0;
      })
    );
