import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { gitOut } from "@life/server/src/core/git";
import { testWorkspace } from "../shared/test-workspace";
import {
  checkLaneOf,
  hasPassed,
  hasPassedWhole,
  readCleanTree,
  recordPassed,
} from "./check-trees";

const BASE_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const BASE_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

const commitFile = async (
  repo: string,
  relPath: string,
  content: string,
  message: string
): Promise<string> => {
  await Bun.write(join(repo, relPath), content);
  gitOut(repo, ["add", "."]);
  gitOut(repo, ["commit", "-qm", message]);
  return gitOut(repo, ["rev-parse", "HEAD"]);
};

const setupOtaRepo = async (
  repo: string
): Promise<{ base1: string; cacheFile: string; tree: string }> => {
  gitOut(repo, ["init", "-q"]);
  gitOut(repo, ["config", "user.email", "test@example.test"]);
  gitOut(repo, ["config", "user.name", "Test"]);
  const base1 = await commitFile(repo, "README.md", "base", "base");
  gitOut(repo, ["update-ref", "refs/remotes/origin/main", base1]);
  gitOut(repo, ["checkout", "-qb", "ota-fix"]);
  await commitFile(
    repo,
    "scripts/release/ota-server.ts",
    "export const x = 1;\n",
    "ota"
  );
  const tree = readCleanTree(repo) ?? "";
  const cacheFile = join(
    gitOut(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    "life-check-passed"
  );
  return { base1, cacheFile, tree };
};

describe("scripts-isolated cache binding", (): void => {
  it("binds scriptsBase passes to exact base and never suppresses full runs", async (): Promise<void> => {
    using dir = testWorkspace();
    const { base1, tree } = await setupOtaRepo(dir.path);
    recordPassed(dir.path, tree, {
      full: false,
      platform: "darwin",
      scriptsBase: base1,
      swift: false,
    });
    expect(
      hasPassed(dir.path, tree, {
        full: false,
        platform: "darwin",
        scriptsBase: base1,
        swift: false,
      })
    ).toBe(true);
    expect(
      hasPassed(dir.path, tree, {
        full: false,
        platform: "darwin",
        scriptsBase: BASE_B,
        swift: false,
      })
    ).toBe(false);
    expect(
      hasPassed(dir.path, tree, {
        full: true,
        platform: "darwin",
        swift: false,
      })
    ).toBe(false);
    expect(hasPassedWhole(dir.path, tree)).toBe(false);
    expect(hasPassedWhole(dir.path, tree, { scriptsBase: base1 })).toBe(true);
    expect(hasPassedWhole(dir.path, tree, { scriptsBase: BASE_B })).toBe(false);
  });
});

describe("scripts-isolated lane selection", (): void => {
  it("uses light lane only for non-full landings matching base", async (): Promise<void> => {
    using dir = testWorkspace();
    const { base1, tree } = await setupOtaRepo(dir.path);
    recordPassed(dir.path, tree, {
      full: false,
      platform: "darwin",
      scriptsBase: base1,
      swift: false,
    });
    expect(
      checkLaneOf(dir.path, {
        full: false,
        landing: true,
        platform: "darwin",
        unlessPassed: true,
      })
    ).toBe("light");
    expect(
      checkLaneOf(dir.path, {
        full: true,
        landing: true,
        platform: "darwin",
        unlessPassed: true,
      })
    ).toBe("land");
  });
});

describe("scripts-isolated cache invalidation on base move", (): void => {
  it("invalidates scriptsBase cache in checkLaneOf when origin/main moves", async (): Promise<void> => {
    using dir = testWorkspace();
    const { base1 } = await setupOtaRepo(dir.path);
    gitOut(dir.path, ["checkout", "-q", "main"]);
    const base2 = await commitFile(dir.path, "README.md", "base2", "base2");
    gitOut(dir.path, ["update-ref", "refs/remotes/origin/main", base2]);
    gitOut(dir.path, ["checkout", "-q", "ota-fix"]);
    gitOut(dir.path, ["merge", "-q", "--no-edit", "main"]);
    const movedTree = readCleanTree(dir.path) ?? "";
    recordPassed(dir.path, movedTree, {
      full: false,
      platform: "darwin",
      scriptsBase: base1,
      swift: false,
    });
    expect(
      checkLaneOf(dir.path, {
        full: false,
        landing: true,
        platform: "darwin",
        unlessPassed: true,
      })
    ).toBe("land");
  });
});

describe("scripts-isolated cache recording order and legacy format", (): void => {
  it("preserves whole coverage across recording orders", async (): Promise<void> => {
    using dir = testWorkspace();
    const { base1, tree } = await setupOtaRepo(dir.path);
    recordPassed(dir.path, tree, {
      full: false,
      platform: "darwin",
      scriptsBase: base1,
      swift: false,
    });
    recordPassed(dir.path, tree, {
      full: false,
      platform: "darwin",
      swift: false,
    });
    expect(hasPassedWhole(dir.path, tree, { scriptsBase: base1 })).toBe(true);
    expect(hasPassedWhole(dir.path, tree)).toBe(false);
    recordPassed(dir.path, tree, {
      full: true,
      platform: "darwin",
      swift: false,
    });
    recordPassed(dir.path, tree, {
      full: false,
      platform: "darwin",
      scriptsBase: BASE_A,
      swift: false,
    });
    expect(hasPassedWhole(dir.path, tree)).toBe(true);
  });

  it("supports legacy 4-field entries and rejects malformed scriptsBase", async (): Promise<void> => {
    using dir = testWorkspace();
    const { base1, cacheFile, tree } = await setupOtaRepo(dir.path);
    await Bun.write(cacheFile, `${tree} full=1 platform=darwin swift=0\n`);
    expect(hasPassedWhole(dir.path, tree)).toBe(true);
    expect(hasPassedWhole(dir.path, tree, { scriptsBase: base1 })).toBe(true);
    await Bun.write(
      cacheFile,
      `${tree} full=0 platform=darwin swift=0 scriptsBase=not-a-sha\n`
    );
    expect(hasPassedWhole(dir.path, tree, { scriptsBase: base1 })).toBe(false);
  });
});
