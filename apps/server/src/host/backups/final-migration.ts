import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { cloneFileAtomically } from "../../core/files";
import type {
  MigrationReport,
  MigrationRoots,
} from "../../core/final-migration-contract";
import { sha256Of } from "../../core/hash";
import { releasePath, takeOwned } from "../../core/lock";
import { memoryLockPath } from "../../memory/store/memory-lock";

import { prepareMigrationSettings } from "./prepare-migration-settings";

interface NamingMigration {
  inspectNaming: (prepared: MigrationRoots) => Promise<MigrationReport>;
  rehearseStoreRestore: (
    base: string,
    prepared: MigrationRoots
  ) => Promise<MigrationReport>;
  stageNaming: (
    prepared: MigrationRoots,
    staging: MigrationRoots
  ) => Promise<MigrationReport>;
  stageServiceHistory: (roots: MigrationRoots) => Promise<MigrationReport>;
  verifyNaming: (staging: MigrationRoots) => Promise<MigrationReport>;
}

const scratchRoots = async (
  base: string,
  name: string
): Promise<MigrationRoots> => {
  const dir = async (part: string): Promise<string> => {
    const path = join(base, name, part);
    await mkdir(path, { recursive: true });
    return path;
  };
  return {
    finalState: join(base, "destination"),
    machine: await dir("machine"),
    ownerData: await dir("data"),
    state: await dir("state"),
  };
};

const verifySettings = async (target: string): Promise<void> => {
  const expected = { agentService: { off: true }, connector: { off: true } };
  if (
    !isDeepStrictEqual(JSON.parse(await readFile(target, "utf8")), expected)
  ) {
    throw new Error("Disabled services changed during migration");
  }
};

const stageAndVerify = async (
  naming: NamingMigration,
  prepared: MigrationRoots,
  staging: MigrationRoots
): Promise<MigrationReport> => {
  const source = join(prepared.state, "settings.json");
  const target = join(staging.state, "settings.json");

  await mkdir(join(staging.state, "desk"), { mode: 0o700 });
  cloneFileAtomically(
    join(prepared.state, "desk", "desk.sqlite"),
    join(staging.state, "desk", "desk.sqlite")
  );
  cloneFileAtomically(source, target);
  const report = await naming.stageNaming(prepared, staging);

  if (report.blockers.length > 0) {
    return report;
  }
  return verifyOutput(naming, staging, target, report);
};
const verifyOutput = async (
  naming: NamingMigration,
  staging: MigrationRoots,
  target: string,
  report: MigrationReport
): Promise<MigrationReport> => {
  const verified = await naming.verifyNaming(staging);
  if (verified.blockers.length > 0) {
    return verified;
  }
  await verifySettings(target);
  const history = await naming.stageServiceHistory(staging);
  return {
    blockers: history.blockers,
    counts: { ...report.counts, ...history.counts },
  };
};

const rehearseNaming = async (
  naming: NamingMigration
): Promise<MigrationReport> => {
  const base = await mkdtemp(join(tmpdir(), "life-rehearsal-"));
  try {
    const prepared = await scratchRoots(base, "prepared");
    const { counts, settings } = prepareMigrationSettings({
      connector: false,
      desk: { off: true, handOut: false },
    });
    await writeFile(
      join(prepared.state, "settings.json"),
      JSON.stringify(settings),
      { mode: 0o600 }
    );
    const report = await withMigrationLock(prepared.ownerData, () =>
      rehearsePreparedStore(naming, prepared, base)
    );
    return { ...report, counts: { ...counts, ...report.counts } };
  } finally {
    await rm(base, { recursive: true, force: true });
  }
};
const rehearsePreparedStore = async (
  naming: NamingMigration,
  prepared: MigrationRoots,
  base: string
): Promise<MigrationReport> => {
  const store = await naming.rehearseStoreRestore(base, prepared);
  if (store.blockers.length > 0) {
    return store;
  }
  const path = join(prepared.state, "desk", "desk.sqlite");
  const before = await sha256Of(path);
  const result = await inspectAndStage(naming, prepared, base);
  if (before !== (await sha256Of(path))) {
    throw new Error("Naming changed the prepared store");
  }
  return { ...result, counts: { ...store.counts, ...result.counts } };
};
const inspectAndStage = async (
  naming: NamingMigration,
  prepared: MigrationRoots,
  base: string
): Promise<MigrationReport> => {
  const source = join(prepared.state, "settings.json");
  const before = await sha256Of(source);
  const report = await naming.inspectNaming(prepared);
  const result =
    report.blockers.length > 0
      ? report
      : await stageAndVerify(
          naming,
          prepared,
          await scratchRoots(base, "staging")
        );
  if (before !== (await sha256Of(source))) {
    throw new Error("Naming changed the prepared snapshot");
  }
  return result;
};

// The rehearsal owns only its scratch copy. Refuse contention before any step can run.
const withMigrationLock = async (
  root: string,
  run: () => Promise<MigrationReport>
): Promise<MigrationReport> => {
  const path = memoryLockPath(root);
  const owner = takeOwned(path);
  if (owner === null) {
    return {
      blockers: [{ step: "snapshot", code: "writer_active" }],
      counts: {},
    };
  }
  try {
    return await run();
  } finally {
    releasePath(path, owner);
  }
};

export { rehearseNaming, withMigrationLock };
