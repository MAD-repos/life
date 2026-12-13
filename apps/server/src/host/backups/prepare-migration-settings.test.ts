import { describe, expect, it } from "bun:test";
import { mkdtempDisposable, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isConnectorOn, Settings } from "../../core/settings";
import { withMigrationLock } from "./final-migration";
import { prepareMigrationSettings } from "./prepare-migration-settings";

describe("migration-settings-preservation", (): void => {
  it("removes only retired paths and keeps an explicit opt-out", (): void => {
    const raw = {
      agents: [],
      notifications: false,
      aura: false,
      connector: false,
      desk: { off: true, handOut: false, asksAnsweredBy: "worker" },
      personal: { relationshipReads: [], aboutMe: {} },
      voice: { backups: false, speakers: true },
      deviceNames: { agents: "Tablet" },
    };
    const original = structuredClone(raw);
    const { settings, counts } = prepareMigrationSettings(raw);
    expect(raw).toStrictEqual(original);
    expect(settings).toStrictEqual({
      connector: { off: true },
      desk: { off: true },
      personal: { aboutMe: {} },
      voice: { speakers: true },
      deviceNames: { agents: "Tablet" },
    });
    expect(isConnectorOn(currentSettings(settings))).toBe(false);
    expect(Object.values(counts)).toStrictEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    const repeated = prepareMigrationSettings(settings);
    expect(repeated.settings).toStrictEqual(settings);
    expect(
      Object.values(repeated.counts).every((n: number): boolean => n === 0)
    ).toBe(true);
  });

  it("keeps absent and configured services without injecting defaults", (): void => {
    for (const raw of [
      {},
      { connector: { origin: "https://example.org", off: false } },
      { connector: { off: true } },
    ]) {
      expect(prepareMigrationSettings(raw).settings).toStrictEqual(raw);
    }
    expect(
      isConnectorOn(Settings.parse(prepareMigrationSettings({}).settings))
    ).toBe(true);
  });

  it("never recovers corrupt settings as defaults", (): void => {
    for (const raw of [false, [], { desk: {}, agentService: {} }]) {
      expect(() => prepareMigrationSettings(raw)).toThrow();
    }
    for (const raw of [
      { connector: true },
      { voice: [] },
      { unknownOption: 1 },
    ]) {
      expect(
        Settings.safeParse(prepareMigrationSettings(raw).settings).success
      ).toBe(false);
    }
  });
});

describe("service-history-preservation writer exclusion", (): void => {
  it("refuses a competing writer and releases the scratch lock after failure", async (): Promise<void> => {
    await using dir = await mkdtempDisposable(join(tmpdir(), "snapshot-lock-"));
    const root = dir.path;
    const held = await withMigrationLock(root, () =>
      withMigrationLock(root, () =>
        Promise.reject(new Error("unexpected writer"))
      )
    );
    expect(held.blockers).toStrictEqual([
      { code: "writer_active", step: "snapshot" },
    ]);
    await expect(
      withMigrationLock(root, () => Promise.reject(new Error("interrupted")))
    ).rejects.toThrow("interrupted");
    expect(await readdir(root)).toStrictEqual([]);
  });
});

const currentSettings = ({
  desk,
  ...other
}: Record<string, unknown>): Settings =>
  Settings.parse({ ...other, agentService: desk });
