import { expect, test } from "bun:test";
import { setSwitches } from "../store/switches";
import { jobBench } from "../test-support/job-bench";
import { hearFirst } from "./hear-routed";

const {
  admitFragment,
  appWith,
  env,
  jobRow,
  speech,
  speechAudio,
  turn,
  uploads,
  withHybrid,
  withSpeech,
} = jobBench();

test("without OPENROUTER_API_KEY or matching LIFE_CLOUD_SPEECH_SCOPE, nonlocal blocks and dictation complete locally even when switches().transcriber is not local", async () => {
  const app = appWith({ ...withHybrid, OPENROUTER_API_KEY: undefined });
  setSwitches(env.db, { transcriber: "hybrid" });
  speech.heard = {
    durationSeconds: 10,
    models: {},
    turns: [turn(0, 10, "0", "th")],
    words: [{ end: 2, start: 0, text: "sawasdee" }],
  };
  const jobId = await admitFragment(app, speechAudio(10), 1);
  await app.s.worker.work();
  expect(uploads()).toHaveLength(0);
  expect(jobRow(jobId)).toMatchObject({
    billableSeconds: 0,
    state: "completed",
    transcriber: "speech",
  });
  const short = await hearFirst(
    { config: app.s.config, db: env.db },
    speechAudio(10, 2).data,
    10,
    {
      at: new Date(),
      priority: "interactive",
      signal: AbortSignal.timeout(5000),
    }
  );
  expect(short).toMatchObject({
    route: "turns",
    routed: [],
    text: "sawasdee",
  });

  // With key set but LIFE_CLOUD_SPEECH_SCOPE absent, DB `mai` also stays local when helper is set.
  const noScope = appWith(withSpeech);
  setSwitches(env.db, { transcriber: "mai" });
  const shortNoScope = await hearFirst(
    { config: noScope.s.config, db: env.db },
    speechAudio(10, 3).data,
    10,
    {
      at: new Date(),
      priority: "interactive",
      signal: AbortSignal.timeout(5000),
    }
  );
  expect(shortNoScope).toMatchObject({
    route: "turns",
    routed: [],
    text: "sawasdee",
  });
});
