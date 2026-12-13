import { describe, expect, it } from "bun:test";
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  MigrationReport,
  MigrationRoots,
} from "../core/final-migration-contract";
import { inspectNaming, stageNaming, verifyNaming } from "./naming-migration";
import { modeBitsOf } from "./naming-migration-roots";

const MODE_SECRET = 0o600;
const MODE_GROUP = 0o640;
const ZERO_COUNT = 0;
const ONE_COUNT = 1;
const TWO_COUNT = 2;
const LAST_INDEX = -1;

const makeRoots = async (
  prefix: string
): Promise<{ readonly base: string; readonly roots: MigrationRoots }> => {
  const base = await mkdtemp(join(tmpdir(), prefix));
  const state = join(base, "state");
  const ownerData = join(base, "owner-data");
  const machine = join(base, "machine");
  await Promise.all([
    mkdir(state, { recursive: true }),
    mkdir(ownerData, { recursive: true }),
    mkdir(machine, { recursive: true }),
  ]);
  return {
    base,
    roots: {
      finalState: join(base, "logical-final-state"),
      machine,
      ownerData,
      state,
    },
  };
};

const withPair = async (
  prefix: string,
  run: (src: MigrationRoots, stg: MigrationRoots) => Promise<void>
): Promise<void> => {
  const src = await makeRoots(`${prefix}src-`);
  const stg = await makeRoots(`${prefix}stg-`);
  const stgSameFinal: MigrationRoots = {
    ...stg.roots,
    finalState: src.roots.finalState,
  };
  try {
    await run(src.roots, stgSameFinal);
  } finally {
    await Promise.all([
      rm(src.base, { force: true, recursive: true }),
      rm(stg.base, { force: true, recursive: true }),
    ]);
  }
};

const writeDay = async (
  roots: MigrationRoots,
  name: string,
  data: unknown,
  mode = MODE_SECRET
): Promise<string> => {
  const dir = join(roots.state, "spending");
  await mkdir(dir, { recursive: true });
  const filePath = join(dir, name);
  await writeFile(filePath, `${JSON.stringify(data, undefined, TWO_COUNT)}\n`, {
    mode,
  });
  await chmod(filePath, mode);
  return filePath;
};

const SAMPLE_V1_DAY = {
  byKind: [
    {
      billedUsd: 4.5,
      calls: 3,
      equivalentUsd: 1.25,
      kind: "turn",
      tokens: 900,
    },
  ],
  byProvider: [
    {
      basis: "billed",
      billedUsd: 4.5,
      calls: 2,
      equivalentUsd: 0,
      provider: "apify",
      reported: true,
      tokens: 0,
    },
    {
      basis: "equivalent",
      billedUsd: 0,
      calls: 1,
      equivalentUsd: 1.25,
      provider: "claude",
      reported: false,
      tokens: 900,
    },
    {
      billedUsd: 0,
      calls: 1,
      equivalentUsd: 0,
      note: "keep-evidence",
      provider: "local",
      tokens: 50,
    },
  ],
  day: "2026-12-10",
  extraEvidence: "unchanged",
  unsettled: 2,
};

const SAMPLE_NEUTRAL_DAY = {
  byProvider: [],
  day: "2026-12-11",
};

const EXPECTED_V2_DAY: Record<string, unknown> = {
  byKind: SAMPLE_V1_DAY.byKind,
  byProvider: [
    {
      basis: "meteredUsageCost",
      billedUsd: 4.5,
      calls: 2,
      equivalentUsd: 0,
      hasCompleteCostData: true,
      provider: "apify",
      tokens: 0,
    },
    {
      basis: "estimatedListPriceCost",
      billedUsd: 0,
      calls: 1,
      equivalentUsd: 1.25,
      hasCompleteCostData: false,
      provider: "claude",
      tokens: 900,
    },
    {
      billedUsd: 0,
      calls: 1,
      equivalentUsd: 0,
      note: "keep-evidence",
      provider: "local",
      tokens: 50,
    },
  ],
  day: "2026-12-10",
  extraEvidence: "unchanged",
  unsettled: 2,
};

const MIXED_COLLISION_DAY = {
  byProvider: [
    {
      basis: "billed",
      hasCompleteCostData: true,
      provider: "apify",
      reported: true,
    },
  ],
  day: "2026-12-10",
};

const codesOf = (report: MigrationReport): string[] =>
  report.blockers.map((b): string => b.code);

const seedBothDays = async (
  src: MigrationRoots,
  stg: MigrationRoots
): Promise<void> => {
  await Promise.all([
    writeDay(src, "2026-12-10.json", SAMPLE_V1_DAY, MODE_SECRET),
    writeDay(src, "2026-12-11.json", SAMPLE_NEUTRAL_DAY, MODE_GROUP),
    writeDay(stg, "2026-12-10.json", SAMPLE_V1_DAY, MODE_SECRET),
    writeDay(stg, "2026-12-11.json", SAMPLE_NEUTRAL_DAY, MODE_GROUP),
  ]);
};

describe("unknown spending basis", (): void => {
  for (const basis of ["custom_tier", "constructor", "__proto__", 1]) {
    it(`refuses unsupported basis ${basis} without rewriting the file`, async (): Promise<void> => {
      await withPair("spend-invalid-", async (src, stg): Promise<void> => {
        const file = await writeDay(stg, "2026-12-10.json", {
          byProvider: [{ basis }],
        });
        const before = await readFile(file);
        expect(codesOf(await stageNaming(src, stg))).toContain(
          "unknown_spending_basis"
        );
        expect(await readFile(file)).toStrictEqual(before);
      });
    });
  }
});
describe("n4 spending conversion lifecycle and preservation", () => {
  it("converts basis and reported, preserves unknown/missing/totals/modes, and repeats cleanly", async (): Promise<void> => {
    await withPair("spend-ok-", async (src, stg): Promise<void> => {
      await seedBothDays(src, stg);
      const srcBefore = await readFile(
        join(src.state, "spending", "2026-12-10.json"),
        "utf8"
      );
      const reports = [
        await inspectNaming(src),
        await stageNaming(src, stg),
        await verifyNaming(stg),
        await stageNaming(src, stg),
      ];
      expect(reports.map((r) => r.blockers)).toStrictEqual([[], [], [], []]);
      expect(reports[ONE_COUNT]?.counts).toMatchObject({
        "n4.spending.files_rewritten": ONE_COUNT,
        "n4.spending.providers_rewritten": TWO_COUNT,
      });
      expect(
        reports.at(LAST_INDEX)?.counts["n4.spending.files_rewritten"]
      ).toBe(ZERO_COUNT);
      expect(
        JSON.parse(
          await readFile(join(stg.state, "spending", "2026-12-10.json"), "utf8")
        )
      ).toStrictEqual(EXPECTED_V2_DAY);
      expect([
        modeBitsOf(
          (await stat(join(stg.state, "spending", "2026-12-10.json"))).mode
        ),
        modeBitsOf(
          (await stat(join(stg.state, "spending", "2026-12-11.json"))).mode
        ),
      ]).toStrictEqual([MODE_SECRET, MODE_GROUP]);
      expect(
        await readFile(join(src.state, "spending", "2026-12-10.json"), "utf8")
      ).toBe(srcBefore);
    });
  });
});

describe("n4 spending collisions, mixed versions, and link refusals", () => {
  it("refuses field collision, mixed row/file/cross-row versions, and retired verify", async (): Promise<void> => {
    await withPair("spend-mix-", async (src, stg): Promise<void> => {
      const filePath = await writeDay(
        stg,
        "2026-12-10.json",
        MIXED_COLLISION_DAY
      );
      const before = await readFile(filePath, "utf8");
      const codes = codesOf(await stageNaming(src, stg));
      expect(codes).toContain("spending_field_collision");
      expect(codes).toContain("mixed_spending_versions");
      expect(await readFile(filePath, "utf8")).toBe(before);

      await Promise.all([
        writeDay(stg, "2026-12-10.json", SAMPLE_V1_DAY),
        writeFile(
          join(stg.state, "settings.json"),
          '{"agentService":{"off":true}}\n'
        ),
      ]);
      expect(codesOf(await inspectNaming(stg))).toContain(
        "mixed_naming_versions"
      );
      expect(codesOf(await verifyNaming(stg))).toContain(
        "retired_spending_fields"
      );
    });
  });

  it("refuses hardlinks, symlinks, and unexpected entries inside spending", async (): Promise<void> => {
    await withPair("spend-links-", async (src, stg): Promise<void> => {
      const srcPath = await writeDay(src, "2026-12-10.json", SAMPLE_V1_DAY);
      await mkdir(join(stg.state, "spending"), { recursive: true });
      await link(srcPath, join(stg.state, "spending", "2026-12-10.json"));
      expect(codesOf(await stageNaming(src, stg))).toContain(
        "hardlink_not_allowed"
      );

      await unlink(join(stg.state, "spending", "2026-12-10.json"));
      await symlink(srcPath, join(stg.state, "spending", "2026-12-10.json"));
      await writeFile(join(stg.state, "spending", "notes.txt"), "bad");
      const codes = codesOf(await stageNaming(src, stg));
      expect(codes).toContain("symlink_not_allowed");
      expect(codes).toContain("unexpected_spending_entry");
    });
  });
});

describe("n4 spending parity against prepared snapshot", () => {
  it("refuses changed staging before writes and on repeat", async (): Promise<void> => {
    await withPair("spend-par-", async (src, stg): Promise<void> => {
      await seedBothDays(src, stg);
      const flipped = {
        ...SAMPLE_V1_DAY,
        byProvider: SAMPLE_V1_DAY.byProvider.map((entry) =>
          entry.provider === "claude" ? { ...entry, reported: true } : entry
        ),
      };
      const stgFile = await writeDay(stg, "2026-12-10.json", flipped);
      const before = await readFile(stgFile, "utf8");
      expect(codesOf(await stageNaming(src, stg))).toContain(
        "spending_parity_mismatch"
      );
      expect(await readFile(stgFile, "utf8")).toBe(before);

      await writeDay(stg, "2026-12-10.json", SAMPLE_V1_DAY);
      expect((await stageNaming(src, stg)).blockers).toStrictEqual([]);
      await unlink(join(stg.state, "spending", "2026-12-11.json"));
      expect(codesOf(await stageNaming(src, stg))).toContain(
        "spending_parity_mismatch"
      );
    });
  });
});

const historyPath = (roots: MigrationRoots, isConverted = false): string =>
  join(
    roots.state,
    "watch",
    isConverted ? "seen-requests-for-owner.json" : "seen-decisions.json"
  );
const historyText =
  '{"open":["card"],"seen":{"card":"2026-01-01","subject":"2026-01-02"}}\n';
const seedHistory = async (roots: MigrationRoots): Promise<void> => {
  await mkdir(join(roots.state, "watch"));
  await writeFile(historyPath(roots), historyText, { mode: MODE_SECRET });
};

describe("notification history on isolated snapshots", () => {
  it("preserves seen subjects and pending removals byte for byte across retries", async () => {
    await withPair("life-history-", async (src, stg) => {
      await Promise.all([seedHistory(src), seedHistory(stg)]);
      expect((await verifyNaming(stg)).blockers.length).toBeGreaterThan(0);
      expect((await stageNaming(src, stg)).blockers).toStrictEqual([]);
      expect((await stageNaming(src, stg)).blockers).toStrictEqual([]);
      expect((await verifyNaming(stg)).blockers).toStrictEqual([]);
      expect(await readFile(historyPath(src), "utf8")).toBe(historyText);
      expect(await readFile(historyPath(stg, true), "utf8")).toBe(historyText);
      expect(modeBitsOf((await stat(historyPath(stg, true))).mode)).toBe(
        MODE_SECRET
      );
    });
  });
  it("preserves absence and refuses collisions or changed notification history before conversion", async () => {
    await withPair("life-history-", async (src, stg) => {
      expect((await stageNaming(src, stg)).blockers).toStrictEqual([]);
      expect(await Bun.file(historyPath(stg, true)).exists()).toBe(false);
      await Promise.all([seedHistory(src), seedHistory(stg)]);
      await writeFile(historyPath(stg), '{"seen":{}}');
      expect(
        (await stageNaming(src, stg)).blockers.map((b) => b.code)
      ).toContain("notification_history_mismatch");
      await writeFile(historyPath(stg, true), historyText);
      expect(
        (await stageNaming(src, stg)).blockers.map((b) => b.code)
      ).toContain("notification_history_collision");
    });
  });
  it("rejects invalid records and links without touching source bytes", async () => {
    await withPair("life-history-", async (src, stg) => {
      await Promise.all([seedHistory(src), seedHistory(stg)]);
      await writeFile(historyPath(stg), '{"open":{},"seen":{}}');
      expect(
        (await stageNaming(src, stg)).blockers.map((b) => b.code)
      ).toContain("invalid_notification_history");
      await unlink(historyPath(stg));
      await link(historyPath(src), historyPath(stg));
      expect(
        (await stageNaming(src, stg)).blockers.map((b) => b.code)
      ).toContain("hardlink_not_allowed");
      expect(await readFile(historyPath(src), "utf8")).toBe(historyText);
    });
  });
});
