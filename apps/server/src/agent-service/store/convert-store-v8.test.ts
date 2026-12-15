import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCHEMA } from "../../agent-service-reads/agent-service-schema";
import {
  NOT_MIGRATED,
  STORE_VERSION,
  storeVersionOf,
} from "../../agent-service-reads/agent-service-shape";
import { appendMatterEvent } from "../../memory/matters/matter-writer";
import { projectMatterLog } from "../../test-data/test-matters";
import { openAgentServiceStore } from "./agent-service-writes";
import {
  convertStoreV8,
  PRIOR_STORE_VERSION,
  recoverInterruptedV8Conversion,
} from "./convert-store-v8";

const AT = "2026-12-10T09:00:00.000Z";
const dirs: string[] = [];

const seedV7Sqlite = (
  storePath: string,
  dir: string,
  notesPath: string
): void => {
  const db = new Database(storePath, { create: true });
  db.run(`${SCHEMA}; pragma user_version = ${PRIOR_STORE_VERSION};`);
  db.run(
    "insert into agent (id, brief, runtime, folder, status, created_at) values ('agt_1', 'worker', 'fake', ?, 'active', ?)",
    [dir, AT]
  );
  db.run(
    "insert into assignment (id, agent_id, opened_at, opened_by, notes_path, wait_until, matter_id) values ('asg_1', 'agt_1', ?, 'owner', ?, '2026-12-20T09:00:00.000Z', 'matter_00000000f801')",
    [AT, notesPath]
  );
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

describe("convertStoreV8", () => {
  afterEach(async () => {
    await Promise.all(
      dirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true }))
    );
  });

  it("refuses v7 store before conversion, converts cleanly with Matter notes -> body, and is idempotent", async () => {
    const { storePath, matterLogPath, workDir } = await makeSyntheticV7();
    expect(() => openAgentServiceStore(storePath)).toThrow(NOT_MIGRATED);
    const first = await convertStoreV8({ matterLogPath, storePath, workDir });
    expect(first).toEqual({
      alreadyCurrent: false,
      notesMigrated: 1,
      version: STORE_VERSION,
    });
    const db = openAgentServiceStore(storePath);
    expect(storeVersionOf(db)).toBe(STORE_VERSION);
    db.close();
    const matter = projectMatterLog(
      undefined,
      undefined,
      matterLogPath
    ).matters.find((m) => m.id === "matter_00000000f801");
    expect(matter?.body).toContain("Confirmed contractor arrives Friday.");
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
      expect(r?.ok).toEqual({
        alreadyCurrent: false,
        notesMigrated: 1,
        version: STORE_VERSION,
      });
      expect(r?.leftover).toBe(false);
    }
  });
});
