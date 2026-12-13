import { copyFile, mkdir, rename } from "node:fs/promises";
import { basename, join } from "node:path";
import type { MigrationRoots } from "../core/final-migration-contract";
import { sha256Of } from "../core/hash";
import { rowsOf } from "../core/jsonl";
import { deletionsOf } from "../memory/corrections/deletions";
import { CORRECTIONS, LEDGER, MATTER_LOG } from "../memory/store/memory-paths";
import { Correction } from "../records/correction";
import { LedgerEntry } from "../records/ledger-entry";
import { todoItemsOf } from "../todo-list/todo-items-from-ledger";
import { OLD_AGENT_SERVICE_DIR } from "./naming-migration-roots";
import { OLD_DB } from "./naming-migration-state";
import { readLstat } from "./store/migration-directory";
import type { StagedPreAnchorRestoreInput } from "./store/pre-anchor-restore";
import {
  inspectPreAnchorStoreRestore,
  isHistoricalStore,
  stagePreAnchorStoreRestore,
} from "./store/pre-anchor-restore";
import type { RestoreEvidence } from "./store/store-step";

const readEvidence = (memory: string): RestoreEvidence => {
  const items = todoItemsOf(
    rowsOf(join(memory, basename(LEDGER)), LedgerEntry)
  );
  const closes = new Map(
    [...items.values()].map((item) => [item.key, item.lastClosedAt])
  );
  return {
    deletions: deletionsOf(
      rowsOf(join(memory, basename(CORRECTIONS)), Correction)
    ),
    instants: (ref: string): string | undefined => closes.get(ref),
  };
};
const readInput = async (
  roots: MigrationRoots,
  path: string
): Promise<StagedPreAnchorRestoreInput> => {
  const memory = join(roots.ownerData, "memory");
  const log = join(memory, basename(MATTER_LOG));
  const historicalMatterLog = { path: log, sha256: await sha256Of(log) };
  const database = { path, sha256: await sha256Of(path) };
  return {
    backup: {
      backupId: database.sha256,
      database,
      historicalMatterLog,
      evidence: readEvidence(memory),
    },
    target: { kind: "matter-log", ...historicalMatterLog },
    stagingDir: join(roots.machine, "anchor"),
  };
};
const store = (roots: MigrationRoots): string =>
  join(roots.state, OLD_AGENT_SERVICE_DIR, OLD_DB);
// Operate only on the two isolated copies. The log, deletes and close times all come from this snapshot.
const prepareHistoricalStore = async (
  source: MigrationRoots,
  stage: MigrationRoots
): Promise<void> => {
  const path = store(source);
  if (!((await readLstat(path)) && isHistoricalStore(path))) {
    return;
  }
  const input = await readInput(source, path);
  const prepared = await stageHistorical(input);
  await copyFile(prepared, store(stage));
  await rename(prepared, path);
};
const stageHistorical = async (
  input: StagedPreAnchorRestoreInput
): Promise<string> => {
  const inspected = await inspectPreAnchorStoreRestore(input);
  if (!inspected.ok) {
    throw new Error("Unverified historical assignments");
  }
  await mkdir(input.stagingDir, { mode: 0o700 });
  const result = await stagePreAnchorStoreRestore(input);
  if (!result.ok) {
    throw new Error("Historical store step failed");
  }
  return result.stagedStorePath;
};

export { prepareHistoricalStore };
