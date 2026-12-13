import { Database } from "bun:sqlite";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  test,
} from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Hex } from "@life/server/src/core/hash";
import { connect, countRows } from "@voice/db";
import {
  backupFiles,
  searchPassages,
  transcriptionJobs,
} from "@voice/db/schema";
import { Glob } from "bun";
import { eq } from "drizzle-orm";
import { createApp } from "../app";
import { services } from "../services";
import { archiveFile, rowsIn } from "../store/archive";
import { diskAudioStore, memoryAudioStore } from "../store/audio-store";
import {
  mapJob,
  OWNER_TOKEN,
  oggOpus,
  testConfig,
  testDb,
} from "../test-support/testing";
import { ARCHIVE_COPY_WORKER_URL } from "../worker-urls";
import { copyArchive } from "./archive-copy";
import { backupStatus, snapshotArchive } from "./backup";
import { exportArchive, importArchive } from "./export";

const scratch = join(tmpdir(), randomUUID());
let env: Awaited<ReturnType<typeof testDb>>;
beforeAll(async () => {
  env = testDb();
  await mkdir(join(scratch, "source", "jobs"), { recursive: true });
});
afterAll(async () => {
  env.drop();
  await rm(scratch, { recursive: true, force: true });
});
beforeEach(() => env.reset());

const auth = { Authorization: `Bearer ${OWNER_TOKEN}` };
const SOURCE = "pendant-1";
const setup = () => {
  const audioStore = memoryAudioStore();
  const s = services(testConfig("http://127.0.0.1:1"), env.db, {
    audio: audioStore,
  });
  return Object.assign(createApp(s), { audioStore });
};
type App = ReturnType<typeof setup>;
const put = (
  app: ReturnType<typeof createApp>,
  path: string,
  bytes: Uint8Array,
  sha = sha256Hex(bytes)
) =>
  app.request(path, {
    body: bytes as BodyInit,
    headers: { ...auth, "X-Content-Sha256": sha },
    method: "PUT",
  });
const pack = (size = 1000) => crypto.getRandomValues(new Uint8Array(size));
const held = async (app: App) =>
  (await app.request(`/backup/${SOURCE}`, { headers: auth })).json();

function completedJob(seconds = 60, objectKey: string | null = null) {
  const data = oggOpus(seconds);
  const [job] = env.db
    .insert(transcriptionJobs)
    .values({
      audioSha256: sha256Hex(data),
      billableSeconds: seconds,
      objectKey,
      preparedDurationSeconds: seconds,
      settings: { keyterms: [], languageCode: null, numSpeakers: null },
      settingsHash: randomUUID(),
      state: "completed",
    })
    .returning()
    .all();
  return { data, id: job?.id ?? "", sha: sha256Hex(data) };
}

test("a pack is stored once by content, listed, and refused when its hash is wrong", async () => {
  const app = setup();
  const bytes = pack();
  const path = `/backup/packs/${SOURCE}/p0000000010`;
  expect(await (await put(app, path, bytes)).json()).toEqual({ stored: true });
  expect(await (await put(app, path, bytes)).json()).toEqual({ stored: false });
  expect(app.audioStore.writes).toBe(1);
  const sha = sha256Hex(bytes);
  expect([...app.audioStore.objects.keys()]).toEqual([
    `raw/${SOURCE}/p0000000010-${sha}.pack`,
  ]);
  expect((await held(app)).packs).toEqual([
    { bytes: 1000, name: "p0000000010", sha256: sha },
  ]);

  const wrong = await put(app, `/backup/packs/${SOURCE}/p2`, pack(), sha);
  expect(wrong.status).toBe(400);
  expect(app.audioStore.writes).toBe(1);
});

test("an audio store that is down records nothing, and the pack goes in when it is back", async () => {
  const app = setup();
  const bytes = pack();
  app.audioStore.down = true;
  const down = await put(app, `/backup/packs/${SOURCE}/p1`, bytes);
  expect(down.status).toBe(503);
  expect(env.db.select().from(backupFiles).all()).toHaveLength(0);
  app.audioStore.down = false;
  expect((await put(app, `/backup/packs/${SOURCE}/p1`, bytes)).status).toBe(
    200
  );
  expect((await held(app)).packs).toHaveLength(1);
});

test("source.sqlite keeps one snapshot per date and the last 7 dates", async () => {
  const app = setup();
  const path = `/backup/source-db/${SOURCE}`;
  // Eight older dates, then two uploads today: the second replaces the first.
  for (let day = 1; day <= 8; day += 1) {
    const bytes = pack(200);
    // biome-ignore lint/performance/noAwaitInLoops: one snapshot per day, in order
    await put(app, path, bytes);
    env.db
      .update(backupFiles)
      .set({ name: `2026-09-0${day}` })
      .where(eq(backupFiles.sha256, sha256Hex(bytes)))
      .run();
  }
  const first = pack(300);
  const second = pack(400);
  await put(app, path, first);
  await put(app, path, second);
  const rows = env.db.select().from(backupFiles).all();
  expect(rows.map((r) => r.name).sort()).toEqual([
    "2026-09-03",
    "2026-09-04",
    "2026-09-05",
    "2026-09-06",
    "2026-09-07",
    "2026-09-08",
    rows.find((r) => r.sha256 === sha256Hex(second))?.name ?? "",
  ]);
  expect(app.audioStore.objects.size).toBe(7);
  const { latestSnapshot } = await held(app);
  expect(latestSnapshot.sha256).toBe(sha256Hex(second));
  expect(latestSnapshot.bytes).toBe(400);
  // The same bytes again change nothing.
  expect(await (await put(app, path, second)).json()).toEqual({
    stored: false,
  });

  // A delete that fails still keeps the new snapshot; the dropped one's object leaks.
  app.audioStore.delete = () =>
    Promise.reject(new Error("audio store unreachable"));
  const third = pack(500);
  expect((await put(app, path, third)).status).toBe(200);
  expect(countRows(env.db, backupFiles)).toBe(7);
  expect(app.audioStore.objects.size).toBe(8);
});

test("a completed job takes its audio back: sha and duration checked, stored once, nothing admitted", async () => {
  const app = setup();
  const job = completedJob();
  const path = `/jobs/${job.id}/audio`;
  const stored = await put(app, path, job.data);
  expect(stored.status).toBe(200);
  expect(await stored.json()).toEqual({
    jobId: job.id,
    objectKey: `jobs/${job.sha}.ogg`,
  });
  expect(app.audioStore.objects.has(`jobs/${job.sha}.ogg`)).toBe(true);
  expect((await put(app, path, job.data)).status).toBe(200);
  expect(app.audioStore.writes).toBe(1);

  // Not this job's audio; a job with a key keeps its own key; unknown and unfinished jobs.
  expect((await put(app, path, oggOpus(60))).status).toBe(409);
  const keyed = completedJob(30, "blocks/pendant-1/0-x.ogg");
  await put(app, `/jobs/${keyed.id}/audio`, keyed.data);
  expect(app.audioStore.objects.has("blocks/pendant-1/0-x.ogg")).toBe(true);
  expect((await put(app, `/jobs/${randomUUID()}/audio`, job.data)).status).toBe(
    404
  );
  env.db
    .update(transcriptionJobs)
    .set({ state: "queued" })
    .where(eq(transcriptionJobs.id, keyed.id))
    .run();
  expect((await put(app, `/jobs/${keyed.id}/audio`, keyed.data)).status).toBe(
    409
  );
  // The right sha, the wrong length.
  const short = completedJob(60);
  env.db
    .update(transcriptionJobs)
    .set({ preparedDurationSeconds: 90 })
    .where(eq(transcriptionJobs.id, short.id))
    .run();
  expect((await put(app, `/jobs/${short.id}/audio`, short.data)).status).toBe(
    400
  );

  const jobs = env.db.select().from(transcriptionJobs).all();
  expect(jobs.filter((j) => j.state === "queued")).toHaveLength(1);
});

test("status counts packs, the latest snapshot and jobs with and without audio store audio", async () => {
  const app = setup();
  const job = completedJob();
  completedJob();
  expect(backupStatus(env.db)).toMatchObject({
    jobsWithAudio: 0,
    jobsWithoutAudio: 2,
    latestSnapshotAt: null,
    packBytes: 0,
    packs: 0,
  });
  await put(app, `/jobs/${job.id}/audio`, job.data);
  await put(app, `/backup/packs/${SOURCE}/p1`, pack(500));
  await put(app, `/backup/packs/${SOURCE}/p2`, pack(700));
  await put(app, `/backup/source-db/${SOURCE}`, pack(100));
  const status = backupStatus(env.db);
  expect(status).toMatchObject({
    jobsWithAudio: 1,
    jobsWithoutAudio: 1,
    packBytes: 1200,
    packs: 2,
  });
  expect(status.latestSnapshotAt).not.toBeNull();
});

test("only backup.ts knows the raw keys, and nothing reads an object back from them", async () => {
  const files = [
    ...new Glob("**/*.ts").scanSync(`${import.meta.dir}/..`),
  ].filter((f) => !f.endsWith(".test.ts"));
  const text = new Map(
    await Promise.all(
      files.map(
        async (f) =>
          [f, await Bun.file(`${import.meta.dir}/../${f}`).text()] as const
      )
    )
  );
  expect(
    [...text].filter(([, t]) => t.includes("raw/${")).map(([f]) => f)
  ).toEqual(["backup/backup.ts"]);
  // Never an object read back from the store (`audio.get`); database reads are fine.
  expect(text.get("backup/backup.ts")).not.toContain("audio.get(");
});

test("the server's archive is copied once a day, whole and readable, and the last 7 dates kept", async () => {
  const app = setup();
  const day = (d: number) => new Date(Date.UTC(2026, 9, d, 3));
  expect(
    await snapshotArchive(
      env.db,
      app.audioStore,
      ARCHIVE_COPY_WORKER_URL,
      day(1)
    )
  ).toBe(true);
  expect(
    await snapshotArchive(
      env.db,
      app.audioStore,
      ARCHIVE_COPY_WORKER_URL,
      day(1)
    )
  ).toBe(false);
  const [key] = [...app.audioStore.objects.keys()].filter((k) =>
    k.startsWith("archive/")
  );
  const bytes = app.audioStore.objects.get(key ?? "");
  if (!bytes) {
    throw new Error("no snapshot");
  }
  // A whole database, the copy's own row included.
  const copy = Database.deserialize(bytes);
  expect(copy.query("select name from backup_files").all()).toEqual([]);
  copy.close();
  for (let d = 2; d <= 9; d += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one night after the other
    await snapshotArchive(
      env.db,
      app.audioStore,
      ARCHIVE_COPY_WORKER_URL,
      day(d)
    );
  }
  const archives = env.db
    .select()
    .from(backupFiles)
    .where(eq(backupFiles.kind, "archive"))
    .all();
  expect(archives.map((a) => a.name).sort()).toEqual(
    [3, 4, 5, 6, 7, 8, 9].map((d) => `2026-10-0${d}`)
  );
  expect(
    [...app.audioStore.objects.keys()].filter((k) => k.startsWith("archive/"))
  ).toHaveLength(7);
});

const PASSAGES = 500;

const seedPassages = (): void => {
  env.db
    .insert(searchPassages)
    .values(
      Array.from({ length: PASSAGES }, (_, n) => ({
        capturedFrom: new Date(n + 1),
        conversationId: "fixture-conversation",
        embedding: [1, 0],
        firstTurn: 0,
        id: `passage-${n}`,
        jobId: "fixture-job",
        languageCode: "en",
        lastTurn: 0,
        model: "fixture",
        personIds: [],
        speakers: [],
        text: `words ${n}`,
        textHash: `hash-${n}`,
      }))
    )
    .run();
};

// The timer callbacks that ran while the archive was copied to `to`.
const ticksDuringCopy = async (to: string): Promise<number> => {
  const fired = { ticks: 0 };
  const timer = setInterval(() => {
    fired.ticks += 1;
  }, 0);
  try {
    await copyArchive(env.db, to, ARCHIVE_COPY_WORKER_URL);
    return fired.ticks;
  } finally {
    clearInterval(timer);
  }
};

const integrityOf = (file: string): string => {
  const copy = new Database(file, { readonly: true });
  try {
    return copy.query("pragma integrity_check").values().flat().join();
  } finally {
    copy.close();
  }
};

// The server files that name the synchronous copy, besides its own.
const copyCallers = async (): Promise<string[]> => {
  const files = (
    await Array.fromAsync(new Glob("**/*.ts").scan(`${import.meta.dir}/..`))
  ).filter((f) => !(f.endsWith(".test.ts") || f === "store/archive.ts"));
  const texts = await Promise.all(
    files.map((f) => Bun.file(`${import.meta.dir}/../${f}`).text())
  );
  return files.filter((_, i) => texts[i]?.includes("copyArchiveFile"));
};

// The archive copied while timers run: the timer callbacks that fired, and the copy's integrity and row counts.
const copiedWhileTimersRun = async (): Promise<{
  counts: Record<string, number>;
  integrity: string;
  ticks: number;
}> => {
  const to = join(tmpdir(), `voice-copy-${randomUUID()}.sqlite`);
  try {
    const ticks = await ticksDuringCopy(to);
    return { counts: rowsIn(to), integrity: integrityOf(to), ticks };
  } finally {
    await rm(to, { force: true });
  }
};

describe("voice-archive-copy-off-event-loop", () => {
  it("the snapshot and its search cleanup run in a worker while the server's timers fire", async () => {
    seedPassages();
    const kept = rowsIn(archiveFile(env.db) ?? "");
    const copy = await copiedWhileTimersRun();
    // A copy on this thread would resolve before any timer could run.
    expect(copy.ticks).toBeGreaterThan(0);
    expect(copy.integrity).toBe("ok");
    expect(Object.keys(copy.counts)).toStrictEqual(Object.keys(kept));
    expect([kept.search_passages, copy.counts.search_passages]).toStrictEqual([
      PASSAGES,
      0,
    ]);
    // Only the worker runs the synchronous copy.
    expect(await copyCallers()).toStrictEqual([
      "backup/archive-copy-worker.ts",
    ]);
  });
});

// The archive copy and export stream files: a whole read of the archive or of a recording would hold it in memory.
const WHOLE_READ =
  /\.(?:arrayBuffer|bytes)\(\)|readFileSync\(|readFile\((?![^)]*(?:manifest\.json|staging}\.date))/g;
const wholeReadsOf = (source: string) => source.match(WHOLE_READ) ?? [];

test("the archive copy and export never read a whole file into memory", async () => {
  const files = [
    "backup.ts",
    "export.ts",
    "archive-copy.ts",
    "archive-copy-worker.ts",
    "restic.ts",
  ];
  const sources = await Promise.all(
    files.map((f) => Bun.file(new URL(f, import.meta.url)).text())
  );
  expect(sources.map(wholeReadsOf)).toEqual(files.map(() => []));
  expect(
    wholeReadsOf(
      'await Bun.file(archive).bytes(); await readFile(join(folder, "manifest.json"))'
    )
  ).toEqual([".bytes()"]);
});

describe("voice-verified-retry", () => {
  const ok = 200;
  const badRequest = 400;
  const packPath = `/backup/packs/${SOURCE}/p1`;
  for (const damage of ["missing", "corrupt"]) {
    it(`repairs a ${damage} pack only from valid bytes`, async () => {
      const app = setup();
      const data = pack();
      await put(app, packPath, data);
      if (damage === "missing") {
        app.audioStore.objects.clear();
      } else {
        app.audioStore.objects.set(
          `raw/${SOURCE}/p1-${sha256Hex(data)}.pack`,
          pack()
        );
      }
      expect((await held(app)).packs).toStrictEqual([]);
      expect((await put(app, packPath, pack(), sha256Hex(data))).status).toBe(
        badRequest
      );
      expect(await (await put(app, packPath, data)).json()).toStrictEqual({
        stored: true,
      });
      expect((await held(app)).packs).toHaveLength(1);
    });
  }

  const dir = join(scratch, "disk");
  it("invalidates a verified inventory entry on same-sized damage", async (): Promise<void> => {
    const audio = diskAudioStore(dir);
    const key = "evidence.pack";
    const data = pack();
    const sha = sha256Hex(data);
    await audio.put(key, data);
    expect(await audio.matches(key, sha, true)).toBe(true);
    expect(await audio.matches(key, sha, true)).toBe(true);
    await writeFile(join(dir, key), pack(data.length));
    expect(await audio.matches(key, sha, true)).toBe(false);
  });
  it("repairs corrupt disk audio without creating work", async () => {
    const audio = diskAudioStore(dir);
    const app = createApp(
      services(testConfig("http://127.0.0.1:1"), env.db, { audio })
    );
    const job = completedJob();
    const key = `jobs/${job.sha}.ogg`;
    const path = `/jobs/${job.id}/audio`;
    expect((await put(app, path, job.data)).status).toBe(ok);
    await writeFile(join(dir, key), pack(job.data.length));
    expect((await put(app, path, job.data)).status).toBe(ok);
    expect(await audio.get(key)).toStrictEqual(job.data);
    expect(countRows(env.db, transcriptionJobs)).toBe(1);
  });
});

describe("voice-verified-restore", () => {
  const dir = scratch;
  const source = join(dir, "source");
  const folder = join(dir, "out");
  const key = "jobs/recording.ogg";
  const installed = join(dir, "restored.sqlite");
  const save = (): ReturnType<typeof exportArchive> =>
    exportArchive(env.db, source, folder, ARCHIVE_COPY_WORKER_URL);
  const tamper = async (corrupt: Uint8Array): Promise<void> => {
    await writeFile(join(folder, "audio", key), corrupt);
    const path = join(folder, "manifest.json");
    const manifest = await Bun.file(path).json();
    manifest.files[`audio/${key}`].sha256 = sha256Hex(corrupt);
    await writeFile(path, JSON.stringify(manifest));
  };
  it("refuses a corrupt source object", async () => {
    const job = completedJob(undefined, key);
    await writeFile(join(source, key), pack(job.data.length));
    await expect(save()).rejects.toThrow("audio integrity");
  });
  it("refuses corrupt bytes even if the export manifest agrees", async () => {
    const job = completedJob(undefined, key);
    const corrupt = pack(job.data.length);
    await writeFile(join(source, key), job.data);
    await save();
    await tamper(corrupt);
    await expect(
      importArchive(folder, installed, join(dir, "restored"))
    ).rejects.toThrow("audio integrity");
    expect(await Bun.file(installed).exists()).toBe(false);
  });
});

const restoredBytes = (dir: string, sha: string): Promise<Uint8Array[]> => {
  const keys = env.db
    .select()
    .from(backupFiles)
    .all()
    .map((row) => row.key);
  if (keys.length !== 2) {
    throw new Error("Both raw receipts required");
  }
  return Promise.all(
    [...keys, `jobs/${sha}.ogg`].map((key) => Bun.file(join(dir, key)).bytes())
  );
};
describe("voice backup receipt parity", () => {
  const prepare = async (): Promise<{
    root: string;
    source: string;
    job: ReturnType<typeof completedJob>;
    audio: ReturnType<typeof diskAudioStore>;
    folder: string;
  }> => {
    const root = join(scratch, randomUUID());
    const source = join(root, "audio");
    const audio = diskAudioStore(source);
    const app = createApp(
      services(testConfig("http://127.0.0.1:1"), env.db, { audio })
    );
    const job = completedJob();
    mapJob(env.db, job.id, [
      [Date.parse("2020-01-01T00:00Z"), Date.parse("2020-01-01T00:01Z")],
    ]);
    await put(app, `/jobs/${job.id}/audio`, job.data);
    await put(app, `/backup/packs/${SOURCE}/p1`, pack());
    await put(app, `/backup/source-db/${SOURCE}`, pack());
    return { root, source, job, audio, folder: join(root, "out") };
  };
  it("restores job audio, source snapshot, pack, receipts and the exact time map", async (): Promise<void> => {
    const { root, source, job, folder } = await prepare();
    await exportArchive(env.db, source, folder, ARCHIVE_COPY_WORKER_URL);
    const restored = join(root, "restored");
    await importArchive(folder, join(root, "installed.sqlite"), restored);
    const db = connect(join(root, "installed.sqlite"));
    using client = db.$client;
    expect(client.inTransaction).toBe(false);
    expect(db.select().from(transcriptionJobs).all()).toStrictEqual(
      env.db.select().from(transcriptionJobs).all()
    );
    expect(db.select().from(backupFiles).all()).toStrictEqual(
      env.db.select().from(backupFiles).all()
    );
    expect(await restoredBytes(restored, job.sha)).toStrictEqual(
      await restoredBytes(source, job.sha)
    );
  });
  it("refuses an export missing raw bytes with a receipt", async (): Promise<void> => {
    const { audio, source, folder } = await prepare();
    const [row] = env.db
      .select()
      .from(backupFiles)
      .where(eq(backupFiles.kind, "pack"))
      .all();
    if (!row) {
      throw new Error("Missing pack fixture");
    }
    await audio.delete(row.key);
    await expect(
      exportArchive(env.db, source, folder, ARCHIVE_COPY_WORKER_URL)
    ).rejects.toThrow("audio integrity");
  });
});
