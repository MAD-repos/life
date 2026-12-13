import "../../test-data/only-in-tests";
import { Database } from "bun:sqlite";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { storeVersionOf } from "../../agent-service-reads/agent-service-shape";
import { sha256Hex, sha256Of } from "../../core/hash";
import { copyDb, openWritable } from "../../core/sqlite";
import { NO_DELETIONS } from "../../memory/corrections/deletions";
import type { StagedPreAnchorRestoreInput } from "../store/pre-anchor-restore";
import b1 from "../store/pre-anchor-restore-fixture.json" with { type: "json" };

type MakeDir = (prefix: string) => Promise<string>;
const WAIT_MS = 5000;
const V2_SHAPE = join(import.meta.dir, "desk-store-v2.sql");
const jsonlOf = (rows: readonly unknown[]): string =>
  rows.map((r: unknown): string => `${JSON.stringify(r)}\n`).join("");
const B1_HIST_TEXT = jsonlOf(b1.historicalLog);
const B1_TARGET_TEXT = jsonlOf(b1.targetLog);
const readV0Schema = async (): Promise<string> =>
  `${await Bun.file(V2_SHAPE).text()};\n${await Bun.file(join(import.meta.dir, "desk-store-v0-changes.sql")).text()}`;
const buildV0Snapshot = async (
  make: MakeDir,
  extraSql: readonly string[] = []
): Promise<{ dir: string; path: string }> => {
  const dir = await make("life-b1-src-");
  const [raw, snap] = [join(dir, "raw.sqlite"), join(dir, "backup.sqlite")];
  const db = openWritable(raw, WAIT_MS, { strict: true });
  db.run(`${await readV0Schema()}\n${b1.seedSql.join(";\n")};`);
  if (extraSql.length > 0) {
    db.run(`${extraSql.join(";\n")};`);
  }
  db.close();
  copyDb(raw, snap);
  return { dir, path: snap };
};

const buildFixture = async (
  make: MakeDir,
  opts?: {
    extraSql?: readonly string[];
    histText?: string;
    targetText?: string;
    deleted?: string;
  }
): Promise<StagedPreAnchorRestoreInput> => {
  const { dir, path } = await buildV0Snapshot(make, opts?.extraSql);
  const [histText, targetText] = [
    opts?.histText ?? B1_HIST_TEXT,
    opts?.targetText ?? B1_TARGET_TEXT,
  ];
  const [histPath, targetPath, stagingDir] = [
    join(dir, "h.jsonl"),
    join(dir, "t.jsonl"),
    await make("life-b1-stage-"),
  ];
  await Promise.all([
    writeFile(histPath, histText),
    writeFile(targetPath, targetText),
  ]);
  return {
    backup: {
      evidence: {
        deletions:
          opts?.deleted === undefined
            ? NO_DELETIONS
            : { ...NO_DELETIONS, refs: new Set([opts.deleted]) },
        instants: (): undefined => undefined,
      },
      backupId: "bkp-2026-12-01",
      database: { path, sha256: await sha256Of(path) },
      historicalMatterLog: { path: histPath, sha256: sha256Hex(histText) },
    },
    stagingDir,
    target: {
      kind: "matter-log",
      path: targetPath,
      sha256: sha256Hex(targetText),
    },
  };
};

const stateOf = (path: string): unknown => {
  const db = new Database(path, { readonly: true });
  try {
    const entries = b1.queries.map(
      ([k, s]: string[]): [string, unknown[][]] => [
        k ?? "",
        db.query(s ?? "").values(),
      ]
    );
    return {
      ...Object.fromEntries(entries),
      turnMatter: db.query(b1.turnMatterQuery).values(),
      version: storeVersionOf(db),
    };
  } finally {
    db.close();
  }
};

export {
  B1_HIST_TEXT,
  B1_TARGET_TEXT,
  buildFixture,
  buildV0Snapshot,
  jsonlOf,
  readV0Schema,
  stateOf,
};
