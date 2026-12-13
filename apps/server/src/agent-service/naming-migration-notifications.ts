import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type {
  MigrationReport,
  MigrationRoots,
} from "../core/final-migration-contract";
import { sha256Hex } from "../core/hash";
import type { NamingFormat } from "./naming-migration-roots";
import {
  blockerOf,
  migrationReportOf,
  modeBitsOf,
  renameFileNoClobber,
} from "./naming-migration-roots";
import {
  inspectMigrationDirectory,
  inspectRegularFile,
} from "./store/migration-directory";

const STEP = "naming.n4.notifications";
const pathsOf = (dir: string) =>
  [
    join(dir, "seen-decisions.json"),
    join(dir, "seen-requests-for-owner.json"),
  ] as const;
const history = z.object({
  open: z.array(z.string()).optional(),
  seen: z.record(z.string(), z.string()),
});
interface Inspection {
  readonly fingerprint?: string;
  readonly format: NamingFormat;
  readonly report: MigrationReport;
}
const refused = (code: string): Inspection => ({
  format: "absent",
  report: migrationReportOf({}, blockerOf(STEP, code)),
});

// Preserve the exact notification history, including subjects and pending removals.
const inspectHistory = async (dir: string): Promise<Inspection> => {
  const [sourcePath, targetPath] = pathsOf(dir);
  const [sourceFile, targetFile] = await Promise.all([
    inspectRegularFile(sourcePath, STEP, true),
    inspectRegularFile(targetPath, STEP, true),
  ]);
  const errors = [...sourceFile.blockers, ...targetFile.blockers];
  if (errors.length > 0) {
    return { format: "absent", report: migrationReportOf({}, errors) };
  }
  if (sourceFile.stat && targetFile.stat) {
    return refused("notification_history_collision");
  }
  if (sourceFile.stat) {
    return readHistory(sourcePath, sourceFile.stat.mode, "v1");
  }
  return targetFile.stat
    ? readHistory(targetPath, targetFile.stat.mode, "v2")
    : { format: "absent", report: migrationReportOf() };
};

const readHistory = async (
  path: string,
  mode: number,
  format: NamingFormat
): Promise<Inspection> => {
  const bytes = await readFile(path);
  if (
    !history.safeParse(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
    ).success
  ) {
    return refused("invalid_notification_history");
  }
  return {
    format,
    fingerprint: `${modeBitsOf(mode)}:${sha256Hex(bytes)}`,
    report: migrationReportOf(),
  };
};

const inspectWatchDirectory = async (dir: string): Promise<Inspection> => {
  const blockers = await inspectMigrationDirectory(dir, STEP);
  return blockers.length > 0
    ? { format: "absent", report: migrationReportOf({}, blockers) }
    : inspectHistory(dir);
};

const notificationHistory = async (
  roots: MigrationRoots,
  action: "inspect" | "stage" | "verify"
): Promise<Inspection> => {
  const dir = join(roots.state, "watch");
  try {
    const result = await inspectWatchDirectory(dir);
    if (result.format !== "v1" || action === "inspect") {
      return result;
    }
    if (action === "verify") {
      return refused("retired_notification_history");
    }
    await renameFileNoClobber(...pathsOf(dir));
    return {
      ...result,
      format: "v2",
      report: migrationReportOf({ [STEP]: 1 }),
    };
  } catch {
    return refused("notification_history_unavailable");
  }
};

export { notificationHistory };
