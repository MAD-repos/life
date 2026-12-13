import { describe, expect, it } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  unlink,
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
import { RETIRED_MATTER_CORRECTION_KINDS } from "../records/correction";
import { inspectNaming, stageNaming, verifyNaming } from "./naming-migration";
import { stageServiceHistory } from "./store/preserve-service-history";
import { copyNamingSnapshot } from "./test-support/copy-naming-snapshot";

type TestStoreAdapter = NonNullable<Parameters<typeof stageNaming>[2]>;

const MODE_SECRET = 0o600;
const MODE_FILE = 0o644;
const SQLITE_BUSY_MS = 5000;
const ZERO_COUNT = 0;
const ONE_COUNT = 1;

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

const finalizeDb = async (dbPath: string, mode: number): Promise<void> => {
  await Promise.all([
    rm(`${dbPath}-wal`, { force: true }),
    rm(`${dbPath}-shm`, { force: true }),
    chmod(dbPath, mode),
  ]);
};

const createPreparedV5Store = async (dbPath: string): Promise<void> => {
  const sqlite = openWritable(dbPath, SQLITE_BUSY_MS, { strict: true });
  try {
    sqlite.run(SCHEMA);
    sqlite.run("pragma user_version = 5");
    sqlite.run("pragma wal_checkpoint(truncate)");
    sqlite.run("pragma journal_mode = delete");
  } finally {
    sqlite.close();
  }
  await finalizeDb(dbPath, MODE_SECRET);
};

const createChatDb = async (
  dbPath: string,
  whatsappState: string
): Promise<void> => {
  const sqlite = openWritable(dbPath, SQLITE_BUSY_MS, { strict: true });
  try {
    sqlite.run(
      "create table network_reach (source text primary key, state text not null, why text, reads integer)"
    );
    sqlite.run(
      "insert into network_reach (source, state, why, reads) values ('whatsapp', ?, 'pending', 0)",
      [whatsappState]
    );
    sqlite.run("pragma wal_checkpoint(truncate)");
    sqlite.run("pragma journal_mode = delete");
  } finally {
    sqlite.close();
  }
  await finalizeDb(dbPath, MODE_FILE);
};

const LEDGER_OLD_LINE = JSON.stringify({
  after: { agent: "desk", note: "old actor" },
  at: "2026-02-01T00:00:00Z",
  id: "entry_000000000011",
  kind: "ask",
  result: "ok",
  schemaVersion: 1,
  target: "agent",
  via: "watch",
  why: "owner request",
});

const LEDGER_RESERVED_LINE = JSON.stringify({
  after: { agent: "agent_service", note: "reserved actor" },
  at: "2026-02-02T00:00:00Z",
  id: "entry_000000000012",
  kind: "ask",
  result: "ok",
  schemaVersion: 1,
  target: "agent",
  via: "watch",
  why: "owner request",
});

const REQUEST_ASKED_LINE = JSON.stringify({
  asker: "desk",
  at: "2026-02-01T00:00:00Z",
  context: "Draft send",
  deadline: "2026-02-02T00:00:00Z",
  id: "dec_000000000011",
  kind: "asked",
  links: [],
  onSilence: "drop",
  options: [
    { id: "send", label: "Send", outgoing: true },
    { id: "drop", label: "Drop" },
  ],
  question: "Send reply?",
  schemaVersion: 3,
  title: "Reply",
});

const REQUEST_SEND_OUTCOME_LINE = JSON.stringify({
  at: "2026-02-01T00:05:00Z",
  id: "dec_000000000011",
  kind: "answered",
  options: ["send"],
  schemaVersion: 3,
  via: "connector",
});

const populatePreparedSnapshot = async (
  roots: MigrationRoots
): Promise<void> => {
  const settingsJson = `${JSON.stringify(
    { connector: { off: true }, desk: { off: true }, engine: "claude" },
    undefined,
    2
  )}\n`;
  const oldDir = join(roots.state, "desk");
  const memDir = join(roots.ownerData, "memory");
  await Promise.all([
    mkdir(join(oldDir, "doors"), { recursive: true }),
    mkdir(memDir, { recursive: true }),
  ]);
  await Promise.all([
    writeFile(join(roots.state, "settings.json"), settingsJson, {
      mode: MODE_SECRET,
    }),
    createPreparedV5Store(join(oldDir, "desk.sqlite")),
    writeFile(join(oldDir, "desk.key"), "key-bytes", { mode: MODE_SECRET }),
    writeFile(join(oldDir, "doors", "agent-a.json"), '{"token":"tok-1"}\n', {
      mode: MODE_SECRET,
    }),
    writeFile(
      join(memDir, "decisions.jsonl"),
      `${[REQUEST_ASKED_LINE, REQUEST_SEND_OUTCOME_LINE].join("\n")}\n`,
      { mode: MODE_FILE }
    ),
    writeFile(join(memDir, "ledger.jsonl"), `${LEDGER_OLD_LINE}\n`, {
      mode: MODE_FILE,
    }),
    createChatDb(join(roots.state, "chat-changes.sqlite"), "ok"),
  ]);
  await Promise.all([
    chmod(join(roots.state, "settings.json"), MODE_SECRET),
    chmod(join(oldDir, "desk.key"), MODE_SECRET),
    chmod(join(oldDir, "doors", "agent-a.json"), MODE_SECRET),
  ]);
};

const preparePair = async (
  src: MigrationRoots,
  stg: MigrationRoots
): Promise<void> => {
  await populatePreparedSnapshot(src);
  await copyNamingSnapshot(src, stg);
};

const blockerCodesOf = (report: MigrationReport): string[] =>
  report.blockers.map((b): string => b.code);

const doesExist = async (path: string): Promise<boolean> =>
  await stat(path)
    .then(() => true)
    .catch(() => false);

describe("f1 ledger reserved-name collision without other version markers", () => {
  it("refuses ledger containing both old and reserved actors in inspect, stage, and verify", async (): Promise<void> => {
    await withPair("f1-ledger-", async (src, stg): Promise<void> => {
      const content = `${[LEDGER_OLD_LINE, LEDGER_RESERVED_LINE].join("\n")}\n`;
      await Promise.all([
        mkdir(join(src.ownerData, "memory"), { recursive: true }),
        mkdir(join(stg.ownerData, "memory"), { recursive: true }),
      ]);
      await Promise.all([
        writeFile(join(src.ownerData, "memory", "ledger.jsonl"), content),
        writeFile(join(stg.ownerData, "memory", "ledger.jsonl"), content),
      ]);
      const inspected = await inspectNaming(src);
      const staged = await stageNaming(src, stg);
      const verified = await verifyNaming(stg);
      expect(blockerCodesOf(inspected)).toContain("reserved_name_collision");
      expect(blockerCodesOf(staged)).toContain("reserved_name_collision");
      expect(blockerCodesOf(verified)).toContain("reserved_name_collision");
      expect(
        await readFile(join(stg.ownerData, "memory", "ledger.jsonl"), "utf8")
      ).toBe(content);
    });
  });
});

describe("f1 converted store verification on repeat", () => {
  it("validates converted v2 store via store.verify on repeat and refuses failures", async (): Promise<void> => {
    await withPair("f1-rep-store-", async (src, stg): Promise<void> => {
      await preparePair(src, stg);
      expect((await stageNaming(src, stg)).blockers).toStrictEqual([]);
      let verifyCalls = ZERO_COUNT;
      let inspectCalls = ZERO_COUNT;
      const rejectingRepeatStore: TestStoreAdapter = {
        inspect: async (): Promise<MigrationReport> => {
          inspectCalls += ONE_COUNT;
          return await Promise.resolve({ blockers: [], counts: {} });
        },
        stage: async (): Promise<MigrationReport> =>
          await Promise.resolve({ blockers: [], counts: {} }),
        verify: async (): Promise<MigrationReport> => {
          verifyCalls += ONE_COUNT;
          return await Promise.resolve({
            blockers: [{ code: "store_corrupt", step: "N2" }],
            counts: {},
          });
        },
      };
      const repeat = await stageNaming(src, stg, rejectingRepeatStore);
      expect(blockerCodesOf(repeat)).toContain("store_corrupt");
      expect([verifyCalls, inspectCalls]).toStrictEqual([
        ONE_COUNT,
        ZERO_COUNT,
      ]);
    });
  });
});

describe("f2 changed switch refusal against prepared snapshot", () => {
  it("refuses enabled staged settings when prepared b2 settings are disabled before any write", async (): Promise<void> => {
    await withPair("f2-switch-", async (src, stg): Promise<void> => {
      await preparePair(src, stg);
      await writeFile(
        join(stg.state, "settings.json"),
        JSON.stringify({
          connector: { off: true },
          desk: { off: false },
          engine: "claude",
        })
      );
      const report = await stageNaming(src, stg);
      expect(blockerCodesOf(report)).toContain("settings_parity_mismatch");
      expect(await doesExist(join(stg.state, "desk", "desk.sqlite"))).toBe(
        true
      );
      expect(await doesExist(join(stg.state, "agent-service"))).toBe(false);
    });
  });

  it("refuses a flipped settings switch on repeat after conversion", async (): Promise<void> => {
    await withPair("f2-switch-rep-", async (src, stg): Promise<void> => {
      await preparePair(src, stg);
      expect((await stageNaming(src, stg)).blockers).toStrictEqual([]);
      await writeFile(
        join(stg.state, "settings.json"),
        `${JSON.stringify({ agentService: { off: false }, connector: { off: true }, engine: "claude" }, undefined, 2)}\n`,
        { mode: MODE_SECRET }
      );
      await chmod(join(stg.state, "settings.json"), MODE_SECRET);
      expect(blockerCodesOf(await stageNaming(src, stg))).toContain(
        "settings_parity_mismatch"
      );
    });
  });
});

describe("f2 missing credential refusal against prepared snapshot", () => {
  it("refuses missing credential in staging before any write and on repeat", async (): Promise<void> => {
    await withPair("f2-cred-", async (src, stg): Promise<void> => {
      await preparePair(src, stg);
      await unlink(join(stg.state, "desk", "doors", "agent-a.json"));
      const beforeMove = await stageNaming(src, stg);
      expect(blockerCodesOf(beforeMove)).toContain(
        "state_tree_parity_mismatch"
      );
      expect(await doesExist(join(stg.state, "agent-service"))).toBe(false);
    });
    await withPair("f2-cred-rep-", async (src, stg): Promise<void> => {
      await preparePair(src, stg);
      expect((await stageNaming(src, stg)).blockers).toStrictEqual([]);
      await unlink(
        join(
          stg.state,
          "agent-service",
          "session-tool-credentials",
          "agent-a.json"
        )
      );
      expect(blockerCodesOf(await stageNaming(src, stg))).toContain(
        "state_tree_parity_mismatch"
      );
    });
  });
});

describe("f2 lost send outcome and n3/n4 parity refusals", () => {
  it("refuses lost send outcome or missing requests file before writes and on repeat", async (): Promise<void> => {
    await withPair("f2-send-", async (src, stg): Promise<void> => {
      await preparePair(src, stg);
      await writeFile(
        join(stg.ownerData, "memory", "decisions.jsonl"),
        `${REQUEST_ASKED_LINE}\n`,
        { mode: MODE_FILE }
      );
      const truncated = await stageNaming(src, stg);
      expect(blockerCodesOf(truncated)).toContain("requests_parity_mismatch");
      expect(await doesExist(join(stg.state, "agent-service"))).toBe(false);
      await unlink(join(stg.ownerData, "memory", "decisions.jsonl"));
      expect(blockerCodesOf(await stageNaming(src, stg))).toContain(
        "requests_parity_mismatch"
      );
    });
    await withPair("f2-send-rep-", async (src, stg): Promise<void> => {
      await preparePair(src, stg);
      expect((await stageNaming(src, stg)).blockers).toStrictEqual([]);
      const reqPath = join(stg.ownerData, "memory", "requests-for-owner.jsonl");
      const firstOnly = (await readFile(reqPath, "utf8")).split("\n")[
        ZERO_COUNT
      ];
      await writeFile(reqPath, `${firstOnly}\n`, { mode: MODE_FILE });
      expect(blockerCodesOf(await stageNaming(src, stg))).toContain(
        "requests_parity_mismatch"
      );
    });
  });

  it("refuses lost ledger entry and altered chat reach state on repeat", async (): Promise<void> => {
    await withPair("f2-n34-", async (src, stg): Promise<void> => {
      await preparePair(src, stg);
      expect((await stageNaming(src, stg)).blockers).toStrictEqual([]);
      await unlink(join(stg.ownerData, "memory", "ledger.jsonl"));
      await unlink(join(stg.state, "chat-changes.sqlite"));
      await createChatDb(join(stg.state, "chat-changes.sqlite"), "ready");
      const codes = blockerCodesOf(await stageNaming(src, stg));
      expect(codes).toContain("ledger_parity_mismatch");
      expect(codes).toContain("chat_changes_parity_mismatch");
    });
  });
});

const controls = [
  ...RETIRED_MATTER_CORRECTION_KINDS,
  "deleted",
  "move-ended",
  "matter-reopened",
].map((kind: string): { kind: string } => ({ kind }));
const history = `${[
  ...controls,
  { kind: "deferred", ref: "move:one" },
  { kind: "deferred", ref: "contact:other" },
]
  .map((row) => JSON.stringify(row))
  .join("\n")}\n`;
describe("memory-history-preservation", (): void => {
  it("counts all raw historical controls, leaving deletion and non-matter Later evidence intact", async (): Promise<void> => {
    await withPair("controls-", async (src, stg): Promise<void> => {
      await populatePreparedSnapshot(src);
      await writeFile(
        join(src.ownerData, "memory", "corrections.jsonl"),
        history
      );
      await copyNamingSnapshot(src, stg);
      const result = await stageNaming(src, stg);
      expect(result.blockers).toStrictEqual([]);
      for (const { kind } of controls) {
        expect(result.counts[`b5.${kind}`]).toBe(1);
      }
      expect(result.counts).toMatchObject({
        "b5.matterLater": 1,
        "b5.otherLater": 1,
      });
      expect(
        await readFile(
          join(stg.ownerData, "memory", "corrections.jsonl"),
          "utf8"
        )
      ).toBe(history);
    });
  });
  it("refuses changed reply bytes at equal line count before moving the service store", async (): Promise<void> => {
    await withPair("replies-", async (src, stg): Promise<void> => {
      await populatePreparedSnapshot(src);
      const folder = join(src.ownerData, "memory", "read-replies");
      await mkdir(folder);
      await writeFile(join(folder, "2026-01.jsonl"), '{"read":"conflict"}\n');
      await copyNamingSnapshot(src, stg);
      await writeFile(
        join(stg.ownerData, "memory", "read-replies", "2026-01.jsonl"),
        '{"read":"connection"}\n'
      );
      expect(blockerCodesOf(await stageNaming(src, stg))).toStrictEqual([
        "history_mismatch",
      ]);
      expect(await doesExist(join(stg.state, "desk", "desk.sqlite"))).toBe(
        true
      );
    });
  });
});

const seedHistory = async (src: MigrationRoots): Promise<void> => {
  await populatePreparedSnapshot(src);
  const path = join(src.state, "desk", "desk.sqlite");
  const db = openWritable(path, SQLITE_BUSY_MS, { strict: true });
  try {
    db.run(
      "insert into agent (id,brief,runtime,folder,status,created_at) values ('agt_1','test','claude','/external','active','2026-01-01')"
    );
    db.run(
      "insert into assignment (id,agent_id,opened_at,opened_by,wait_until,notes_path) values ('asg_1','agt_1','2026-01-01','desk','2026-02-01','assignments/asg_1.md')"
    );
    db.run("pragma wal_checkpoint(truncate)");
    db.run("pragma journal_mode = delete");
  } finally {
    db.close();
  }
  await finalizeDb(path, MODE_SECRET);
};
const seedRequests = async (
  src: MigrationRoots
): Promise<{ ids: string[]; requests: string; original: string }> => {
  const asked = { ...JSON.parse(REQUEST_ASKED_LINE), agent: "agt_1" };
  const pending = {
    ...asked,
    id: "dec_000000000012",
    assignment: "asg_1",
    follow: ["More"],
    project: "project_1",
    options: [
      { id: "start", label: "Start" },
      { id: "decline", label: "Decline" },
    ],
    plan: [{ by: "owner", text: "Check" }],
    onSilence: "decline",
  };
  const original = `${[
    JSON.stringify({ schemaVersion: 2 }),
    JSON.stringify(asked),
    REQUEST_SEND_OUTCOME_LINE,
    JSON.stringify(pending),
    JSON.stringify({ ...asked, id: "dec_000000000013", agent: "agt_2" }),
  ].join("\n")}\n`;
  const requests = join(src.ownerData, "memory", "decisions.jsonl");
  await writeFile(requests, original);
  return { ids: [asked.id, pending.id], requests, original };
};
const readPins = (stg: MigrationRoots): unknown[] => {
  using result = openReadOnly(
    join(stg.state, "agent-service", "agent-service.sqlite")
  );
  return result
    .query(
      "select request_id as id,assignment_id as pin from request_owner order by request_id"
    )
    .all();
};
describe("staged service history", () => {
  it("pins pending and answered requests from the renamed file and counts raw history", async (): Promise<void> => {
    await withPair("history-", async (src, stg): Promise<void> => {
      await seedHistory(src);
      const { ids, requests, original } = await seedRequests(src);
      await copyNamingSnapshot(src, stg);
      const stage = await stageNaming(src, stg);
      expect(stage.blockers).toStrictEqual([]);
      expect(stage.counts).toMatchObject({
        "b5.preV3": 1,
        "b5.follow": 1,
        "b5.project": 1,
        "b5.inferredRoles": 2,
      });
      expect((await verifyNaming(stg)).blockers).toStrictEqual([]);
      expect((await stageServiceHistory(stg)).blockers).toStrictEqual([]);
      expect(readPins(stg)).toStrictEqual(
        ids.map((id) => ({ id, pin: "asg_1" }))
      );
      expect(await readFile(requests, "utf8")).toBe(original);
    });
  });
});
