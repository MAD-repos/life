import "../../test-data/only-in-tests";
import { cp, rmdir } from "node:fs/promises";
import type { MigrationRoots } from "../../core/final-migration-contract";

// Staging starts as a copy of the closed databases, not a second execution of the schema.
const copyNamingSnapshot = async (
  source: MigrationRoots,
  staging: MigrationRoots
): Promise<void> => {
  await Promise.all([rmdir(staging.state), rmdir(staging.ownerData)]);
  await Promise.all([
    cp(source.state, staging.state, {
      recursive: true,
      force: false,
      errorOnExist: true,
    }),
    cp(source.ownerData, staging.ownerData, {
      recursive: true,
      force: false,
      errorOnExist: true,
    }),
  ]);
};

export { copyNamingSnapshot };
