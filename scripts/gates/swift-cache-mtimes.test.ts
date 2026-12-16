import { describe, expect, test as it } from "bun:test";
import { mkdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { git } from "@life/server/src/core/git";
import { withScratchDir } from "../shared/script-cli";
import {
  restoreSwiftCacheMtimes,
  saveSwiftCacheMtimes,
} from "./swift-cache-mtimes";

const MS_PER_SECOND = 1000;
const OLD_EPOCH = 1_700_000_000;
const NOW_EPOCH = 1_790_000_000;
const EXPECTED_SAVED = 4;
const EXPECTED_RESTORED = 2;
const EXPECTED_SKIPPED = 2;

interface SeededRepo {
  modified: string;
  pbxproj: string;
  removed: string;
  unchanged: string;
}

const runGitOk = (dir: string, args: string[]): void => {
  const result = git(dir, args);
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  }
};

const mtimeSecondsOf = async (path: string): Promise<number> =>
  Math.trunc((await stat(path)).mtimeMs / MS_PER_SECOND);

const seedSwiftRepo = async (dir: string): Promise<SeededRepo> => {
  runGitOk(dir, ["init", "-q"]);
  runGitOk(dir, ["config", "user.name", "Test"]);
  runGitOk(dir, ["config", "user.email", "test@example.com"]);
  const unchanged = join(dir, "apps/ios/LifeWire/Sources/Wire/A.swift");
  const modified = join(dir, "apps/ios/LifeWire/Sources/Wire/B.swift");
  const removed = join(dir, "apps/mac/Sources/LifeApp/C.swift");
  const pbxproj = join(dir, "apps/ios/Life.xcodeproj/project.pbxproj");
  await Promise.all([
    mkdir(join(dir, "apps/ios/LifeWire/Sources/Wire"), { recursive: true }),
    mkdir(join(dir, "apps/mac/Sources/LifeApp"), { recursive: true }),
    mkdir(join(dir, "apps/ios/Life.xcodeproj"), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(unchanged, "struct A {}\n"),
    writeFile(modified, "struct B {}\n"),
    writeFile(removed, "struct C {}\n"),
    writeFile(pbxproj, "// project\n"),
  ]);
  runGitOk(dir, [
    "add",
    "apps/ios/LifeWire/Sources/Wire/A.swift",
    "apps/ios/LifeWire/Sources/Wire/B.swift",
    "apps/mac/Sources/LifeApp/C.swift",
  ]);
  await Promise.all(
    [unchanged, modified, removed, pbxproj].map((file) =>
      utimes(file, OLD_EPOCH, OLD_EPOCH)
    )
  );
  return { modified, pbxproj, removed, unchanged };
};

describe("swift-cache-mtimes", () => {
  it("restores mtimes only for content-matching Swift inputs", async () => {
    await withScratchDir("life-swift-mtimes-", async (dir) => {
      const { unchanged, modified, removed, pbxproj } =
        await seedSwiftRepo(dir);
      const { saved } = await saveSwiftCacheMtimes(dir);
      expect(saved).toBe(EXPECTED_SAVED);

      await Promise.all([
        utimes(unchanged, NOW_EPOCH, NOW_EPOCH),
        utimes(pbxproj, NOW_EPOCH, NOW_EPOCH),
        writeFile(modified, "struct B { let x = 1 }\n").then(() =>
          utimes(modified, NOW_EPOCH, NOW_EPOCH)
        ),
        rm(removed),
      ]);

      const summary = await restoreSwiftCacheMtimes(dir);
      expect(summary).toStrictEqual({
        restored: EXPECTED_RESTORED,
        skipped: EXPECTED_SKIPPED,
      });
      expect(await mtimeSecondsOf(unchanged)).toBe(OLD_EPOCH);
      expect(await mtimeSecondsOf(pbxproj)).toBe(OLD_EPOCH);
      expect(await mtimeSecondsOf(modified)).toBe(NOW_EPOCH);
    });
  });
});

describe("swift-cache-mtimes missing manifests", () => {
  it("ignores missing or corrupt manifests cleanly", async () => {
    await withScratchDir("life-swift-mtimes-missing-", async (dir) => {
      expect(await restoreSwiftCacheMtimes(dir)).toStrictEqual({
        restored: 0,
        skipped: 0,
      });
      await mkdir(join(dir, ".build"), { recursive: true });
      await writeFile(
        join(dir, ".build/swift-cache-mtimes.json"),
        "{not valid json"
      );
      expect(await restoreSwiftCacheMtimes(dir)).toStrictEqual({
        restored: 0,
        skipped: 0,
      });
    });
  });
});
