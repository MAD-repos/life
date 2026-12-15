import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCHEMA } from "../../agent-service-reads/agent-service-schema";
import {
  hasTable,
  NOT_MIGRATED,
  STORE_VERSION,
  storeVersionOf,
} from "../../agent-service-reads/agent-service-shape";
import { appendMatterEvent } from "../../memory/matters/matter-writer";
import { activeWaitsOfMatter } from "../../records/matter-event";
import { projectMatterLog } from "../../test-data/test-matters";
import { openAgentServiceStore } from "./agent-service-writes";
import {
  convertStoreV8,
  PRIOR_STORE_VERSION,
  recoverInterruptedV8Conversion,
  schemaFingerprintOf,
} from "./convert-store-v8";

const AT = "2026-12-10T09:00:00.000Z";
const LATER = "2026-12-10T10:00:00.000Z";
const WAIT_UNTIL = "2026-12-20T09:00:00.000Z";
const DIRECT_UNTIL = "2026-12-21T09:00:00.000Z";
const TWO_WAITS = 2;
const dirs: string[] = [];

const V7_LEGACY_DDL = `
  alter table assignment add column notes_path text not null default '';
  create table if not exists request_owner (
    request_id text primary key,
    assignment_id text not null
  );
  create index if not exists request_owner_by_assignment on request_owner (assignment_id);
  create table if not exists matter_work (
    matter_id text primary key,
    agent_id text not null,
    session text,
    lease text not null default 'idle',
    last_result text,
    last_turn_at text
  );
  create index if not exists matter_work_by_agent on matter_work (agent_id);
  pragma user_version = ${PRIOR_STORE_VERSION};
`;

const seedV7Sqlite = (
  storePath: string,
  dir: string,
  notesPath: string
): void => {
  const db = new Database(storePath, { create: true });
  db.run(SCHEMA);
  db.run(V7_LEGACY_DDL);
  db.run(
    "insert into agent (id, brief, runtime, folder, status, created_at) values ('agt_1', 'worker', 'fake', ?, 'active', ?)",
    [dir, AT]
  );
  db.run(
    "insert into assignment (id, agent_id, opened_at, opened_by, notes_path, wait_events, wait_until, wait_reason, matter_id) values ('asg_1', 'agt_1', ?, 'owner', ?, ?, ?, 'Plumber quote', 'matter_00000000f801')",
    [AT, notesPath, JSON.stringify([{ chat: "chat-plumber" }]), WAIT_UNTIL]
  );
  db.run(
    "insert into assignment (id, agent_id, opened_at, opened_by, notes_path, wait_until, matter_id) values ('asg_2_empty', 'agt_1', ?, 'owner', ?, ?, 'matter_00000000f801')",
    [LATER, join(dir, "missing-newer-notes.md"), WAIT_UNTIL]
  );
  db.run(
    "insert into assignment (id, agent_id, opened_at, opened_by, notes_path, wait_until, matter_id) values ('asg_direct', 'agt_1', ?, 'owner', '', ?, null)",
    [AT, DIRECT_UNTIL]
  );
  db.run(
    "insert into matter_work (matter_id, agent_id, lease) values ('matter_00000000f801', 'agt_1', 'idle')"
  );
  db.run(
    "insert into request_owner (request_id, assignment_id) values ('dec_legacy_1', 'asg_1')"
  );
  db.run("insert into cursor (name, value) values ('complaints', '42')");
  db.close();
};

const makeSyntheticV7 = async (): Promise<{
  dir: string;
  matterLogPath: string;
  notesPath: string;
  storePath: string;
  workDir: string;
}> => {
  const dir = await mkdtemp(join(tmpdir(), "life-v8-convert-"));
  dirs.push(dir);
  const storePath = join(dir, "agent-service.sqlite");
  const matterLogPath = join(dir, "matter-log.jsonl");
  const workDir = join(dir, "v8-work");
  const notesPath = join(dir, "asg-notes.md");
  await writeFile(
    notesPath,
    "# Repair notes\nConfirmed contractor arrives Friday."
  );
  seedV7Sqlite(storePath, dir, notesPath);
  appendMatterEvent(
    {
      at: AT,
      by: "code",
      goal: "Leak fixed",
      kind: "opened",
      matterId: "matter_00000000f801",
      origin: "ask",
      people: [],
      primary: { at: AT, ref: "msg:whatsapp|leak-1" },
      projects: [],
      title: "Fix kitchen leak",
    },
    { file: matterLogPath }
  );
  return { dir, matterLogPath, notesPath, storePath, workDir };
};

const catchMessage = async (run: () => Promise<unknown>): Promise<string> => {
  try {
    await run();
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

const rehearseCrashAt = async (
  failAt: "staged" | "backed_up" | "swapped"
): Promise<{
  crashError: string;
  leftover: boolean;
  logAfterRollback: string;
  ok: Awaited<ReturnType<typeof convertStoreV8>>;
  origLog: string;
  recoveryError: string;
  versionAfterRollback: number;
}> => {
  const { storePath, matterLogPath, workDir } = await makeSyntheticV7();
  const origLog = await readFile(matterLogPath, "utf8");
  const crashError = await catchMessage(() =>
    convertStoreV8({
      checkpoint: (stage) => {
        if (stage === failAt) {
          throw new Error(`simulated crash at ${stage}`);
        }
      },
      matterLogPath,
      storePath,
      workDir,
    })
  );
  const recoveryError = await catchMessage(() =>
    convertStoreV8({ matterLogPath, storePath, workDir })
  );
  const probe = new Database(storePath, { readonly: true });
  const versionAfterRollback = storeVersionOf(probe);
  probe.close();
  const logAfterRollback = await readFile(matterLogPath, "utf8");
  const ok = await convertStoreV8({ matterLogPath, storePath, workDir });
  const leftover = await recoverInterruptedV8Conversion(workDir);
  return {
    crashError,
    leftover,
    logAfterRollback,
    ok,
    origLog,
    recoveryError,
    versionAfterRollback,
  };
};

const writeUncheckpointedWalRow = async (
  storePath: string,
  row: { asgId: string; matterId: string },
  runWhileOpen: () => Promise<void>
): Promise<number> => {
  const writer = new Database(storePath);
  try {
    writer.run("pragma journal_mode = wal");
    writer.run("pragma wal_autocheckpoint = 0");
    writer.run(
      "insert into assignment (id, agent_id, opened_at, opened_by, notes_path, wait_until, matter_id) values (?, 'agt_1', ?, 'owner', '', '2026-12-20T09:00:00.000Z', ?)",
      [row.asgId, AT, row.matterId]
    );
    const walBytes = Bun.file(`${storePath}-wal`).size;
    await runWhileOpen();
    return walBytes;
  } finally {
    writer.close();
  }
};

const readAssignmentIds = (storePath: string): string[] => {
  const db = new Database(storePath, { readonly: true });
  try {
    return db
      .query<{ id: string }, []>(
        "select id from assignment where id like 'asg_wal_only%' order by id"
      )
      .all()
      .map((r) => r.id);
  } finally {
    db.close();
  }
};

const runWalRollbackAndConvert = async (
  storePath: string,
  workDir: string
): Promise<{
  converted: Awaited<ReturnType<typeof convertStoreV8>> | undefined;
  crashMsg: string;
  idsAfterRollback: string[];
  recoveryMsg: string;
  walBytes1: number;
  walBytes2: number;
}> => {
  let crashMsg = "";
  const walBytes1 = await writeUncheckpointedWalRow(
    storePath,
    { asgId: "asg_wal_only", matterId: "matter_00000000f802" },
    async () => {
      crashMsg = await catchMessage(() =>
        convertStoreV8({
          checkpoint: (stage: string) => {
            if (stage === "swapped") {
              throw new Error("simulated crash after swap");
            }
          },
          storePath,
          workDir,
        })
      );
    }
  );
  const recoveryMsg = await catchMessage(() =>
    convertStoreV8({ storePath, workDir })
  );
  const idsAfterRollback = readAssignmentIds(storePath);
  let converted: Awaited<ReturnType<typeof convertStoreV8>> | undefined;
  const walBytes2 = await writeUncheckpointedWalRow(
    storePath,
    { asgId: "asg_wal_only_2", matterId: "matter_00000000f803" },
    async () => {
      converted = await convertStoreV8({ storePath, workDir });
    }
  );
  return {
    converted,
    crashMsg,
    idsAfterRollback,
    recoveryMsg,
    walBytes1,
    walBytes2,
  };
};

describe("convertStoreV8", () => {
  afterEach(async () => {
    await Promise.all(
      dirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true }))
    );
  });

  it("refuses v7 store, materializes a fresh v8 DB with exact schema parity, migrates notes and active Matter waits, and is idempotent", async () => {
    const { dir, storePath, matterLogPath, workDir } = await makeSyntheticV7();
    expect(() => openAgentServiceStore(storePath)).toThrow(NOT_MIGRATED);
    const first = await convertStoreV8({ matterLogPath, storePath, workDir });
    expect(first).toStrictEqual({
      alreadyCurrent: false,
      notesMigrated: 1,
      version: STORE_VERSION,
      waitsMigrated: TWO_WAITS,
    });
    const freshDb = openAgentServiceStore(join(dir, "fresh-v8.sqlite"));
    const convertedDb = openAgentServiceStore(storePath);
    try {
      expect(storeVersionOf(convertedDb)).toBe(STORE_VERSION);
      expect(schemaFingerprintOf(convertedDb)).toBe(
        schemaFingerprintOf(freshDb)
      );
      expect(hasTable(convertedDb, "matter_work")).toBe(false);
      expect(hasTable(convertedDb, "request_owner")).toBe(false);
      expect(
        convertedDb
          .query<{ wait_until: string | null }, []>(
            "select wait_until from assignment where id = 'asg_1'"
          )
          .get()?.wait_until
      ).toBeNull();
      expect(
        convertedDb
          .query<{ wait_until: string | null }, []>(
            "select wait_until from assignment where id = 'asg_direct'"
          )
          .get()?.wait_until
      ).toBe(DIRECT_UNTIL);
      expect(
        convertedDb
          .query<{ value: string }, []>(
            "select value from cursor where name = 'complaints'"
          )
          .get()?.value
      ).toBe("42");
    } finally {
      freshDb.close();
      convertedDb.close();
    }
    const matter = projectMatterLog(
      undefined,
      undefined,
      matterLogPath
    ).matters.find((m) => m.id === "matter_00000000f801");
    expect(matter?.body).toContain("Confirmed contractor arrives Friday.");
    expect(
      matter
        ? Object.fromEntries(activeWaitsOfMatter(matter)).default
        : undefined
    ).toMatchObject({
      expects: "Plumber quote",
      triggers: [{ chat: "chat-plumber" }],
      until: WAIT_UNTIL,
    });
    const linesBefore = (await readFile(matterLogPath, "utf8"))
      .trim()
      .split("\n");
    expect(
      (await convertStoreV8({ matterLogPath, storePath, workDir }))
        .alreadyCurrent
    ).toBe(true);
    expect(
      (await readFile(matterLogPath, "utf8")).trim().split("\n")
    ).toHaveLength(linesBefore.length);
  });

  it("recovers cleanly from crash at staged, backed_up, and swapped checkpoints without losing v7 data", async () => {
    const results = await Promise.all([
      rehearseCrashAt("staged"),
      rehearseCrashAt("backed_up"),
      rehearseCrashAt("swapped"),
    ]);
    for (const [index, failAt] of (
      ["staged", "backed_up", "swapped"] as const
    ).entries()) {
      const r = results[index];
      expect(r?.crashError).toContain(`simulated crash at ${failAt}`);
      expect(r?.recoveryError).toContain("Recovered interrupted v8 conversion");
      expect(r?.versionAfterRollback).toBe(PRIOR_STORE_VERSION);
      expect(r?.logAfterRollback).toBe(r?.origLog);
      expect(r?.ok).toStrictEqual({
        alreadyCurrent: false,
        notesMigrated: 1,
        version: STORE_VERSION,
        waitsMigrated: TWO_WAITS,
      });
      expect(r?.leftover).toBe(false);
    }
  });

  it("preserves committed uncheckpointed WAL transactions across both conversion and crash recovery", async () => {
    const { storePath, workDir } = await makeSyntheticV7();
    const r = await runWalRollbackAndConvert(storePath, workDir);
    expect(r.walBytes1).toBeGreaterThan(0);
    expect(r.walBytes2).toBeGreaterThan(0);
    expect(r.crashMsg).toContain("simulated crash after swap");
    expect(r.recoveryMsg).toContain("Recovered interrupted v8 conversion");
    expect(r.idsAfterRollback).toStrictEqual(["asg_wal_only"]);
    expect(r.converted).toStrictEqual({
      alreadyCurrent: false,
      notesMigrated: 0,
      version: STORE_VERSION,
      waitsMigrated: 0,
    });
    expect(readAssignmentIds(storePath)).toStrictEqual([
      "asg_wal_only",
      "asg_wal_only_2",
    ]);
  });

  const placeFilter = { channels: ["places"] };

  const seedLossyV7Watches = (
    matterLogPath: string,
    storePath: string
  ): void => {
    appendMatterEvent(
      {
        at: AT,
        by: "code",
        kind: "watch",
        matterId: "matter_00000000f801",
        watch: {
          ends: false,
          expects: "Lossy v7 watch",
          triggers: [{ chat: "chat-plumber" }],
        },
      },
      { file: matterLogPath }
    );
    const db = new Database(storePath);
    try {
      db.run(
        `update assignment set wait_events = ?, wait_until = ?, wait_reason = 'Chat or arrival' where id = 'asg_1'`,
        [JSON.stringify([{ chat: "chat-plumber" }, placeFilter]), WAIT_UNTIL]
      );
      db.run(
        `update assignment set wait_events = ?, wait_until = ?, wait_reason = 'Backup supplier' where id = 'asg_2_empty'`,
        [JSON.stringify([{ chat: "chat-backup" }]), DIRECT_UNTIL]
      );
    } finally {
      db.close();
    }
  };

  it("upgrades lossy v7 watches with places triggers and preserves multiple active SQL obligations per Matter", async () => {
    const { matterLogPath, storePath, workDir } = await makeSyntheticV7();
    seedLossyV7Watches(matterLogPath, storePath);
    const res = await convertStoreV8({ matterLogPath, storePath, workDir });
    expect(res.waitsMigrated).toBe(TWO_WAITS);
    const matter = projectMatterLog(
      undefined,
      undefined,
      matterLogPath
    ).matters.find((m) => m.id === "matter_00000000f801");
    const waits =
      matter === undefined
        ? {}
        : Object.fromEntries(activeWaitsOfMatter(matter));
    expect(waits.default?.triggers).toStrictEqual([
      { chat: "chat-plumber" },
      { chat: "chat-backup" },
    ]);
    expect(waits["v7:asg_1"]?.triggers).toStrictEqual([
      { chat: "chat-plumber" },
      placeFilter,
    ]);
    expect(waits["v7:asg_1"]?.until).toBe(WAIT_UNTIL);
  });
});
