import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  MigrationReport,
  MigrationRoots,
} from "../../core/final-migration-contract";
import { sha256Of } from "../../core/hash";
import { copyDb } from "../../core/sqlite";
import { NO_DELETIONS } from "../../memory/corrections/deletions";
import { openAgentServiceStore } from "./agent-service-writes";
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

// The packaged rehearsal exercises the sealed v5 handoff. Historical schema fixtures stay in tests.
const rehearseStoreRestore = async (
  base: string,
  prepared: MigrationRoots
): Promise<MigrationReport> => {
  const source = join(base, "backup");
  await mkdir(source);
  const raw = join(source, "empty.sqlite");
  openAgentServiceStore(raw).close();
  const path = join(source, "backup.sqlite");
  copyDb(raw, path);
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
