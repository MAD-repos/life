import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { connect, migrateDb } from "./index";
import {
  conversations,
  searchPassages,
  transcriptionJobs,
  transcripts,
} from "./schema";

const SAMPLE_PARSED = {
  languageCode: "en",
  languageProbability: 0.99,
  turns: [
    {
      end: 4.2,
      speakerId: "speaker_0",
      start: 0.1,
      text: "The archived transcript payload should compress cleanly with zstd.",
    },
  ],
  words: Array.from({ length: 80 }, (_, index) => ({
    end: index * 0.25 + 0.2,
    logprob: -0.05,
    spacing: index === 0 ? "" : " ",
    speakerId: index % 2 === 0 ? "speaker_0" : "speaker_1",
    start: index * 0.25,
    text: `token_${index % 12}`,
  })),
};

const SAMPLE_RAW = {
  language_code: "en",
  language_probability: 0.99,
  text: SAMPLE_PARSED.words.map((word) => word.text).join(" "),
  words: SAMPLE_PARSED.words.map((word) => ({
    end: word.end,
    logprob: word.logprob,
    speaker_id: word.speakerId,
    start: word.start,
    text: word.text,
    type: "word",
  })),
};

const seedJob = (db: ReturnType<typeof connect>, id: string) => {
  db.insert(transcriptionJobs)
    .values({
      audioSha256: `sha-${id}`,
      billableSeconds: 30,
      id,
      preparedDurationSeconds: 30,
      settings: { keyterms: [], languageCode: "en", numSpeakers: null },
      settingsHash: `hash-${id}`,
      state: "completed",
    })
    .run();
};

test("transcripts store zstd BLOBs and round-trip through Drizzle select, query and update", () => {
  const db = connect(":memory:");
  try {
    migrateDb(db);
    const jobId = "00000000-0000-4000-8000-000000000001";
    seedJob(db, jobId);
    db.insert(transcripts)
      .values({
        jobId,
        languageCode: "en",
        parsed: SAMPLE_PARSED,
        parserVersion: 1,
        raw: SAMPLE_RAW,
      })
      .run();

    const storage = db.$client
      .query<
        {
          parsedBytes: number;
          parsedType: string;
          rawBytes: number;
          rawType: string;
        },
        [string]
      >(
        `select typeof(raw) as rawType, length(raw) as rawBytes,
                typeof(parsed) as parsedType, length(parsed) as parsedBytes
         from transcripts where job_id = ?`
      )
      .get(jobId);
    expect(storage?.rawType).toBe("blob");
    expect(storage?.parsedType).toBe("blob");
    expect(storage?.rawBytes ?? Number.POSITIVE_INFINITY).toBeLessThan(
      JSON.stringify(SAMPLE_RAW).length / 3
    );
    expect(storage?.parsedBytes ?? Number.POSITIVE_INFINITY).toBeLessThan(
      JSON.stringify(SAMPLE_PARSED).length / 3
    );

    const selected = db
      .select({ parsed: transcripts.parsed, raw: transcripts.raw })
      .from(transcripts)
      .where(eq(transcripts.jobId, jobId))
      .get();
    expect(selected?.parsed).toEqual(SAMPLE_PARSED);
    expect(selected?.raw).toEqual(SAMPLE_RAW);

    const queried = db.query.transcripts
      .findFirst({ where: eq(transcripts.jobId, jobId) })
      .sync();
    expect(queried?.parsed).toEqual(SAMPLE_PARSED);
    expect(queried?.raw).toEqual(SAMPLE_RAW);

    const updated = { ...SAMPLE_PARSED, languageCode: "fr" };
    db.update(transcripts)
      .set({ languageCode: "fr", parsed: updated })
      .where(eq(transcripts.jobId, jobId))
      .run();
    const afterUpdate = db
      .select({ parsed: transcripts.parsed })
      .from(transcripts)
      .where(eq(transcripts.jobId, jobId))
      .get();
    expect(afterUpdate?.parsed).toEqual(updated);
  } finally {
    db.$client.close(true);
  }
});

test("migrateDb converts legacy plain-text JSON transcripts in place, shrinks the file and preserves FTS5", () => {
  const dir = mkdtempSync(join(tmpdir(), "voice-zstd-migrate-"));
  const file = join(dir, "archive.sqlite");
  try {
    const db = connect(file);
    try {
      migrateDb(db);
      // Fresh archive with zero text rows creates no pre-conversion backup file.
      expect(
        readdirSync(dir).filter((name) =>
          name.startsWith("archive.before-zstd-transcripts.")
        )
      ).toEqual([]);
      // Simulate a pre-zstd archive (plain TEXT JSON rows + FTS5 search row).
      const conversationId = "00000000-0000-4000-8000-000000000099";
      db.insert(conversations)
        .values({
          captureEndedAt: new Date(2000),
          captureStartedAt: new Date(1000),
          id: conversationId,
          sourceId: "fixture",
        })
        .run();
      db.insert(searchPassages)
        .values({
          capturedFrom: new Date(1000),
          capturedTo: new Date(2000),
          conversationId,
          embedding: [1, 0],
          firstTurn: 0,
          id: "00000000-0000-4000-8000-0000000000aa",
          jobId: "00000000-0000-4000-8000-000000000001",
          languageCode: "en",
          lastTurn: 0,
          model: "fixture",
          personIds: [],
          speakers: [],
          text: "unique zebra lighthouse phrase",
          textHash: "fixture-hash",
        })
        .run();
      db.$client.run("insert into search_text(search_text) values ('rebuild')");

      const rawJson = JSON.stringify(SAMPLE_RAW);
      const parsedJson = JSON.stringify(SAMPLE_PARSED);
      const insertLegacy = db.$client.query(
        `insert into transcripts (job_id, language_code, parsed, parser_version, raw, created_at)
         values (?, 'en', ?, 1, ?, 1000)`
      );
      for (let index = 0; index < 75; index += 1) {
        const jobId = `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
        seedJob(db, jobId);
        insertLegacy.run(jobId, parsedJson, rawJson);
      }
      db.$client.run("pragma wal_checkpoint(truncate)");
    } finally {
      db.$client.close(true);
    }

    const sizeBefore = statSync(file).size;

    const reopened = connect(file);
    try {
      migrateDb(reopened);
      reopened.$client.run("pragma wal_checkpoint(truncate)");

      const backups = readdirSync(dir).filter((name) =>
        name.startsWith("archive.before-zstd-transcripts.")
      );
      expect(backups).toHaveLength(1);
      const backupDb = new Database(join(dir, backups[0] ?? ""), {
        readonly: true,
      });
      try {
        const backupTextRows = backupDb
          .query<{ n: number }, []>(
            "select count(*) as n from transcripts where typeof(raw) = 'text' and typeof(parsed) = 'text'"
          )
          .get()?.n;
        expect(backupTextRows).toBe(75);
      } finally {
        backupDb.close(true);
      }

      const remainingText = reopened.$client
        .query<{ n: number }, []>(
          "select count(*) as n from transcripts where typeof(raw) = 'text' or typeof(parsed) = 'text'"
        )
        .get()?.n;
      expect(remainingText).toBe(0);

      // A second migrateDb is a no-op and does not create another backup.
      migrateDb(reopened);
      expect(
        readdirSync(dir).filter((name) =>
          name.startsWith("archive.before-zstd-transcripts.")
        )
      ).toHaveLength(1);

      const first = reopened
        .select({ parsed: transcripts.parsed, raw: transcripts.raw })
        .from(transcripts)
        .where(eq(transcripts.jobId, "00000000-0000-4000-8000-000000000001"))
        .get();
      expect(first?.parsed).toEqual(SAMPLE_PARSED);
      expect(first?.raw).toEqual(SAMPLE_RAW);

      const ftsHit = reopened.$client
        .query<{ n: number }, []>(
          "select count(*) as n from search_text where search_text match 'lighthouse'"
        )
        .get()?.n;
      expect(ftsHit).toBe(1);

      const storedPayloadBytes =
        reopened.$client
          .query<{ bytes: number }, []>(
            `select sum(length(raw)) + sum(length(parsed)) as bytes
             from transcripts`
          )
          .get()?.bytes ?? Number.POSITIVE_INFINITY;
      const originalPayloadBytes =
        75 *
        (JSON.stringify(SAMPLE_RAW).length +
          JSON.stringify(SAMPLE_PARSED).length);
      expect(storedPayloadBytes).toBeLessThan(originalPayloadBytes * 0.15);
    } finally {
      reopened.$client.close(true);
    }

    const sizeAfter = statSync(file).size;
    expect(sizeAfter).toBeLessThan(sizeBefore * 0.5);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("migrateDb converts a plain-text transcript row added to an already-converted archive", () => {
  const db = connect(":memory:");
  try {
    migrateDb(db);
    const compressedJobId = "00000000-0000-4000-8000-000000000101";
    const legacyJobId = "00000000-0000-4000-8000-000000000102";
    seedJob(db, compressedJobId);
    seedJob(db, legacyJobId);
    db.insert(transcripts)
      .values({
        jobId: compressedJobId,
        languageCode: "en",
        parsed: SAMPLE_PARSED,
        parserVersion: 1,
        raw: SAMPLE_RAW,
      })
      .run();
    // Simulate a plain-text row landing in an already-converted archive (no user_version reset).
    db.$client
      .query(
        `insert into transcripts (job_id, language_code, parsed, parser_version, raw, created_at)
         values (?, 'en', ?, 1, ?, 1000)`
      )
      .run(
        legacyJobId,
        JSON.stringify(SAMPLE_PARSED),
        JSON.stringify(SAMPLE_RAW)
      );

    migrateDb(db);

    const rows = db.select().from(transcripts).all();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.parsed).toEqual(SAMPLE_PARSED);
      expect(row.raw).toEqual(SAMPLE_RAW);
    }
  } finally {
    db.$client.close(true);
  }
});
