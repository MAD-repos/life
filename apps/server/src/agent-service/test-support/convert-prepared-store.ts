import "../../test-data/only-in-tests";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { MigrationRoots } from "../../core/final-migration-contract";
import { copyDb } from "../../core/sqlite";
import { stageNamingStore } from "../store/naming-store-step";
import { stageServiceHistory } from "../store/preserve-service-history";

/** Run the same isolated final step used after historical steps in the coordinator. */
const copyPrepared = async (
  dir: string,
  path: string
): Promise<{
  prepared: MigrationRoots;
  staged: MigrationRoots;
  target: string;
}> => {
  const roots = (name: string): MigrationRoots => ({
    state: join(dir, name, "state"),
    machine: join(dir, name, "machine"),
    ownerData: join(dir, name, "owner"),
    finalState: join(dir, "installed"),
  });
  const prepared = roots("prepared");
  const staged = roots("staged");
  const target = join(staged.state, "agent-service", "agent-service.sqlite");
  await mkdir(join(prepared.state, "desk"), { recursive: true });
  await mkdir(join(staged.state, "agent-service"), { recursive: true });
  const sourceDb = join(prepared.state, "desk", "desk.sqlite");
  copyDb(path, sourceDb);
  await copyFile(sourceDb, target);
  return { prepared, staged, target };
};
export const convertPrepared = async (
  dir: string,
  path: string
): Promise<string> => {
  const { prepared, staged, target } = await copyPrepared(dir, path);
  const { blockers } = await stageNamingStore(prepared, staged);
  if (blockers.length > 0) {
    throw new Error(JSON.stringify(blockers));
  }
  const history = await stageServiceHistory(staged);
  if (history.counts["b3.stores"] !== 1) {
    throw new Error(JSON.stringify(history));
  }
  return target;
};
