import { Database } from "bun:sqlite";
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
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCHEMA } from "../agent-service-reads/agent-service-schema";
import type {
  MigrationReport,
  MigrationRoots,
} from "../core/final-migration-contract";
import { openReadOnly, openWritable } from "../core/sqlite";
import { inspectNaming, stageNaming, verifyNaming } from "./naming-migration";
import { modeBitsOf } from "./naming-migration-roots";
import { copyNamingSnapshot } from "./test-support/copy-naming-snapshot";

type TestStoreAdapter = NonNullable<Parameters<typeof stageNaming>[2]>;

const MODE_SECRET = 0o600;
const MODE_FILE = 0o644;
const SQLITE_BUSY_MS = 5000;
const ZERO_COUNT = 0;
const ONE_COUNT = 1;
const TWO_COUNT = 2;

const makeRoots = async (
  prefix: string,
  layout: "disjoint" | "machine-parent" = "disjoint"
): Promise<{ readonly base: string; readonly roots: MigrationRoots }> => {
  const base = await mkdtemp(join(tmpdir(), prefix));
  const state = join(base, "state");
  const ownerData = join(base, "owner-data");
  const machine = layout === "machine-parent" ? base : join(base, "machine");
  await Promise.all([
    mkdir(state, { recursive: true }),
    mkdir(ownerData, { recursive: true }),
    mkdir(machine, { recursive: true }),
  ]);
  return {
    base,
    roots: {
      finalState: join(base, "logical-final-state-never-created"),
      machine,
      ownerData,
      state,
    },
  };
};

const withPair = async (
  prefix: string,
  run: (
    src: { readonly base: string; readonly roots: MigrationRoots },
    stg: { readonly base: string; readonly roots: MigrationRoots }
  ) => Promise<void>,
  layout: "disjoint" | "machine-parent" = "disjoint"
): Promise<void> => {
  const src = await makeRoots(`${prefix}src-`, layout);
  const stg = await makeRoots(`${prefix}stg-`, layout);
  try {
    await run(src, {
      ...stg,
      roots: { ...stg.roots, finalState: src.roots.finalState },
    });
  } finally {
    await Promise.all([
      rm(src.base, { force: true, recursive: true }),
      rm(stg.base, { force: true, recursive: true }),
    ]);
  }
};

const noopStore = (): TestStoreAdapter => ({
  inspect: async (): Promise<MigrationReport> =>
    await Promise.resolve({ blockers: [], counts: {} }),
  stage: async (): Promise<MigrationReport> =>
    await Promise.resolve({ blockers: [], counts: {} }),
  verify: async (): Promise<MigrationReport> =>
    await Promise.resolve({ blockers: [], counts: {} }),
});

const finalizeStandaloneDb = async (
  dbPath: string,
  mode: number
): Promise<void> => {
  await Promise.all([
    rm(`${dbPath}-wal`, { force: true }),
    rm(`${dbPath}-shm`, { force: true }),
    chmod(dbPath, mode),
  ]);
};

const createStoreSqlite = async (
  dbPath: string,
  marker: string
): Promise<void> => {
  const sqlite = openWritable(dbPath, SQLITE_BUSY_MS, { strict: true });
  try {
    sqlite.run("create table markers (id text primary key)");
    sqlite.run("insert into markers (id) values (?)", [marker]);
    sqlite.run("pragma wal_checkpoint(truncate)");
    sqlite.run("pragma journal_mode = delete");
  } finally {
    sqlite.close();
  }
  await finalizeStandaloneDb(dbPath, MODE_SECRET);
};

const readStoreMarker = (dbPath: string): string | undefined => {
  const sqlite = openReadOnly(dbPath);
  try {
    return sqlite
      .query<{ id: string }, []>("select id from markers limit 1")
      .get()?.id;
  } finally {
    sqlite.close();
  }
};

interface ReachSeed {
  readonly reads?: number;
  readonly source: string;
  readonly state: string;
  readonly why?: string;
}

const insertChatRows = (
  sqlite: ReturnType<typeof openWritable>,
  rows: readonly ReachSeed[]
): void => {
  sqlite.run(
    "create table network_reach (source text primary key, state text not null, why text, reads integer)"
  );
  sqlite.run("create table changes (seq integer primary key, kind text)");
  sqlite.run("insert into changes (seq, kind) values (1, 'msg')");
  for (const row of rows) {
    sqlite.run(
      "insert into network_reach (source, state, why, reads) values (?, ?, ?, ?)",
      [row.source, row.state, row.why ?? "", row.reads ?? ZERO_COUNT]
    );
  }
};

const createChatChangesDb = async (
  dbPath: string,
  rows: readonly ReachSeed[]
): Promise<void> => {
  const sqlite = openWritable(dbPath, SQLITE_BUSY_MS, { strict: true });
  try {
    insertChatRows(sqlite, rows);
    sqlite.run("pragma wal_checkpoint(truncate)");
    sqlite.run("pragma journal_mode = delete");
  } finally {
    sqlite.close();
  }
  await finalizeStandaloneDb(dbPath, MODE_FILE);
};

const readReachRows = (
  dbPath: string
): readonly {
  readonly reads: number;
  readonly source: string;
  readonly state: string;
  readonly why: string;
}[] => {
  const sqlite = openReadOnly(dbPath);
  try {
    return sqlite
      .query<{ reads: number; source: string; state: string; why: string }, []>(
        "select source, state, why, reads from network_reach order by source"
      )
      .all();
  } finally {
    sqlite.close();
  }
};

const buildV3Request = (id: string, asker: string, question: string): string =>
  JSON.stringify({
    asker,
    at: "2026-02-01T00:00:00Z",
    context: "Context",
    deadline: "2026-02-02T00:00:00Z",
    id,
    kind: "asked",
    links: [],
    onSilence: "drop",
    options: [
      { id: "yes", label: "Yes" },
      { id: "no", label: "No" },
    ],
    question,
    schemaVersion: 3,
    title: "Request",
  });

const buildLedgerAsk = (id: string, agent: string, note: string): string =>
  JSON.stringify({
    after: { agent, note },
    at: "2026-02-01T00:00:00Z",
    id,
    kind: "ask",
    result: "ok",
    schemaVersion: 1,
    target: "agent",
    via: "watch",
    why: "owner request",
  });

const SAMPLE_V2_HISTORICAL = JSON.stringify({
  at: "2026-01-01T00:00:00Z",
  id: "dec_000000000001",
  kind: "answered",
  options: ["yes"],
  schemaVersion: 2,
  via: "connector",
});
const SAMPLE_V3_DESK_ASK = buildV3Request(
  "dec_000000000002",
  "desk",
  'Keep "desk" in free text'
);
const SAMPLE_V3_AGENT_ASK = buildV3Request(
  "dec_000000000003",
  "agent-a",
  "Agent ask"
);
const SAMPLE_LEDGER_DESK = buildLedgerAsk(
  "entry_000000000001",
  "desk",
  'Quote "desk"'
);
const SAMPLE_LEDGER_AGENT = buildLedgerAsk(
  "entry_000000000002",
  "agent-a",
  "Other"
);

const populateV1StateFiles = async (
  roots: MigrationRoots,
  options: { readonly dbMarker: string; readonly settings: unknown }
): Promise<void> => {
  const v1Dir = join(roots.state, "desk");
  await Promise.all([
    mkdir(join(v1Dir, "doors"), { recursive: true }),
    mkdir(join(v1Dir, "pi"), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(
      join(roots.state, "settings.json"),
      `${JSON.stringify(options.settings, undefined, TWO_COUNT)}\n`,
      { mode: MODE_SECRET }
    ),
    createStoreSqlite(join(v1Dir, "desk.sqlite"), options.dbMarker),
    writeFile(join(v1Dir, "desk.key"), "secret-key-bytes", {
      mode: MODE_SECRET,
    }),
    writeFile(join(v1Dir, "doors", "agent-a.json"), '{"token":"t1"}\n', {
      mode: MODE_SECRET,
    }),
    writeFile(join(v1Dir, "pi", "terminal-launch.json"), '{"cmd":"pi"}\n'),
  ]);
  await Promise.all([
    chmod(join(roots.state, "settings.json"), MODE_SECRET),
    chmod(join(v1Dir, "desk.key"), MODE_SECRET),
    chmod(join(v1Dir, "doors", "agent-a.json"), MODE_SECRET),
  ]);
};

const populateV1Snapshot = async (
  roots: MigrationRoots,
  options: { readonly dbMarker: string; readonly settings: unknown }
): Promise<void> => {
  const memDir = join(roots.ownerData, "memory");
  await mkdir(memDir, { recursive: true });
  await Promise.all([
    populateV1StateFiles(roots, options),
    writeFile(
      join(memDir, "decisions.jsonl"),
      `${[SAMPLE_V2_HISTORICAL, SAMPLE_V3_DESK_ASK, SAMPLE_V3_AGENT_ASK].join("\n")}\n`,
      { mode: MODE_FILE }
    ),
    writeFile(
      join(memDir, "ledger.jsonl"),
      `${[SAMPLE_LEDGER_DESK, SAMPLE_LEDGER_AGENT].join("\n")}\n`,
      { mode: MODE_FILE }
    ),
    createChatChangesDb(join(roots.state, "chat-changes.sqlite"), [
      { reads: ONE_COUNT, source: "imessage", state: "down", why: "offline" },
      { source: "signal", state: "ready" },
      { source: "whatsapp", state: "ok", why: "pending" },
    ]),
  ]);
};

const blockerCodesOf = (report: MigrationReport): string[] =>
  report.blockers.map((blocker): string => blocker.code);

const doesExist = async (path: string): Promise<boolean> =>
  await stat(path)
    .then(() => true)
    .catch(() => false);

const buildTrackingStore = (events: string[]): TestStoreAdapter => ({
  inspect: async (roots: MigrationRoots): Promise<MigrationReport> => {
    const oldDb = join(roots.state, "desk", "desk.sqlite");
    const newDb = join(roots.state, "agent-service", "agent-service.sqlite");
    const isOld = await doesExist(oldDb);
    events.push(
      `inspect:${isOld ? "old" : "new"}:${readStoreMarker(isOld ? oldDb : newDb)}`
    );
    return { blockers: [], counts: { "n2.store.checked": ONE_COUNT } };
  },
  stage: async (
    _source: MigrationRoots,
    staging: MigrationRoots
  ): Promise<MigrationReport> => {
    const newDb = join(staging.state, "agent-service", "agent-service.sqlite");
    const hasOld = await doesExist(join(staging.state, "desk"));
    events.push(`stage:v1Dir=${hasOld}:${readStoreMarker(newDb)}`);
    return { blockers: [], counts: { "n2.store.migrated": ONE_COUNT } };
  },
  verify: (staging: MigrationRoots): Promise<MigrationReport> => {
    const newDb = join(staging.state, "agent-service", "agent-service.sqlite");
    events.push(`verify:${readStoreMarker(newDb)}`);
    return Promise.resolve({
      blockers: [],
      counts: { "n2.store.verified": ONE_COUNT },
    });
  },
});

interface UpgradeOutcome {
  readonly events: string[];
  readonly key: string;
  readonly ledgerLines: string[];
  readonly piJson: string;
  readonly reach: ReturnType<typeof readReachRows>;
  readonly reqLines: string[];
  readonly settings: unknown;
  readonly settingsMode: number;
  readonly srcMarker: string | undefined;
  readonly srcSettingsAfter: string;
  readonly srcSettingsBefore: string;
  readonly staged: MigrationReport;
  readonly stgMarker: string | undefined;
  readonly tokenJson: string;
  readonly verified: MigrationReport;
}

const readStagedFiles = async (
  stg: MigrationRoots
): Promise<
  readonly [string, number, string, string, string, string, string]
> => {
  const [settingsText, settingsStat, key, tokenJson, piJson, req, ledger] =
    await Promise.all([
      readFile(join(stg.state, "settings.json"), "utf8"),
      stat(join(stg.state, "settings.json")),
      readFile(join(stg.state, "agent-service", "agent-service.key"), "utf8"),
      readFile(
        join(
          stg.state,
          "agent-service",
          "session-tool-credentials",
          "agent-a.json"
        ),
        "utf8"
      ),
      readFile(
        join(stg.state, "agent-service", "pi", "terminal-launch.json"),
        "utf8"
      ),
      readFile(
        join(stg.ownerData, "memory", "requests-for-owner.jsonl"),
        "utf8"
      ),
      readFile(join(stg.ownerData, "memory", "ledger.jsonl"), "utf8"),
    ]);
  return [
    settingsText,
    modeBitsOf(settingsStat.mode),
    key,
    tokenJson,
    piJson,
    req,
    ledger,
  ];
};

const runRepairedUpgrade = async (
  src: MigrationRoots,
  stg: MigrationRoots
): Promise<UpgradeOutcome> => {
  const prepared = {
    dbMarker: "b1_repaired_v5",
    settings: {
      connector: { off: true },
      desk: { off: true },
      engine: "codex",
    },
  };
  await populateV1Snapshot(src, prepared);
  await copyNamingSnapshot(src, stg);
  const srcSettingsBefore = await readFile(
    join(src.state, "settings.json"),
    "utf8"
  );
  const events: string[] = [];
  const store = buildTrackingStore(events);
  const staged = await stageNaming(src, stg, store);
  const verified = await verifyNaming(stg, store);
  const [settingsText, settingsMode, key, tokenJson, piJson, req, ledger] =
    await readStagedFiles(stg);
  return {
    events,
    key,
    ledgerLines: ledger.trimEnd().split("\n"),
    piJson,
    reach: readReachRows(join(stg.state, "chat-changes.sqlite")),
    reqLines: req.trimEnd().split("\n"),
    settings: JSON.parse(settingsText),
    settingsMode,
    srcMarker: readStoreMarker(join(src.state, "desk", "desk.sqlite")),
    srcSettingsAfter: await readFile(join(src.state, "settings.json"), "utf8"),
    srcSettingsBefore,
    staged,
    stgMarker: readStoreMarker(
      join(stg.state, "agent-service", "agent-service.sqlite")
    ),
    tokenJson,
    verified,
  };
};

describe("naming-migration lifecycle", () => {
  it("handles a fresh empty install cleanly", async (): Promise<void> => {
    await withPair("naming-fresh-", async (src, stg): Promise<void> => {
      const store = noopStore();
      expect((await inspectNaming(src.roots, store)).blockers).toStrictEqual(
        []
      );
      expect(
        (await stageNaming(src.roots, stg.roots, store)).blockers
      ).toStrictEqual([]);
      expect((await verifyNaming(stg.roots, store)).blockers).toStrictEqual([]);
    });
  });

  it("is a zero-write no-op on already-migrated v2 staging", async (): Promise<void> => {
    await withPair("naming-rep-", async (src, stg): Promise<void> => {
      const prepared = { dbMarker: "v5_ok", settings: { desk: { off: true } } };
      await populateV1Snapshot(src.roots, prepared);
      await copyNamingSnapshot(src.roots, stg.roots);
      const store = noopStore();
      await stageNaming(src.roots, stg.roots, store);
      const repeat = await stageNaming(src.roots, stg.roots, store);
      expect(repeat.blockers).toStrictEqual([]);
      expect(repeat.counts).toMatchObject({
        "n1.settings.renamed": ZERO_COUNT,
        "n1.state.dir_renamed": ZERO_COUNT,
        "n3.ledger.rewritten": ZERO_COUNT,
        "n3.requests.rewritten": ZERO_COUNT,
        "n4.chat_changes.ok_to_unknown": ZERO_COUNT,
      });
      expect((await verifyNaming(stg.roots, store)).blockers).toStrictEqual([]);
    });
  });
});

describe("naming-migration in-place b1/b2 staging", () => {
  it("transforms repaired staging without copying source and inspects n2 before n1 move", async (): Promise<void> => {
    await withPair("naming-b12-", async (src, stg): Promise<void> => {
      const out = await runRepairedUpgrade(src.roots, stg.roots);
      expect([out.staged.blockers, out.verified.blockers]).toStrictEqual([
        [],
        [],
      ]);
      expect(out.events).toStrictEqual([
        "inspect:old:b1_repaired_v5",
        "stage:v1Dir=false:b1_repaired_v5",
        "verify:b1_repaired_v5",
      ]);
      expect(out.settings).toStrictEqual({
        agentService: { off: true },
        connector: { off: true },
        engine: "codex",
      });
      expect(out.settingsMode).toBe(MODE_SECRET);
      expect([out.stgMarker, out.srcMarker]).toStrictEqual([
        "b1_repaired_v5",
        "b1_repaired_v5",
      ]);
      expect(out.srcSettingsAfter).toBe(out.srcSettingsBefore);
    });
  });
});

describe("naming-migration data parity and privacy", () => {
  it("preserves bytes, typed jsonl rewrites, chat reach, and report privacy", async (): Promise<void> => {
    await withPair("naming-parity-", async (src, stg): Promise<void> => {
      const out = await runRepairedUpgrade(src.roots, stg.roots);
      expect([out.key, out.tokenJson, out.piJson]).toStrictEqual([
        "secret-key-bytes",
        '{"token":"t1"}\n',
        '{"cmd":"pi"}\n',
      ]);
      expect([out.reqLines[ZERO_COUNT], out.reqLines[TWO_COUNT]]).toStrictEqual(
        [SAMPLE_V2_HISTORICAL, SAMPLE_V3_AGENT_ASK]
      );
      expect(JSON.parse(out.reqLines[ONE_COUNT] ?? "{}")).toMatchObject({
        asker: "agent_service",
        question: 'Keep "desk" in free text',
      });
      expect(out.ledgerLines[ONE_COUNT]).toBe(SAMPLE_LEDGER_AGENT);
      expect(JSON.parse(out.ledgerLines[ZERO_COUNT] ?? "{}")).toMatchObject({
        after: { agent: "agent_service", note: 'Quote "desk"' },
      });
      expect(out.reach).toStrictEqual([
        { reads: ONE_COUNT, source: "imessage", state: "down", why: "offline" },
        { reads: ZERO_COUNT, source: "signal", state: "ready", why: "" },
        {
          reads: ZERO_COUNT,
          source: "whatsapp",
          state: "unknown",
          why: "pending",
        },
      ]);
      const reportText = JSON.stringify(out.staged);
      expect(reportText).not.toContain("secret-key-bytes");
      expect(reportText).not.toContain(stg.roots.state);
    });
  });
});

describe("naming-migration root safety", () => {
  it("refuses relative, overlapping, and symlink roots while allowing machine parent", async (): Promise<void> => {
    await withPair(
      "naming-roots-",
      async (src, stg): Promise<void> => {
        const store = noopStore();
        expect(
          (await stageNaming(src.roots, stg.roots, store)).blockers
        ).toStrictEqual([]);
        expect(
          blockerCodesOf(
            await inspectNaming(
              { ...src.roots, state: "relative/state" },
              store
            )
          )
        ).toContain("root_not_absolute");
        expect(
          blockerCodesOf(await stageNaming(src.roots, src.roots, store))
        ).toContain("source_staging_overlap");
        const symState = join(src.base, "sym-state");
        await symlink(src.roots.state, symState);
        expect(
          blockerCodesOf(
            await inspectNaming({ ...src.roots, state: symState }, store)
          )
        ).toContain("symlink_not_allowed");
      },
      "machine-parent"
    );
  });
});

describe("naming-migration link safety", () => {
  it("refuses hardlinks in staging before any write, keeping source untouched", async (): Promise<void> => {
    await withPair("naming-hard-", async (src, stg): Promise<void> => {
      await populateV1Snapshot(src.roots, {
        dbMarker: "src_db",
        settings: { desk: { off: false } },
      });
      await Promise.all([
        link(
          join(src.roots.state, "settings.json"),
          join(stg.roots.state, "settings.json")
        ),
        link(
          join(src.roots.state, "chat-changes.sqlite"),
          join(stg.roots.state, "chat-changes.sqlite")
        ),
      ]);
      const report = await stageNaming(src.roots, stg.roots, noopStore());
      expect(blockerCodesOf(report)).toContain("hardlink_not_allowed");
      expect(
        readReachRows(join(src.roots.state, "chat-changes.sqlite"))[TWO_COUNT]
          ?.state
      ).toBe("ok");
    });
  });

  it("refuses symlink escape in staging state tree before n2 inspect or any write", async (): Promise<void> => {
    await withPair("naming-sym-", async (src, stg): Promise<void> => {
      await populateV1Snapshot(stg.roots, {
        dbMarker: "sym_db",
        settings: { desk: { off: false } },
      });
      await symlink(src.roots.state, join(stg.roots.state, "desk", "escape"));
      let wasStoreInspected = false;
      const report = await stageNaming(src.roots, stg.roots, {
        ...noopStore(),
        inspect: async (): Promise<MigrationReport> => {
          wasStoreInspected = true;
          return await Promise.resolve({ blockers: [], counts: {} });
        },
      });
      expect(blockerCodesOf(report)).toContain("symlink_not_allowed");
      expect(wasStoreInspected).toBe(false);
    });
  });
});

describe("naming-migration n1/n2 preflight refusals", () => {
  it("stops before moving n1 files when n2 store inspection blocks", async (): Promise<void> => {
    await withPair("naming-n2blk-", async (src, stg): Promise<void> => {
      await populateV1Snapshot(stg.roots, {
        dbMarker: "old_v4",
        settings: { desk: { off: false } },
      });
      const report = await stageNaming(src.roots, stg.roots, {
        ...noopStore(),
        inspect: async (): Promise<MigrationReport> =>
          await Promise.resolve({
            blockers: [{ code: "store_below_v5", step: "naming.n2.store" }],
            counts: {},
          }),
      });
      expect(blockerCodesOf(report)).toContain("store_below_v5");
      expect(
        await doesExist(join(stg.roots.state, "desk", "desk.sqlite"))
      ).toBe(true);
      expect(await doesExist(join(stg.roots.state, "agent-service"))).toBe(
        false
      );
    });
  });

  it("refuses mixed settings, locks, sidecars, and corrupt sqlite", async (): Promise<void> => {
    await withPair("naming-bad1-", async (src, stg): Promise<void> => {
      await populateV1Snapshot(stg.roots, {
        dbMarker: "db",
        settings: { agentService: { off: true }, desk: { off: false } },
      });
      await Promise.all([
        writeFile(join(stg.roots.state, "desk.lock"), "123"),
        writeFile(join(stg.roots.state, "desk", "desk.sqlite-wal"), "wal"),
        writeFile(join(stg.roots.state, "chat-changes.sqlite"), "not-sqlite"),
      ]);
      const codes = blockerCodesOf(
        await stageNaming(src.roots, stg.roots, noopStore())
      );
      expect(codes).toContain("settings_mixed_keys");
      expect(codes).toContain("lock_file_present");
      expect(codes).toContain("sqlite_sidecar_present");
      expect(codes).toContain("sqlite_corrupt");
    });
  });
});

describe("naming-migration n3/n4 and verify refusals", () => {
  it("refuses torn jsonl, reserved collisions, mixed versions, and bad chat reach", async (): Promise<void> => {
    await withPair("naming-bad3-", async (src, stg): Promise<void> => {
      await mkdir(join(stg.roots.ownerData, "memory"), { recursive: true });
      await Promise.all([
        writeFile(
          join(stg.roots.state, "settings.json"),
          '{"agentService":{"off":true}}\n'
        ),
        writeFile(
          join(stg.roots.ownerData, "memory", "decisions.jsonl"),
          `${buildV3Request("dec_000000000099", "agent_service", "Collision")}\n`
        ),
        writeFile(
          join(stg.roots.ownerData, "memory", "ledger.jsonl"),
          '{"kind":"note"}'
        ),
        createChatChangesDb(join(stg.roots.state, "chat-changes.sqlite"), [
          { source: "a", state: "ok" },
          { source: "b", state: "unknown" },
          { source: "c", state: "bogus" },
        ]),
      ]);
      const codes = blockerCodesOf(
        await stageNaming(src.roots, stg.roots, noopStore())
      );
      expect(codes).toContain("reserved_name_collision");
      expect(codes).toContain("jsonl_torn_tail");
      expect(codes).toContain("mixed_naming_versions");
      expect(codes).toContain("mixed_network_reach_states");
      expect(codes).toContain("invalid_network_reach_state");
    });
  });

  it("fails verifyNaming when retired v1 artifacts remain in staging", async (): Promise<void> => {
    await withPair("naming-ver-", async (_src, stg): Promise<void> => {
      await populateV1Snapshot(stg.roots, {
        dbMarker: "v5",
        settings: { desk: { off: false } },
      });
      const codes = blockerCodesOf(await verifyNaming(stg.roots, noopStore()));
      expect(codes).toContain("retired_settings_key");
      expect(codes).toContain("retired_state_dir_present");
      expect(codes).toContain("retired_requests_file_present");
      expect(codes).toContain("retired_actor_present");
      expect(codes).toContain("retired_network_reach_state");
    });
  });
});

const prepareSnapshot = async (roots: MigrationRoots): Promise<void> => {
  await populateV1Snapshot(roots, {
    dbMarker: "prepared",
    settings: { desk: { off: true } },
  });
  const db = new Database(join(roots.state, "desk", "desk.sqlite"), {
    strict: true,
  });
  try {
    db.run("drop table markers");
    db.run(SCHEMA);
    db.run("pragma user_version = 5");
  } finally {
    db.close();
  }
};

const conversionEvidence = async (
  prepared: MigrationRoots,
  staged: MigrationRoots
): Promise<{ blockers: MigrationReport["blockers"]; unchanged: boolean }> => {
  const inspection = await inspectNaming(prepared);
  const conversion = await stageNaming(prepared, staged);
  const verified = await verifyNaming(staged);
  const target = join(staged.state, "agent-service", "agent-service.sqlite");
  const converted = await readFile(target);
  const repeat = await stageNaming(prepared, staged);
  return {
    blockers: [inspection, conversion, verified, repeat].flatMap(
      (r) => r.blockers
    ),
    unchanged: converted.equals(await readFile(target)),
  };
};

describe("prepared snapshot with the real store step", () => {
  it("converts a prepared store alongside settings, memory and reach exactly once", async () => {
    await withPair("life-naming-real-", async (src, stg) => {
      await prepareSnapshot(src.roots);
      await copyNamingSnapshot(src.roots, stg.roots);
      const path = join(src.roots.state, "desk", "desk.sqlite");
      const before = await readFile(path);
      expect(await conversionEvidence(src.roots, stg.roots)).toStrictEqual({
        blockers: [],
        unchanged: true,
      });
      expect(await readFile(path)).toStrictEqual(before);
      expect(await doesExist(src.roots.finalState)).toBe(false);
    });
  });
  it("refuses a different logical destination before changing the copy", async () => {
    await withPair("life-naming-target-", async (src, stg) => {
      const other = { ...stg.roots, finalState: join(stg.base, "other") };
      expect(blockerCodesOf(await stageNaming(src.roots, other))).toContain(
        "logical_destination_mismatch"
      );
    });
  });
});
