import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import type { Db } from "@voice/db";
import * as schema from "@voice/db/schema";
import { conversations, isJobHeldSql, turns } from "@voice/db/schema";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { seedTranscript, testDb } from "../test-support/testing";
import { STRANDED_NAMES_SQL } from "./archive";
import { expireVoiceSamples } from "./assignments";
import { readPendingJobExcerpts } from "./jobs";
import { sampledLiveJobs } from "./recognition";

let env: ReturnType<typeof testDb>;
beforeAll(() => {
  env = testDb();
});
afterAll(() => env.drop());

const at = Date.parse("2026-10-01T02:00:00Z");
const conversation = (from: number, to: number, retired = false) =>
  env.db
    .insert(conversations)
    .values({
      captureEndedAt: new Date(at + to),
      captureStartedAt: new Date(at + from),
      id: randomUUID(),
      ...(retired && { retiredAt: new Date(at) }),
    })
    .run();
// A job whose turns start at these offsets from `at`.
const job = (...starts: number[]) => {
  const id = seedTranscript(env.db, []);
  env.db
    .insert(turns)
    .values(
      starts.map((start, turnIndex) => ({
        endAt: new Date(at + start + 1),
        jobId: id,
        language: "en",
        speakerLabel: "speaker_0",
        startAt: new Date(at + start),
        text: "A made-up line.",
        turnIndex,
        words: [],
      }))
    )
    .run();
  return id;
};

test("voice-held-jobs-match-view: isJobHeldSql holds exactly the jobs conversation_jobs holds", () => {
  env.reset();
  // [0, 100) holding a nested [10, 20); [200, 300); a retired [400, 500).
  conversation(0, 100);
  conversation(10, 20);
  conversation(200, 300);
  conversation(400, 500, true);
  const jobs = [
    job(50), // after the nested one ends, inside the outer one
    job(15), // inside both
    job(0), // a conversation's first instant
    job(100), // the outer one's end: not held
    job(150, 250), // a gap, then a turn held
    job(450), // only a retired conversation
    job(-5, 600), // before and after everything
  ];
  const view = (id: string) =>
    env.db.all<{ held: number }>(
      sql`select exists (select 1 from conversation_jobs where job_id = ${id}) as held`
    )[0]?.held;
  const fragment = (id: string) =>
    env.db.all<{ held: number }>(
      sql`select ${isJobHeldSql(sql`${id}`)} as held`
    )[0]?.held;
  expect(jobs.map(fragment)).toEqual(jobs.map(view));
  expect(jobs.map(fragment)).toEqual([1, 1, 1, 0, 1, 0, 0]);
});

// Every statement `read` runs, with its plan.
function plansOf(read: (db: Db) => unknown) {
  const queries: { params: unknown[]; sql: string }[] = [];
  const logged = drizzle({
    client: env.db.$client,
    logger: { logQuery: (q, params) => queries.push({ params, sql: q }) },
    schema,
  }) as unknown as Db;
  read(logged);
  return queries.map((q) =>
    env.db.$client
      .prepare(`explain query plan ${q.sql}`)
      .all(...(q.params as never[]))
      .map((r) => (r as { detail: string }).detail)
      .join(" | ")
  );
}

// `turns_start_at` is how SQLite builds the whole `conversation_jobs` view: every turn of the archive, each row read
// from disk for its job id. A read about some jobs seeks their turns by the job instead.
test("voice-held-jobs-plan: the tick's, the hourly check's and the nightly reads never build the whole view", () => {
  env.reset();
  conversation(0, 100);
  job(50);
  const plans = [
    env.db
      .all<{ detail: string }>(sql`explain query plan ${STRANDED_NAMES_SQL}`)
      .map((r) => r.detail)
      .join(" | "),
    ...plansOf((db) => readPendingJobExcerpts(db)),
    ...plansOf((db) => sampledLiveJobs(db)),
    ...plansOf((db) => expireVoiceSamples(db)),
  ];
  expect(plans.length).toBeGreaterThanOrEqual(4);
  for (const plan of plans.filter((p) => p.includes("turns"))) {
    expect(plan).not.toContain("turns_start_at");
  }
  expect(plans.filter((p) => p.includes("(job_id=?)")).length).toBeGreaterThan(
    0
  );
  // The fragment seeks a job's turns by its key.
  expect(
    env.db
      .all<{ detail: string }>(
        sql`explain query plan select 1 from transcripts t where ${isJobHeldSql(sql`t.job_id`)}`
      )
      .map((r) => r.detail)
      .join(" | ")
  ).toContain(
    "SEARCH held_t EXISTS USING INDEX sqlite_autoindex_turns_1 (job_id=?)"
  );
});
