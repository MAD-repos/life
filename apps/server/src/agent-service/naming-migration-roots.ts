import { randomUUID } from "node:crypto";
import { chmod, link, open, rename, rm, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type {
  MigrationBlocker,
  MigrationReport,
  MigrationRoots,
} from "../core/final-migration-contract";
import {
  inspectMigrationDirectory,
  isInsideOrEqual,
  isOverlappingPath,
  readCanonicalPath,
  readLstat,
} from "./store/migration-directory";

type NamingFormat = "absent" | "neutral" | "v1" | "v2";

const ROOTS_STEP = "naming.roots";
const OLD_AGENT_SERVICE_DIR = "desk";
const NEW_AGENT_SERVICE_DIR = "agent-service";
const OLD_ACTOR_ID = "desk";
const NEW_ACTOR_ID = "agent_service";
const ZERO_COUNT = 0;
const ONE_COUNT = 1;
const MODE_MODULO = 0o1000;
const TEMP_PREFIX = ".naming-tmp-";

const blockerOf = (step: string, code: string): MigrationBlocker[] => [
  { code, step },
];

const modeBitsOf = (mode: number): number => mode % MODE_MODULO;

const physicalRootsOf = (roots: MigrationRoots): readonly string[] => [
  roots.state,
  roots.ownerData,
  roots.machine,
];

const validateMigrationRoots = async (
  roots: MigrationRoots
): Promise<MigrationBlocker[]> => {
  const all = [...physicalRootsOf(roots), roots.finalState];
  if (
    !all.every((p: string): boolean => p.length > ZERO_COUNT && isAbsolute(p))
  ) {
    return blockerOf(ROOTS_STEP, "root_not_absolute");
  }
  const blockers = (
    await Promise.all(
      physicalRootsOf(roots).map((path) =>
        inspectMigrationDirectory(path, ROOTS_STEP)
      )
    )
  ).flat();
  if (blockers.length > ZERO_COUNT) {
    return blockers;
  }
  const [state = "", ownerData = "", machine = ""] = await Promise.all(
    physicalRootsOf(roots).map(readCanonicalPath)
  );
  const hasOverlap =
    isOverlappingPath(state, ownerData) ||
    isInsideOrEqual(machine, state) ||
    isInsideOrEqual(machine, ownerData);
  return hasOverlap ? blockerOf(ROOTS_STEP, "roots_overlap") : [];
};

const validateStagingRootsPair = async (
  source: MigrationRoots,
  staging: MigrationRoots
): Promise<MigrationBlocker[]> => {
  const [srcBlockers, stgBlockers] = await Promise.all([
    validateMigrationRoots(source),
    validateMigrationRoots(staging),
  ]);
  if (srcBlockers.length > ZERO_COUNT || stgBlockers.length > ZERO_COUNT) {
    return [...srcBlockers, ...stgBlockers];
  }
  if (resolve(source.finalState) !== resolve(staging.finalState)) {
    return blockerOf(ROOTS_STEP, "logical_destination_mismatch");
  }
  const [srcCanon, stgCanon] = await Promise.all([
    Promise.all(physicalRootsOf(source).map(readCanonicalPath)),
    Promise.all(physicalRootsOf(staging).map(readCanonicalPath)),
  ]);
  const hasOverlap = srcCanon.some((s: string): boolean =>
    stgCanon.some((t: string): boolean => isOverlappingPath(s, t))
  );
  return hasOverlap ? blockerOf(ROOTS_STEP, "source_staging_overlap") : [];
};

const writeTempFileWithMode = async (
  dir: string,
  content: Uint8Array | string,
  mode: number
): Promise<string> => {
  const tempPath = join(dir, `${TEMP_PREFIX}${randomUUID()}`);
  const handle = await open(tempPath, "wx", mode);
  try {
    await handle.writeFile(content);
  } catch (error) {
    await handle.close();
    await rm(tempPath, { force: true });
    throw error;
  }
  await handle.close();
  await chmod(tempPath, mode);
  return tempPath;
};

const writeFileAtomicWithMode = async (
  targetPath: string,
  content: Uint8Array | string,
  mode: number
): Promise<void> => {
  const tempPath = await writeTempFileWithMode(
    dirname(targetPath),
    content,
    mode
  );
  try {
    await rename(tempPath, targetPath);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
};

const renameFileNoClobber = async (src: string, dst: string): Promise<void> => {
  await link(src, dst);
  await unlink(src);
};

const renameDirNoClobber = async (src: string, dst: string): Promise<void> => {
  if ((await readLstat(dst)) !== undefined) {
    throw new Error(`Refusing to clobber existing directory target: ${dst}`);
  }
  await rename(src, dst);
};

const migrationReportOf = (
  counts: Readonly<Record<string, number>> = {},
  blockers: readonly MigrationBlocker[] = []
): MigrationReport => {
  const seen = new Set<string>();
  const unique = blockers.filter((b: MigrationBlocker): boolean => {
    const key = `${b.step}:${b.code}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  return { blockers: unique, counts: { ...counts } };
};

const mergeMigrationReports = (
  reports: readonly MigrationReport[]
): MigrationReport => {
  const counts: Record<string, number> = {};
  const blockers: MigrationBlocker[] = [];
  for (const report of reports) {
    for (const [key, value] of Object.entries(report.counts)) {
      counts[key] = (counts[key] ?? ZERO_COUNT) + value;
    }
    blockers.push(...report.blockers);
  }
  return migrationReportOf(counts, blockers);
};

const checkCrossRowVersions = (
  formats: readonly NamingFormat[],
  step: string
): MigrationBlocker[] =>
  formats.includes("v1") && formats.includes("v2")
    ? blockerOf(step, "mixed_naming_versions")
    : [];

export type { NamingFormat };
export {
  blockerOf,
  checkCrossRowVersions,
  mergeMigrationReports,
  migrationReportOf,
  modeBitsOf,
  NEW_ACTOR_ID,
  NEW_AGENT_SERVICE_DIR,
  OLD_ACTOR_ID,
  OLD_AGENT_SERVICE_DIR,
  ONE_COUNT,
  renameDirNoClobber,
  renameFileNoClobber,
  validateMigrationRoots,
  validateStagingRootsPair,
  writeFileAtomicWithMode,
  writeTempFileWithMode,
  ZERO_COUNT,
};
