import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { sha256Hex } from "@life/server/src/core/hash";
import { transcriptionJobs } from "@voice/db/schema";
import { eq } from "drizzle-orm";
import { createApp } from "../app";
import { services } from "../services";
import { memoryAudioStore } from "../store/audio-store";
import { setSwitches } from "../store/switches";
import {
  fakeMai,
  maiTranscript,
  OWNER_TOKEN,
  testConfig,
  testDb,
} from "../test-support/testing";
import { priceAdmission } from "../transcribe/mai-pricing";
import { oggOpusSeconds } from "./audio";
import { blockFrom, cut } from "./cutter";

const T0 = Date.parse("2026-12-16T10:00:00.000Z");
const SOURCE = "pendant-1";
const auth = { Authorization: `Bearer ${OWNER_TOKEN}` };

const dir = new URL("../../../../fixtures/fragments/", import.meta.url);
const fixture = await Bun.file(new URL("fragments.json", dir)).json();
const pieceAudio = await Bun.file(
  new URL(fixture.fragments[0].file, dir)
).bytes();
const pieceSegments: [number, number][] = fixture.fragments[0].segments;
const pieceStart = pieceSegments[0]?.[0] ?? T0;
const pieceEnd = pieceSegments.at(-1)?.[1] ?? T0 + 5000;

describe("press-to-ask voice server acceleration", () => {
  const fake = fakeMai();
  const audioStore = memoryAudioStore();
  let env: ReturnType<typeof testDb>;

  beforeAll(() => {
    env = testDb();
  });

  beforeEach(() => {
    env.reset();
    setSwitches(env.db, { transcriber: "mai" });
    audioStore.objects.clear();
    fake.calls.length = 0;
    fake.respond = () => Response.json(maiTranscript);
  });

  afterAll(() => {
    env.drop();
    fake.server.stop(true);
  });

  test("blockFrom closes immediately on a pending press covering or immediately following a fragment without 30 s silence", () => {
    const spans = [{ end: T0 + 10_000, kept: 5000, start: T0 + 5000 }];

    expect(blockFrom(spans, 0, T0 + 10_000, T0 + 10_000, T0 + 11_000)).toEqual({
      last: null,
      onSilence: false,
      wakeAt: T0 + 40_000,
    });

    expect(
      blockFrom(spans, 0, T0 + 10_000, T0 + 10_000, T0 + 11_000, [T0 + 9500])
    ).toEqual({
      last: 0,
      onSilence: false,
      wakeAt: null,
    });

    expect(
      blockFrom(spans, 0, T0 + 10_500, T0 + 10_500, T0 + 11_000, [T0 + 10_500])
    ).toEqual({
      last: 0,
      onSilence: false,
      wakeAt: null,
    });

    expect(
      blockFrom(spans, 0, T0 + 10_000, T0 + 10_200, T0 + 11_000, [T0 + 10_500])
    ).toEqual({
      last: null,
      onSilence: false,
      wakeAt: null,
    });
  });

  test("POST /sources/{id}/presses requests ordered proof, respects Mac watermark, and emits on /changes once settled", async () => {
    let vouchedAt = new Date(pieceStart - 1000);
    let proofRequests = 0;
    const s = services(
      testConfig(`http://localhost:${fake.server.port}`, {
        LIFE_CLOUD_SPEECH_SCOPE: "mai",
      }),
      env.db,
      {
        audio: audioStore,
        mac: {
          able: () => true,
          dictatingSince: () => null,
          live: () => null,
          llm: async () => ({
            inputTokens: 0,
            outputTokens: 0,
            text: "",
          }),
          llmState: () => ({ able: true, reason: null }),
          onAble: () => undefined,
          onState: () => undefined,
          requestProof: () => {
            proofRequests += 1;
            return true;
          },
          resetUnable: () => undefined,
          stuckSince: () => null,
          upgrade: () => false,
          vouchedThrough: () => vouchedAt,
          websocket: {
            close: () => undefined,
            idleTimeout: 70,
            message: () => undefined,
            open: () => undefined,
          },
        },
      }
    );
    const app = createApp(s);

    const form = new FormData();
    form.append("audio", new File([pieceAudio], "f.ogg"));
    form.append(
      "metadata",
      JSON.stringify({
        audioSha256: sha256Hex(pieceAudio),
        durationSeconds: oggOpusSeconds(pieceAudio),
        map: { segments: pieceSegments, separatorMs: fixture.separatorMs },
        pages: [[10, 12]],
      })
    );
    const putFrag = await app.request(`/sources/${SOURCE}/speech/10`, {
      body: form,
      headers: auth,
      method: "PUT",
    });
    expect(putFrag.status).toBe(200);

    // Press inside the fragment (idempotent repeat as well).
    const pressInstant = new Date(pieceEnd - 200).toISOString();
    const pressBody = JSON.stringify({
      id: "press-1",
      pressedAt: pressInstant,
    });
    const r1 = await app.request(`/sources/${SOURCE}/presses`, {
      body: pressBody,
      headers: { ...auth, "content-type": "application/json" },
      method: "POST",
    });
    expect(r1.status).toBe(200);
    expect(proofRequests).toBe(1);
    const r2 = await app.request(`/sources/${SOURCE}/presses`, {
      body: pressBody,
      headers: { ...auth, "content-type": "application/json" },
      method: "POST",
    });
    expect(r2.status).toBe(200);
    expect((await r2.json()).readyAt).toBeNull();

    // While Mac watermark is behind pressedAt, block stays held and press does not settle.
    await cut(
      env.db,
      audioStore,
      () => vouchedAt,
      pieceEnd + 1000,
      priceAdmission
    );
    const feedBefore = await (
      await app.request("/changes?since=0&wait=0", { headers: auth })
    ).json();
    expect(feedBefore.presses).toEqual([]);
    expect(feedBefore.jobs).toEqual([]);

    // Once Mac ordered proof passes pieceEnd, block closes immediately without 30 s wait.
    vouchedAt = new Date(pieceEnd + 1000);
    await cut(
      env.db,
      audioStore,
      () => vouchedAt,
      pieceEnd + 1000,
      priceAdmission
    );
    const feedQueued = await (
      await app.request("/changes?since=0&wait=0", { headers: auth })
    ).json();
    expect(feedQueued.jobs).toHaveLength(1);
    expect(feedQueued.jobs[0].endedOnSilence).toBe(false);
    // Unfinished queued job -> press still not settled.
    expect(feedQueued.presses).toEqual([]);

    // Complete job -> press settles and emits on /changes.
    env.db
      .update(transcriptionJobs)
      .set({ completedAt: new Date(pieceEnd + 2000), state: "completed" })
      .where(eq(transcriptionJobs.id, feedQueued.jobs[0].id))
      .run();
    await cut(
      env.db,
      audioStore,
      () => vouchedAt,
      pieceEnd + 2000,
      priceAdmission
    );
    const feedAfter = await (
      await app.request("/changes?since=0&wait=0", { headers: auth })
    ).json();
    expect(feedAfter.presses).toHaveLength(1);
    expect(feedAfter.presses[0].id).toBe("press-1");
    expect(feedAfter.presses[0].sourceId).toBe(SOURCE);
    expect(feedAfter.presses[0].pressedAt).toBe(pressInstant);
    expect(feedAfter.presses[0].readyAt).not.toBeNull();
  });

  test("press with no fresh speech settles once timeline heardThrough and sentThrough pass pressedAt", async () => {
    const s = services(
      testConfig(`http://localhost:${fake.server.port}`, {
        LIFE_CLOUD_SPEECH_SCOPE: "mai",
      }),
      env.db,
      { audio: audioStore }
    );
    const app = createApp(s);

    const pressInstant = new Date(T0 + 5000).toISOString();
    const r = await app.request(`/sources/${SOURCE}/presses`, {
      body: JSON.stringify({ id: "press-quiet", pressedAt: pressInstant }),
      headers: { ...auth, "content-type": "application/json" },
      method: "POST",
    });
    expect(r.status).toBe(200);

    const before = await (
      await app.request("/changes?since=0&wait=0", { headers: auth })
    ).json();
    expect(before.presses).toEqual([]);

    const putTl = await app.request(`/sources/${SOURCE}/timeline`, {
      body: JSON.stringify({
        heardThrough: new Date(T0 + 6000).toISOString(),
        sentThrough: new Date(T0 + 6000).toISOString(),
        spans: [],
      }),
      headers: { ...auth, "content-type": "application/json" },
      method: "PUT",
    });
    expect(putTl.status).toBe(200);

    const after = await (
      await app.request("/changes?since=0&wait=0", { headers: auth })
    ).json();
    expect(after.presses).toHaveLength(1);
    expect(after.presses[0].id).toBe("press-quiet");
    expect(after.presses[0].readyAt).not.toBeNull();
  });
});
