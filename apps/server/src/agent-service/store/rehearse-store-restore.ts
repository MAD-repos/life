import { Database } from "bun:sqlite";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readCursor } from "../../agent-service-reads/agent-service-read";
import type {
  MigrationReport,
  MigrationRoots,
} from "../../core/final-migration-contract";
import { sha256Of } from "../../core/hash";
import { copyDb, openReadOnly } from "../../core/sqlite";
import { NO_DELETIONS } from "../../memory/corrections/deletions";
import { saveCursor } from "./agent-service-writes";
import { PREPARED_STORE_VERSION, V5_SCHEMA } from "./migration-source-schema";
import {
  inspectPreAnchorStoreRestore,
  stagePreAnchorStoreRestore,
} from "./pre-anchor-restore";

const artifact = async (
  path: string
): Promise<{ path: string; sha256: string }> => ({
  path,
  sha256: await sha256Of(path),
});

const writeRehearsalEvidence = async (
  source: string
): ReturnType<typeof artifact> => {
  const log = join(source, "evidence.jsonl");
  await writeFile(
    log,
    `${JSON.stringify({
      at: "2026-01-01T00:00:00.000Z",
      by: "code",
      goal: "Check the staging copy",
      id: "mev_000000000001",
      kind: "opened",
      matterId: "matter_000000000001",
      origin: "inferred",
      people: [],
      primary: { at: "2026-01-01T00:00:00.000Z", ref: "msg:gmail|rehearsal" },
      projects: [],
    })}\n`
  );
  return artifact(log);
};

const snapshotWithPendingWal = (source: string): string => {
  const raw = join(source, "empty.sqlite");
  using writer = new Database(raw, { create: true });
  writer.run("pragma journal_mode = wal");
  writer.run(`${V5_SCHEMA}; pragma user_version = ${PREPARED_STORE_VERSION}`);
  saveCursor(writer, "rehearsal", "committed");
  const path = join(source, "backup.sqlite");
  copyDb(raw, path);
  using sealed = openReadOnly(path);
  if (readCursor(sealed, "rehearsal") !== "committed") {
    throw new Error("The snapshot lost committed WAL data");
  }
  return path;
};

// The packaged rehearsal exercises the sealed v5 handoff. Historical schema fixtures stay in tests.
const rehearseStoreRestore = async (
  base: string,
  prepared: MigrationRoots
): Promise<MigrationReport> => {
  const source = join(base, "backup");
  await mkdir(source);
  const path = snapshotWithPendingWal(source);
  const evidence = await writeRehearsalEvidence(source);
  const snapshot = {
    backup: {
      backupId: "rehearsal",
      database: await artifact(path),
      historicalMatterLog: evidence,
      evidence: {
        deletions: NO_DELETIONS,
        instants: (): undefined => undefined,
      },
    },
    target: {
      kind: "matter-log" as const,
      path: evidence.path,
      sha256: evidence.sha256,
    },
    stagingDir: join(prepared.state, "desk"),
  };
  return checkSnapshot(snapshot);
};
const checkSnapshot = async (
  input: Parameters<typeof stagePreAnchorStoreRestore>[0]
): Promise<MigrationReport> => {
  const inspected = await inspectPreAnchorStoreRestore(input);
  const result = inspected.ok
    ? await stagePreAnchorStoreRestore(input)
    : inspected;
  return result.ok
    ? { blockers: [], counts: { "b1.stores": 1 } }
    : {
        blockers: result.blockers.map(({ code }) => ({ code, step: "B1" })),
        counts: {},
      };
};

export { rehearseStoreRestore };
