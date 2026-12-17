import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import type { Db } from "@voice/db";
import {
  conversations,
  isJobHeldSql,
  people,
  speakerAssignments,
  turns,
} from "@voice/db/schema";
import { sql } from "drizzle-orm";
import { seedTranscript, testDb } from "../test-support/testing";
import { STRANDED_NAMES_SQL } from "./archive";
import { expireVoiceSamples, voicedIn } from "./assignments";
import { readPendingJobExcerpts } from "./jobs";
import { sampledLiveJobs } from "./recognition";

const AT = Date.parse("2026-10-01T02:00:00Z");
const TURN_MS = 1;

// A live (or retired) conversation over [from, to) ms after AT.
function addConversation(
  db: Db,
  [from, to]: [number, number],
  retired = false
): void {
  db.insert(conversations)
    .values({
      captureEndedAt: new Date(AT + to),
      captureStartedAt: new Date(AT + from),
      id: randomUUID(),
      ...(retired && { retiredAt: new Date(AT) }),
    })
    .run();
}

// A job whose turns start at these offsets from AT.
function addJob(db: Db, starts: number[]): string {
  const id = seedTranscript(db, []);
  db.insert(turns)
    .values(
      starts.map((start, turnIndex) => ({
        endAt: new Date(AT + start + TURN_MS),
        jobId: id,
        language: "en",
        speakerLabel: "speaker_0",
        startAt: new Date(AT + start),
        text: "A made-up line.",
        turnIndex,
        words: [],
      }))
    )
    .run();
  return id;
}

function heldByView(db: Db, id: string): number | undefined {
  return db.all<{ held: number }>(
    sql`select exists (select 1 from conversation_jobs where job_id = ${id}) as held`
  )[0]?.held;
}

function heldByFragment(db: Db, id: string): number | undefined {
  const job = sql`${id}`;
  return db.all<{ held: number }>(sql`select ${isJobHeldSql(job)} as held`)[0]
    ?.held;
}

function planOf(db: Db, query: string, params: unknown[] = []): string {
  return db.$client
    .prepare(`explain query plan ${query}`)
    .all(...params.map(String))
    .map((row) => JSON.stringify(row))
    .join(" | ");
}

// The SQL texts `read` prepares on `db`.
function statementsOf(db: Db, read: () => unknown): string[] {
  const { $client: client } = db;
  const prepare = client.prepare.bind(client);
  const seen: string[] = [];
  client.prepare = (query: string) => {
    seen.push(query);
    return prepare(query);
  };
  try {
    read();
  } finally {
    client.prepare = prepare;
  }
  return seen;
}

describe("isJobHeldSql", () => {
  test("voice-held-jobs-match-view: it holds exactly the jobs conversation_jobs holds", () => {
    const env = testDb();
    try {
      const { db } = env;
      // [0, 100) holding a nested [10, 20); [200, 300); a retired [400, 500).
      addConversation(db, [0, 100]);
      addConversation(db, [10, 20]);
      addConversation(db, [200, 300]);
      addConversation(db, [400, 500], true);
      const cases: [number[], number][] = [
        [[50], 1], // after the nested one ends, inside the outer one
        [[15], 1], // inside both
        [[0], 1], // a conversation's first instant
        [[100], 0], // the outer one's end
        [[150, 250], 1], // a gap, then a turn held
        [[450], 0], // only a retired conversation
        [[-5, 600], 0], // before and after everything
      ];
      const jobs = cases.map(([starts]) => addJob(db, starts));
      expect(jobs.map((id) => heldByFragment(db, id))).toStrictEqual(
        jobs.map((id) => heldByView(db, id))
      );
      expect(jobs.map((id) => heldByFragment(db, id))).toStrictEqual(
        cases.map(([, held]) => held)
      );
    } finally {
      env.drop();
    }
  });

  // `turns_start_at` is how SQLite builds the whole `conversation_jobs` view: every turn of the archive,
  // each row read from disk for its job id. A read about some jobs seeks their turns by the job instead.
  test("voice-held-jobs-plan: the tick's, the hourly check's, the nightly and the feed's reads never build the whole view", () => {
    const env = testDb();
    try {
      const { db } = env;
      addConversation(db, [0, 100]);
      const jobId = addJob(db, [50]);
      const personId = randomUUID();
      db.insert(people).values({ id: personId, name: "Ada Example" }).run();
      db.insert(speakerAssignments)
        .values({
          jobId,
          personId,
          source: "owner",
          speakerLabel: "speaker_0",
          status: "person",
          updatedAt: new Date(AT),
        })
        .run();
      const stranded = db.all<{ detail: string }>(
        sql`explain query plan ${STRANDED_NAMES_SQL}`
      );
      const reads = [
        ...statementsOf(db, () => readPendingJobExcerpts(db)),
        ...statementsOf(db, () => sampledLiveJobs(db)),
        ...statementsOf(db, () => expireVoiceSamples(db)),
        // The feed after a person's rename.
        ...statementsOf(db, () => voicedIn(db, [], [personId])),
      ].filter((query) => /\bturns\b|conversation_jobs/.test(query));
      // Each of the four reads checks jobs through turns.
      expect(reads).toHaveLength(4);
      const plans = [
        stranded.map((row) => row.detail).join(" | "),
        ...reads.map((query) =>
          planOf(
            db,
            query,
            Array.from(query.matchAll(/\?/g), () => 0)
          )
        ),
      ];
      for (const plan of plans) {
        expect(plan).not.toContain("turns_start_at");
        expect(plan).toContain("sqlite_autoindex_turns_1 (job_id=?)");
      }
    } finally {
      env.drop();
    }
  });
});
