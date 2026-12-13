import type { MigrationRoots } from "../core/final-migration-contract";
import { requireConversion } from "../host/backups/migration-snapshot";
import { inspectNaming, stageNaming, verifyNaming } from "./naming-migration";
import { prepareHistoricalStore } from "./prepare-historical-store";
import { stageServiceHistory } from "./store/preserve-service-history";

export const convertInstallation = async (
  source: MigrationRoots,
  stage: MigrationRoots
): Promise<void> => {
  await prepareHistoricalStore(source, stage);
  requireConversion(await inspectNaming(source));
  requireConversion(await stageNaming(source, stage));
  requireConversion(await verifyNaming(stage));
  requireConversion(await stageServiceHistory(stage));
};
