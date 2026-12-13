import { describe, expect, it } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MigrationRoots } from "../core/final-migration-contract";
import { inspectNaming, stageNaming, verifyNaming } from "./naming-migration";
import {
  inspectNamingStore,
  stageNamingStore,
  verifyNamingStore,
} from "./store/naming-store-step";

const withSnapshots = async (
  check: (source: MigrationRoots, staging: MigrationRoots) => Promise<void>
): Promise<void> => {
  const base = await mkdtemp(join(tmpdir(), "service-files-"));
  const snapshot = async (name: string): Promise<MigrationRoots> => {
    const machine = join(base, name);
    const state = join(machine, "state");
    const ownerData = join(machine, "owner");
    await mkdir(join(state, "desk"), { recursive: true });
    await mkdir(ownerData);
    await writeFile(join(state, "settings.json"), '{"desk":{"off":true}}');
    return { finalState: join(base, "destination"), machine, ownerData, state };
  };
  try {
    await check(await snapshot("prepared"), await snapshot("staging"));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
};

describe("staged service files", (): void => {
  it("preserves project lockfiles", async (): Promise<void> => {
    await withSnapshots(async (source, staging): Promise<void> => {
      const project = "worktrees/project";
      await Promise.all(
        [source, staging].map(async (roots): Promise<void> => {
          const dir = join(roots.state, "desk", project);
          await mkdir(dir, { recursive: true });
          await writeFile(join(dir, "bun.lock"), "project dependencies");
        })
      );
      expect((await stageNaming(source, staging)).blockers).toStrictEqual([]);
      expect(
        await readFile(
          join(staging.state, "agent-service", project, "bun.lock"),
          "utf8"
        )
      ).toBe("project dependencies");
      expect((await verifyNaming(staging)).blockers).toStrictEqual([]);
    });
  });

  it("rejects key directories before any rename and during verification", async (): Promise<void> => {
    await withSnapshots(async (source, staging): Promise<void> => {
      await Promise.all(
        [source, staging].map(async (roots): Promise<void> => {
          await mkdir(join(roots.state, "desk", "desk.key"));
        })
      );
      const settings = join(staging.state, "settings.json");
      const before = await readFile(settings);
      expect(
        (await stageNaming(source, staging)).blockers.map((b): string => b.code)
      ).toContain("not_regular_file");
      expect(await readFile(settings)).toStrictEqual(before);
    });
  });
  it("rejects a directory at the converted key path", async (): Promise<void> => {
    await withSnapshots(async (source, staging): Promise<void> => {
      expect((await stageNaming(source, staging)).blockers).toStrictEqual([]);
      await mkdir(join(staging.state, "agent-service", "agent-service.key"));
      expect(
        (await verifyNaming(staging)).blockers.map((b): string => b.code)
      ).toContain("not_regular_file");
    });
  });

  it.each(["desk.lock", "agent-service.lock"])(
    "blocks the machine service lock %s",
    async (name: string): Promise<void> => {
      await withSnapshots(async (source): Promise<void> => {
        await writeFile(join(source.machine, name), "busy");
        expect(
          (await inspectNaming(source)).blockers.map((b): string => b.code)
        ).toContain("lock_file_present");
      });
    }
  );
});

describe("migration directory boundaries", (): void => {
  it("refuses an aliased parent before touching external settings or opening a store", async (): Promise<void> => {
    await withSnapshots(async (source, staging): Promise<void> => {
      const alias = join(staging.machine, "alias");
      await symlink(staging.machine, alias, "dir");
      const redirected = { ...staging, state: join(alias, "state") };
      const settings = join(staging.state, "settings.json");
      const before = await readFile(settings);

      const reports = await Promise.all([
        stageNaming(source, redirected),
        inspectNaming(redirected),
        verifyNaming(redirected),
        inspectNamingStore(redirected),
        stageNamingStore(source, redirected),
        verifyNamingStore(redirected),
      ]);
      expect(await readFile(settings)).toStrictEqual(before);
      for (const report of reports) {
        expect(report.blockers.map((b): string => b.code)).toContain(
          "symlink_not_allowed"
        );
        expect(JSON.stringify(report)).not.toContain(alias);
      }
    });
  });
  it.each(["memory", "ownerData"])(
    "reports only blocker codes for a file at %s",
    async (name: string): Promise<void> => {
      await withSnapshots(async (source, staging): Promise<void> => {
        const path = join(staging.ownerData, name);
        await writeFile(path, "private input");
        const invalid =
          name === "memory" ? staging : { ...staging, ownerData: path };
        const reports = await Promise.all([
          inspectNaming(invalid),
          stageNaming(source, invalid),
          verifyNaming(invalid),
        ]);
        for (const report of reports) {
          expect(report.blockers.map((b): string => b.code)).toContain(
            "not_directory"
          );
          expect(JSON.stringify(report)).not.toContain(staging.ownerData);
          expect(JSON.stringify(report)).not.toContain("private input");
        }
      });
    }
  );
});
