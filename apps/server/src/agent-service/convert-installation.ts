import { basename, dirname, join } from "node:path";
import type { MigrationRoots } from "../core/final-migration-contract";
import { migrateRequestDismissals } from "../host/backups/migrate-request-dismissals";
import type { Converter, Folders } from "../host/backups/migration-snapshot";
import { requireConversion } from "../host/backups/migration-snapshot";
import { LEDGER } from "../memory/store/memory-paths";
import { inspectNaming, stageNaming, verifyNaming } from "./naming-migration";
import {
  inspectNamingChatChanges,
  inspectNamingLedger,
} from "./naming-migration-data";
import { inspectNamingSpending } from "./naming-migration-spending";
import { prepareHistoricalStore } from "./prepare-historical-store";
import { readLstat } from "./store/migration-directory";
import { stageServiceHistory } from "./store/preserve-service-history";

const convert = async (
  source: MigrationRoots,
  stage: MigrationRoots
): Promise<void> => {
  // The pre-anchor reader validates every correction on this private evidence copy.
  await migrateRequestDismissals(source.ownerData);
  await migrateRequestDismissals(stage.ownerData);
  await prepareHistoricalStore(source, stage);
  requireConversion(await inspectNaming(source));
  requireConversion(await stageNaming(source, stage));
  requireConversion(await verifyNaming(stage));
  requireConversion(await stageServiceHistory(stage));
};

// These stores retained their filenames. Inspect their typed records before deciding an installation is current.
const isPrior = async ({ data, state }: Folders): Promise<boolean> => {
  const roots = {
    ownerData: data,
    state,
    finalState: state,
    machine: dirname(state),
  };
  const [ledger, spending, chat] = await Promise.all([
    readLstat(join(data, "memory", basename(LEDGER))),
    readLstat(join(state, "spending")),
    readLstat(join(state, "chat-changes.sqlite")),
  ]);
  const results = await Promise.all([
    ledger ? inspectNamingLedger(roots, true) : undefined,
    spending ? inspectNamingSpending(roots, true) : undefined,
    chat ? inspectNamingChatChanges(roots, true, false, true) : undefined,
  ]);
  for (const row of results) {
    if (row) {
      requireConversion(row.report);
    }
  }
  return results.some((row) => row?.format === "v1");
};
export const convertInstallation: Converter = { convert, isPrior };
