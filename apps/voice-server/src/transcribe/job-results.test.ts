// What comes back for a sent job (job-results.ts): synchronous MAI answers and reconcile.
import { expect, test } from "bun:test";
import { countRows } from "@voice/db";
import { transcriptionJobs, turns } from "@voice/db/schema";
import { eq, sql } from "drizzle-orm";
import { setSwitches } from "../store/switches";
import { jobBench } from "../test-support/job-bench";

const {
  admitFragment,
  appWith,
  audio,
  auth,
  due,
  env,
  fake,
  jobRow,
  keep,
  okAnswer,
  T0,
  uploads,
  withMai,
} = jobBench();

test("reconcile fails old historical scribe sends immediately and cut-off MAI sends past cut-off, never replaying", async () => {
  const app = appWith(withMai);
  const oldScribe = await admitFragment(app, audio(60), 1);
  const cutOffMai = await admitFragment(app, audio(60), 100);
  const liveMai = await admitFragment(app, audio(60), 200);
  env.db
    .update(transcriptionJobs)
    .set({
      requestSentAt: new Date(),
      state: "submitted",
      transcriber: "scribe",
    })
    .where(eq(transcriptionJobs.id, oldScribe))
    .run();
  env.db
    .update(transcriptionJobs)
    .set({
      maybeBilled: true,
      requestSentAt: new Date(Date.now() - 15 * 60_000),
      state: "submitted",
      transcriber: "mai",
    })
    .where(eq(transcriptionJobs.id, cutOffMai))
    .run();
  env.db
    .update(transcriptionJobs)
    .set({
      maybeBilled: true,
      requestSentAt: new Date(),
      state: "submitted",
      transcriber: "mai",
    })
    .where(eq(transcriptionJobs.id, liveMai))
    .run();

  const settled = await app.s.worker.tick();
  expect(settled).toEqual({ checked: 3, completed: 0, failed: 2, retried: 0 });
  expect(jobRow(oldScribe)).toMatchObject({
    maybeBilled: true,
    state: "failed",
  });
  expect(jobRow(cutOffMai)).toMatchObject({
    maybeBilled: true,
    state: "failed",
  });
  expect(jobRow(liveMai)).toMatchObject({ state: "submitted" });
  expect(uploads()).toHaveLength(0);
});

test("a refusal fails unbilled at once; a 5xx or invalid response fails maybeBilled and is never sent again", async () => {
  const app = appWith(withMai);
  setSwitches(env.db, { transcriber: "mai" });
  fake.respond = () => new Response('{"detail":"bad"}', { status: 422 });
  const jobId = await admitFragment(app, audio(60), 1);
  await app.s.worker.work();
  due(jobId);
  await app.s.worker.work();
  expect(jobRow(jobId)).toMatchObject({
    attempts: 0,
    billableSeconds: 0,
    maybeBilled: false,
    state: "failed",
  });
  expect(uploads()).toHaveLength(1);
  // Its pages stay with it: a fragment on them is refused, never bought.
  expect(await keep(app, audio(60), 5)).toBe("held");

  // 5xx may have been billed: fails immediately as maybeBilled, never sent again.
  fake.respond = () => new Response("upstream", { status: 503 });
  const maybe = await admitFragment(app, audio(60), 100);
  await app.s.worker.work();
  await app.s.worker.tick();
  expect(jobRow(maybe)).toMatchObject({
    attempts: 0,
    maybeBilled: true,
    state: "failed",
  });
  expect(uploads()).toHaveLength(2);

  // Audio gone from the audio store fails its job.
  fake.respond = okAnswer;
  const lost = await admitFragment(app, audio(60), 200);
  app.audio.objects.clear();
  await app.s.worker.work();
  expect(jobRow(lost)).toMatchObject({
    error: "its audio is not in the audio store",
    state: "failed",
  });
});

test("a refused connection never left: queued again, not an attempt, not maybe billed", async () => {
  const app = appWith({ ...withMai, MAI_BASE_URL: "http://127.0.0.1:1" });
  setSwitches(env.db, { transcriber: "mai" });
  const jobId = await admitFragment(app, audio(60), 1);
  await app.s.worker.work();
  const job = jobRow(jobId);
  expect(job).toMatchObject({
    attempts: 0,
    maybeBilled: false,
    state: "queued",
  });
  expect(job.error).toContain("OpenRouter connection unavailable");
});

test("a synchronous MAI transcript completes the job with usage seconds and builds turns in capture time", async () => {
  const app = appWith(withMai);
  setSwitches(env.db, { transcriber: "mai" });
  const jobId = await admitFragment(app, audio(120), 1);
  await app.s.worker.work();
  const job = jobRow(jobId);
  expect(job).toMatchObject({
    billableSeconds: 2,
    maybeBilled: false,
    state: "completed",
    transcriber: "mai",
  });
  expect(job.completedAt).not.toBeNull();
  const rows = env.db.select().from(turns).orderBy(turns.turnIndex).all();
  expect(
    rows.map((r) => [r.speakerLabel, r.text, r.startAt.getTime()])
  ).toEqual([
    ["speaker_0", "Hello there.", T0],
    ["speaker_1", "Bonjour!", T0 + 1500],
  ]);
  const transcript = await (
    await app.request(`/transcription-jobs/${job.id}/transcript`, {
      headers: auth,
    })
  ).json();
  expect(transcript.turns).toHaveLength(2);
  expect(countRows(env.db, turns)).toBe(2);
});

test("the removed ElevenLabs webhook route is closed", async () => {
  const app = appWith();
  const res = await app.request("/webhooks/elevenlabs", {
    body: JSON.stringify({ type: "speech_to_text_transcription" }),
    method: "POST",
  });
  expect(res.status).toBe(401);
  const authorized = await app.request("/webhooks/elevenlabs", {
    body: JSON.stringify({ type: "speech_to_text_transcription" }),
    headers: auth,
    method: "POST",
  });
  expect(authorized.status).toBe(403);
});

test("a stale reconcile skips a job whose send timestamp moved", async () => {
  const app = appWith(withMai);
  const jobId = await admitFragment(app, audio(60), 1);
  env.db.run(
    sql`update transcription_jobs set state = 'submitted', transcriber = 'mai', request_sent_at = ${Date.now()} where id = ${jobId}`
  );
  expect(await app.s.worker.tick()).toEqual({
    checked: 1,
    completed: 0,
    failed: 0,
    retried: 0,
  });
  expect(jobRow(jobId).state).toBe("submitted");
});
