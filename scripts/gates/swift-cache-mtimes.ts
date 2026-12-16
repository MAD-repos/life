// Content-verified mtime persistence for hosted Swift build caches.
// `actions/checkout` resets tracked file mtimes to now, forcing `swiftbuild` and `xcodebuild`
// to recompile unchanged files after restoring `.build` and `DerivedData`. Restoring cached
// mtimes only when a file's SHA-256 matches keeps incremental builds fast and sound.
import {
  mkdir,
  readdir,
  readFile,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { git } from "@life/server/src/core/git";
import { sha256Hex } from "@life/server/src/core/hash";
import { z } from "zod";
import { parseScriptArgs } from "../shared/script-cli";

const MANIFEST_VERSION = 1;
const MS_PER_SECOND = 1000;
const DEFAULT_MTIMES_PATH = ".build/swift-cache-mtimes.json";
const SWIFT_MTIME_PREFIXES = [
  "apps/ios/",
  "apps/mac/",
  "apps/voice-quiet/",
  "assets/fonts/",
] as const;
const GENERATED_PROJECT_PATHS = ["apps/ios/Life.xcodeproj/project.pbxproj"];
const SCHEMES_DIR = "apps/ios/Life.xcodeproj/xcshareddata/xcschemes";

const mtimeEntrySchema = z.object({
  mtimeMs: z.number().finite(),
  sha256: z.string().min(1),
});

const mtimeManifestSchema = z.object({
  files: z.record(z.string(), mtimeEntrySchema),
  version: z.literal(MANIFEST_VERSION),
});

type MtimeEntry = z.infer<typeof mtimeEntrySchema>;
type MtimeManifest = z.infer<typeof mtimeManifestSchema>;

interface RestoreSummary {
  restored: number;
  skipped: number;
}

const isMtimeTarget = (path: string): boolean =>
  SWIFT_MTIME_PREFIXES.some((prefix: string): boolean =>
    path.startsWith(prefix)
  );

const listCandidatePaths = async (cwd: string): Promise<string[]> => {
  const tracked = git(cwd, ["ls-files", "--", ...SWIFT_MTIME_PREFIXES]);
  const paths = new Set<string>();
  if (tracked.exitCode === 0) {
    for (const line of tracked.stdout.toString().split("\n")) {
      const trimmed = line.trim();
      if (trimmed && isMtimeTarget(trimmed)) {
        paths.add(trimmed);
      }
    }
  }
  for (const extra of GENERATED_PROJECT_PATHS) {
    paths.add(extra);
  }
  try {
    const entries = await readdir(join(cwd, SCHEMES_DIR));
    for (const entry of entries) {
      if (entry.endsWith(".xcscheme")) {
        paths.add(`${SCHEMES_DIR}/${entry}`);
      }
    }
  } catch {
    // Generated schemes directory may not exist yet before xcodegen runs.
  }
  return [...paths].sort((a, b) => a.localeCompare(b));
};

const readEntry = async (
  cwd: string,
  relPath: string
): Promise<MtimeEntry | undefined> => {
  const fullPath = join(cwd, relPath);
  try {
    const [info, bytes] = await Promise.all([
      stat(fullPath),
      readFile(fullPath),
    ]);
    if (!info.isFile()) {
      return undefined;
    }
    return {
      mtimeMs: Math.trunc(info.mtimeMs),
      sha256: sha256Hex(bytes),
    };
  } catch {
    return undefined;
  }
};

/** Records SHA-256 and mtimeMs for Swift build inputs so a later cache restore can preserve incremental builds. */
const saveSwiftCacheMtimes = async (
  cwd = ".",
  manifestPath = DEFAULT_MTIMES_PATH
): Promise<{ saved: number }> => {
  const candidates = await listCandidatePaths(cwd);
  const pairs = await Promise.all(
    candidates.map(
      async (
        relPath: string
      ): Promise<readonly [string, MtimeEntry | undefined]> => [
        relPath,
        await readEntry(cwd, relPath),
      ]
    )
  );
  const validPairs = pairs.filter(
    (pair): pair is readonly [string, MtimeEntry] => pair[1] !== undefined
  );
  const files: Record<string, MtimeEntry> = Object.fromEntries(validPairs);
  const fullManifest = join(cwd, manifestPath);
  await mkdir(dirname(fullManifest), { recursive: true });
  const payload: MtimeManifest = { files, version: MANIFEST_VERSION };
  await writeFile(fullManifest, JSON.stringify(payload));
  return { saved: validPairs.length };
};

const parseManifest = (raw: string): MtimeManifest | undefined => {
  try {
    const parsed = mtimeManifestSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};

/** Restores cached mtimes only for files whose on-disk SHA-256 matches the saved manifest. */
const restoreSwiftCacheMtimes = async (
  cwd = ".",
  manifestPath = DEFAULT_MTIMES_PATH
): Promise<RestoreSummary> => {
  let raw: string;
  try {
    raw = await readFile(join(cwd, manifestPath), "utf8");
  } catch {
    return { restored: 0, skipped: 0 };
  }
  const manifest = parseManifest(raw);
  if (!manifest) {
    return { restored: 0, skipped: 0 };
  }
  const entries = Object.entries(manifest.files);
  const results = await Promise.all(
    entries.map(async ([relPath, expected]): Promise<boolean> => {
      const fullPath = join(cwd, relPath);
      try {
        const bytes = await readFile(fullPath);
        if (sha256Hex(bytes) !== expected.sha256) {
          return false;
        }
        const seconds = expected.mtimeMs / MS_PER_SECOND;
        await utimes(fullPath, seconds, seconds);
        return true;
      } catch {
        return false;
      }
    })
  );
  const restored = results.filter(Boolean).length;
  return { restored, skipped: results.length - restored };
};

if (import.meta.main) {
  const {
    positionals: [mode],
    values,
  } = parseScriptArgs({
    allowPositionals: true,
    options: {
      manifest: { type: "string" },
    },
    usage:
      "Usage: bun scripts/gates/swift-cache-mtimes.ts <save|restore> [--manifest <path>]",
  });
  const manifestPath = values.manifest?.trim() || DEFAULT_MTIMES_PATH;
  if (mode === "save") {
    const { saved } = await saveSwiftCacheMtimes(".", manifestPath);
    process.stdout.write(
      `Saved Swift cache mtimes for ${saved} files to ${manifestPath}\n`
    );
  } else if (mode === "restore") {
    const { restored, skipped } = await restoreSwiftCacheMtimes(
      ".",
      manifestPath
    );
    process.stdout.write(
      `Restored Swift cache mtimes for ${restored} unchanged files (${skipped} changed or missing)\n`
    );
  } else {
    throw new Error(`Unknown mode: ${mode ?? "(missing)"}`);
  }
}

export type { MtimeEntry, MtimeManifest, RestoreSummary };
export {
  DEFAULT_MTIMES_PATH,
  restoreSwiftCacheMtimes,
  SWIFT_MTIME_PREFIXES,
  saveSwiftCacheMtimes,
};
