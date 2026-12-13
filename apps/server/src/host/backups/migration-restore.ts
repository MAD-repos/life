import { mkdtemp, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { sha256Of } from "../../core/hash";
import type { Manifest } from "./export";
import { filesUnder } from "./export";
import type { Converter, Folders } from "./migration-snapshot";
import {
  changes,
  hasPriorSettings,
  readEntryStat,
  service,
  snapshot,
  stagedPath,
} from "./migration-snapshot";

const transformedFiles = async (
  side: Folders,
  to: Folders,
  m: Manifest
): Promise<Manifest> => {
  const files = await Promise.all(
    filesUnder(side.state).map(async (name) => {
      const path = join(side.state, name);
      if (await readEntryStat(join(to.state, name))) {
        throw new Error("Converted restore destination occupied");
      }
      const { mtimeMs: mtime, size } = await stat(path);
      return {
        mtime,
        path: `state/${name}`,
        sha256: await sha256Of(path),
        size,
      };
    })
  );
  return {
    ...m,
    files: [...m.files.filter((f) => !f.path.startsWith("state/")), ...files],
  };
};
const replaceCopies = async (side: Folders, base: string): Promise<void> => {
  await Promise.all(
    changes.map(async ([from, to]): Promise<void> => {
      const converted = join(base, "stage", to);
      await rm(stagedPath(side, from), { force: true, recursive: true });
      if (await readEntryStat(converted)) {
        await rename(converted, stagedPath(side, to));
      }
    })
  );
};
// Only the verified import scratch files change. Registrations on the exporting Mac are never followed.
const prepareRestore = async (
  side: Folders,
  to: Folders,
  m: Manifest,
  convert?: Converter
): Promise<Manifest> => {
  const isPrior = m.files.some(
    (file) =>
      file.path.startsWith(`${service}/`) ||
      changes.some(([from, target]) => from !== target && from === file.path)
  );
  if (!(isPrior || (await hasPriorSettings(side.state)))) {
    return m;
  }
  if (!convert) {
    throw new Error("Restore needs the migration adapter");
  }
  return await convertRestore(side, to, m, convert);
};
const convertRestore = async (
  side: Folders,
  to: Folders,
  m: Manifest,
  convert: Converter
): Promise<Manifest> => {
  const base = await mkdtemp(`${side.state}-naming-`);
  try {
    await stageRestore(side, to, base, convert);
    await replaceCopies(side, base);
    return await transformedFiles(side, to, m);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
};
const stageRestore = async (
  side: Folders,
  to: Folders,
  base: string,
  convert: Converter
): Promise<void> => {
  await Promise.all(
    changes.map(async ([from, target]): Promise<void> => {
      if (from !== target && (await readEntryStat(stagedPath(side, target)))) {
        throw new Error("Mixed restoration inputs");
      }
    })
  );
  await snapshot(side, base, convert, to.state);
};

export { prepareRestore };
