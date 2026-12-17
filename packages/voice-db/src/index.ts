// The archive: one SQLite file, one process writing it (docs/architecture.md). Queries run
// synchronously, so a transaction is a plain function: nothing else runs while it does, and its
// body never awaits (apps/server/AGENTS.md).
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { backUpDb } from "@life/server/src/core/sqlite";
import type { SQL } from "drizzle-orm";
import { count } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import type { BaseSQLiteDatabase, SQLiteTable } from "drizzle-orm/sqlite-core";
import {
  conversations,
  diagnostics,
  heartbeats,
  intelligenceRuns,
  macWatch,
  people,
  quietRanges,
  searchIndex,
  searchPassages,
  speakerAssignments,
  transcriptionJobs,
  transcripts,
  voiceProfiles,
  voiceSamples,
} from "./schema";
import { compressJsonText } from "./schema/columns";

export const schema = {
  conversations,
  diagnostics,
  heartbeats,
  intelligenceRuns,
  macWatch,
  people,
  quietRanges,
  searchIndex,
  searchPassages,
  speakerAssignments,
  transcriptionJobs,
  transcripts,
  voiceProfiles,
  voiceSamples,
};

// Satisfied by both the database and a transaction.
export type Db = BaseSQLiteDatabase<"sync", void, typeof schema>;

// The rows of `table` matching `where`, read synchronously (`db.$count` answers only through a
// promise).
export const countRows = (db: Db, table: SQLiteTable, where?: SQL) =>
  db.select({ n: count() }).from(table).where(where).get()?.n ?? 0;

// The server's own connection, or a script's read-only one (`readonly`: the live archive). Close it with
// `$client.close(true)`: a plain `close()` keeps the file open until Drizzle's statements are collected, and Windows
// can't remove or rename an open file.
export function connect(file: string, { readonly = false } = {}) {
  const client = new Database(file, readonly ? { readonly } : { create: true });
  client.run("pragma busy_timeout = 5000");
  if (!readonly) {
    client.run("pragma journal_mode = wal");
    client.run("pragma synchronous = full");
    client.run("pragma foreign_keys = on");
  }
  return drizzle({ client, schema });
}

// One server per archive: an exclusive lock on `<file>.lock`, held until the process ends (the OS
// drops it on a crash too). A second server throws here, before it migrates or ticks.
export function holdArchive(file: string) {
  const lock = new Database(`${file}.lock`, { create: true });
  try {
    lock.run("pragma locking_mode = exclusive");
    lock.run("begin exclusive");
  } catch (cause) {
    lock.close();
    throw new Error(`another server holds ${file}`, { cause });
  }
  return lock;
}

// Beside this file, or inside a compiled server's binary: `bun build --compile --asset` embeds the folder under its
// own name beside every module (apps/server/scripts/build-server.ts).
export const MIGRATIONS = join(import.meta.dir, "migrations");

const CONVERT_BATCH = 50;
const PRE_ZSTD_BACKUP_PREFIX = "archive.before-zstd-transcripts.";

// Converts legacy plain-text JSON `transcripts.raw` / `transcripts.parsed` rows to zstd BLOBs
// in place, taking one atomic `backUpDb` snapshot first for file-backed archives, then reclaims
// freed pages with `VACUUM` and rebuilds FTS5 (`search_text` follows `search_passages` by rowid).
// Checks column storage types directly (no `user_version` skip) so rows from any old export or
// rollback are always converted. Retire this converter once the live archive is converted.
function compressUncompressedTranscripts(db: ReturnType<typeof connect>) {
  const client = db.$client;
  const select = client.query<
    {
      job_id: string;
      parsed: string | Uint8Array;
      raw: string | Uint8Array;
    },
    [number]
  >(
    `select job_id, raw, parsed from transcripts
     where typeof(raw) = 'text' or typeof(parsed) = 'text'
     limit ?`
  );
  const update = client.query<void, [Uint8Array, Uint8Array, string]>(
    "update transcripts set raw = ?, parsed = ? where job_id = ?"
  );
  let converted = 0;
  let backedUp = false;
  for (;;) {
    const rows = select.all(CONVERT_BATCH);
    if (rows.length === 0) {
      break;
    }
    if (!backedUp) {
      const file =
        client.query<{ file: string }, []>("pragma database_list").get()
          ?.file ?? "";
      if (file.length > 0) {
        backUpDb(file, PRE_ZSTD_BACKUP_PREFIX);
      }
      backedUp = true;
    }
    client.run("begin immediate");
    try {
      for (const row of rows) {
        const raw =
          typeof row.raw === "string" ? compressJsonText(row.raw) : row.raw;
        const parsed =
          typeof row.parsed === "string"
            ? compressJsonText(row.parsed)
            : row.parsed;
        update.run(raw, parsed, row.job_id);
      }
      client.run("commit");
    } catch (error) {
      client.run("rollback");
      throw error;
    }
    converted += rows.length;
  }
  if (converted > 0) {
    client.run("vacuum");
    client.run("insert into search_text(search_text) values ('rebuild')");
  }
}

export const migrateDb = (db: ReturnType<typeof connect>) => {
  migrate(db, { migrationsFolder: MIGRATIONS });
  compressUncompressedTranscripts(db);
};
