import { expect, onTestFinished, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { isTranscriptFolderNamedInFull } from "./claude-transcripts";
import { replayProxy } from "./model-replay";
import {
  callsOf,
  casesOf,
  countsOf,
  endWorkerOf,
  keptJudge,
  marksAcross,
  openedOf,
  publishSnapshot,
  readRun,
  readSnapshot,
  runCase,
} from "./question-cases";

const file = {
  about: "made-up cases",
  cases: [
    {
      asker: "owner",
      contain: ["Ana moved to Lyon in March"],
      id: "C1",
      not: { contain: ["Ana moved to Paris"] },
      question: "Where does Ana live now?",
    },
    {
      asker: "mined",
      contain: ["the deposit was paid"],
      id: "B2",
      question: "Did I pay the deposit?",
    },
  ],
};

test("cases are read strictly: a question, at least one point a right reply holds, an id that starts with its kind", () => {
  expect(casesOf(file).map((c) => [c.id, c.not.contain.length])).toEqual([
    ["C1", 1],
    ["B2", 0],
  ]);
  expect(casesOf(file, ["B2"]).map((c) => c.id)).toEqual(["B2"]);
  const [first] = file.cases;
  expect(() =>
    casesOf({ ...file, cases: [{ ...first, contain: [] }] })
  ).toThrow();
  expect(() => casesOf({ ...file, cases: [{ ...first, id: "x1" }] })).toThrow();
});

test("a case passes when the reply states every point it must hold and none it must not; the judge is never told which is which", async () => {
  const [c] = casesOf(file);
  const seen: unknown[] = [];
  const run = (grades: Record<string, "stated" | "absent">) =>
    runCase(c as NonNullable<typeof c>, {
      ask: () => Promise.resolve("She lives in Lyon since March."),
      dir: "/nowhere",
      grade: (facts, claims) => {
        seen.push(facts, claims);
        return Promise.resolve(
          facts.map((f) => ({
            fact: f.id,
            grade: grades[f.id] ?? "absent",
            memoryLines: [],
            why: "",
          }))
        );
      },
      run: "r1",
      today: "2026-11-10",
    });
  const good = await run({ c0: "stated", n0: "absent" });
  expect([good.passed, good.reply]).toEqual([
    true,
    "She lives in Lyon since March.",
  ]);
  expect(good.points.map((p) => [p.id, p.mark])).toEqual([
    ["c0", "ok"],
    ["n0", "ok"],
  ]);
  expect((await run({ c0: "absent", n0: "absent" })).passed).toBe(false);
  expect((await run({ c0: "stated", n0: "stated" })).passed).toBe(false);
  expect(seen[1]).toEqual([
    { date: "2026-11-10", id: "reply", text: "She lives in Lyon since March." },
  ]);
});

test("a block case passes when the reply shows its one kind of block, its closing question aside, with no judge asked", async () => {
  const fence = (kind: string, body: unknown) =>
    `\`\`\`life:${kind}\n${JSON.stringify(body)}\n\`\`\`\n`;
  const place = fence("place", { address: "12 Rue Neuve", name: "Dr Lemaire" });
  const question = fence("question", { answers: ["Call them", "Not now"] });
  const [c] = casesOf({
    about: "made-up",
    cases: [
      {
        asker: "owner",
        block: "place",
        id: "B9",
        question: "Where's the dentist?",
      },
    ],
  });
  expect(() =>
    casesOf({ ...file, cases: [{ ...file.cases[0], block: "map" }] })
  ).toThrow();
  const run = (reply: string) =>
    runCase(c as NonNullable<typeof c>, {
      ask: () => Promise.resolve(reply),
      dir: "/nowhere",
      grade: () => Promise.reject(new Error("no judge for a block")),
      run: "r1",
      today: "2026-11-30",
    });
  const good = await run(`It's on Rue Neuve.\n${place}${question}`);
  expect([good.passed, good.points]).toEqual([
    true,
    [{ fact: "shows place, shown place", id: "b0", mark: "ok", true: true }],
  ]);
  const both = await run(`${place}${fence("items", ["life:ask/1"])}`);
  expect([both.passed, both.points[0]?.fact]).toEqual([
    false,
    "shows place, shown place items",
  ]);
  expect((await run(`Rue Neuve.\n${question}`)).passed).toBe(false);
});

test("an ask that fails is the case's error; the report is counts by kind and asker", async () => {
  const [c] = casesOf(file);
  await expect(
    runCase(c as NonNullable<typeof c>, {
      ask: () => Promise.reject(new Error("refused")),
      dir: "/nowhere",
      grade: () => Promise.resolve([]),
      run: "r1",
      today: "2026-11-10",
    })
  ).rejects.toThrow();
  expect(
    countsOf([
      { asker: "owner", id: "C1", passed: true },
      { asker: "owner", id: "C2", passed: false },
      { asker: "mined", id: "B2" },
      { asker: "mined", error: "timed out", id: "B3" },
    ])
  ).toEqual([
    { asked: 1, cases: 2, key: "B mined", passed: 0 },
    { asked: 2, cases: 2, key: "C owner", passed: 1 },
  ]);
});

test("the marks across runs: ids and marks only, the must-hold points no baseline run found, a run of two files", () => {
  const row = (id: string, marks: string[]) => ({
    id,
    passed: marks.every((m) => m === "ok"),
    points: marks.map((mark, i) => ({ id: i < 2 ? `c${i}` : "n0", mark })),
  });
  const runs = [
    [row("C1", ["ok", "miss", "ok"])],
    // A baseline asked by two processes: its rows are the two files' together.
    [row("C1", ["miss", "miss", "WRONG"]), row("C2", ["ok", "ok", "ok"])],
    [row("C1", ["ok", "ok", "ok"])],
    [row("C1", ["ok", "ok", "ok"])],
  ];
  expect(marksAcross(runs, 2)).toEqual({
    laterOk: 1,
    never: [{ key: "C1 c1", marks: ["miss", "miss", "ok", "ok"] }],
    runs: [
      { cases: 1, passed: 0, points: 3, pointsOk: 2, wrong: 0 },
      { cases: 2, passed: 1, points: 6, pointsOk: 3, wrong: 1 },
      { cases: 1, passed: 1, points: 3, pointsOk: 3, wrong: 0 },
      { cases: 1, passed: 1, points: 3, pointsOk: 3, wrong: 0 },
    ],
  });
});

test("a run with no result file is an error, never a baseline that found nothing", () => {
  expect(() => readRun("no-such-run+other")).toThrow(
    "no result file no-such-run"
  );
});

test("the calls keep the tool, its arguments and the size it returned, in order; a line with no tool is dropped", () => {
  expect(
    callsOf([
      {
        args: { name: "Ana" },
        chars: 120,
        tool: "read_people_and_organizations",
      },
      { chars: 5 },
      { args: { id: "person:ana/month/2024-03" }, chars: 900, tool: "fetch" },
      { tool: "search" },
    ])
  ).toEqual([
    {
      args: { name: "Ana" },
      chars: 120,
      tool: "read_people_and_organizations",
    },
    { args: { id: "person:ana/month/2024-03" }, chars: 900, tool: "fetch" },
    { args: {}, chars: 0, tool: "search" },
  ]);
});

test("the parts opened, as counts: a person's read is its now, a ref its part, a conversation id or a malformed ref other", () => {
  expect(
    openedOf([
      { args: { name: "Ana" }, tool: "read_people_and_organizations" },
      { args: { id: "person:ana/evidence" }, tool: "fetch" },
      {
        args: { id: "person:ana/evidence/2024-03/before/2024-03-15" },
        tool: "fetch",
      },
      { args: { id: "person:ana/month" }, tool: "fetch" },
      {
        args: { before: "2024-03-15", name: "Ana" },
        tool: "read_people_and_organizations",
      },
      { args: { id: "conv_123" }, tool: "fetch" },
      { args: { query: "flat" }, tool: "search" },
      { tool: "fetch" },
    ])
  ).toEqual({
    parts: { evidence: 3, now: 1, other: 3 },
    tools: { fetch: 5, read_people_and_organizations: 2, search: 1 },
  });
});

test("the marks across read an old result file (tools as names) and a new one (with its calls) together", () => {
  const old = {
    id: "C1",
    passed: false,
    points: [{ id: "c0", mark: "miss" }],
    tools: ["fetch"],
  };
  const now = {
    calls: [{ args: { id: "person:ana/now" }, chars: 10, tool: "fetch" }],
    id: "C1",
    passed: true,
    points: [{ id: "c0", mark: "ok" }],
    tools: ["fetch"],
  };
  expect(marksAcross([[old], [now]], 1)).toEqual({
    laterOk: 0,
    never: [{ key: "C1 c0", marks: ["miss", "ok"] }],
    runs: [
      { cases: 1, passed: 0, points: 1, pointsOk: 0, wrong: 0 },
      { cases: 1, passed: 1, points: 1, pointsOk: 1, wrong: 0 },
    ],
  });
});

const questionProvider = (): { url: string; counter: { calls: number } } => {
  const counter = { calls: 0 };
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req: Request): Promise<Response> {
      counter.calls += 1;
      const body = z
        .object({ messages: z.array(z.string()).nonempty() })
        .safeParse(await req.json());
      if (
        req.method !== "POST" ||
        new URL(req.url).pathname !== "/v1/messages" ||
        !body.success
      ) {
        return new Response("unexpected request", { status: 400 });
      }
      return Response.json({ text: "She lives in Lyon since March." });
    },
  });
  onTestFinished(() => upstream.stop(true));
  return {
    url: `http://127.0.0.1:${upstream.port}`,
    counter,
  };
};
const recordedAsk =
  (
    proxy: ReturnType<typeof replayProxy>
  ): ((x: { question: string }) => Promise<string>) =>
  async (x: { question: string }): Promise<string> => {
    const response = await fetch(`${proxy.url}/v1/messages`, {
      body: JSON.stringify({ messages: [x.question] }),
      headers: { "content-type": "application/json" },
      keepalive: false,
      method: "POST",
    });
    if (!response.ok) {
      throw new Error("recorded response missing");
    }
    const answer = z.object({ text: z.string() }).parse(await response.json());
    return answer.text;
  };
const questionJudge = (): {
  counter: { calls: number };
  judged: Parameters<typeof keptJudge>[2];
} => {
  const counter = { calls: 0 };
  const judged: Parameters<typeof keptJudge>[2] = (facts) => {
    counter.calls += 1;
    return Promise.resolve(
      facts.map((f) => ({
        fact: f.id,
        grade: f.id.startsWith("c") ? ("stated" as const) : ("absent" as const),
        memoryLines: [],
        why: "",
      }))
    );
  };
  return { judged, counter };
};

test("replaying a recorded JSON answer with changed points reuses the provider response and refuses a stale grade", async () => {
  const provider = questionProvider();
  const dir = await mkdtemp(join(tmpdir(), "question-cases-"));
  const judge = questionJudge();
  const [c] = casesOf(file);
  if (!c) {
    throw new Error("missing question fixture");
  }
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const proxyFor = (
    mode: "record" | "replay"
  ): ReturnType<typeof replayProxy> =>
    replayProxy(join(dir, "model.jsonl"), mode, provider.url);
  const askThrough = (
    proxy: ReturnType<typeof replayProxy>,
    mode: "record" | "replay",
    hasChanged = false
  ): ReturnType<typeof runCase> =>
    runCase(hasChanged ? { ...c, contain: ["Ana moved to Nice"] } : c, {
      ask: recordedAsk(proxy),
      dir,
      grade: keptJudge(join(dir, "grades.jsonl"), mode, judge.judged),
      run: "run-1",
      today: "2026-03-01",
    });
  const record = proxyFor("record");
  try {
    expect((await askThrough(record, "record")).passed).toBe(true);
    expect([provider.counter.calls, judge.counter.calls]).toStrictEqual([1, 1]);
  } finally {
    await record.stop();
  }
  const replay = proxyFor("replay");
  onTestFinished(() => replay.stop());
  expect((await askThrough(replay, "replay")).passed).toBe(true);
  const ungraded = await askThrough(replay, "replay", true);
  expect([
    provider.counter.calls,
    judge.counter.calls,
    replay.asked.provider,
    replay.asked.replayed,
  ]).toStrictEqual([1, 1, 0, 2]);
  // Its row keeps the reply and the points it was to be graded on, each `ungraded`: asked and not found.
  expect(ungraded).toMatchObject({
    error: "no recorded grade",
    points: [
      { id: "c0", mark: "ungraded", true: true },
      { id: "n0", mark: "ungraded", true: false },
    ],
    reply: "She lives in Lyon since March.",
  });
  expect(marksAcross([[ungraded]]).runs).toEqual([
    { cases: 1, passed: 0, points: 2, pointsOk: 0, wrong: 0 },
  ]);
});

test("a snapshot is one safe name, published whole: making `nov` leaves `nov.staging` be, and a crash before the rename leaves nothing to run", async () => {
  const root = mkdtempSync(join(tmpdir(), "question-snapshots-"));
  const made = { day: "2026-11-01", now: "2026-11-01T10:00:00.000Z" };
  await Promise.all(
    ["../x", ".nov", "a/b", "x".repeat(41), ""].map((bad) =>
      expect(
        publishSnapshot(root, bad, () => Promise.resolve(made))
      ).rejects.toThrow("not a snapshot name")
    )
  );
  await publishSnapshot(root, "nov.staging", (dir) => {
    writeFileSync(join(dir, "kept.txt"), "recordings");
    return Promise.resolve(made);
  });
  await publishSnapshot(root, "nov", () =>
    Promise.resolve({ ...made, now: "2026-11-01T09:00:00.000Z" })
  );
  expect(existsSync(join(root, "nov.staging", "kept.txt"))).toBe(true);
  expect(readSnapshot(undefined, root).name).toBe("nov.staging");
  // A fill that fails removes only its own staging folder.
  await expect(
    publishSnapshot(root, "dec", () => Promise.reject(new Error("cut")))
  ).rejects.toThrow("cut");
  expect(readdirSync(join(root, ".staging"))).toEqual([]);
  // A crash after snapshot.json and before the rename: its folder stays in .staging, which no read lists.
  const fresh = mkdtempSync(join(tmpdir(), "question-snapshots-"));
  mkdirSync(join(fresh, ".staging", "jan-x"), { recursive: true });
  writeFileSync(
    join(fresh, ".staging", "jan-x", "snapshot.json"),
    JSON.stringify(made)
  );
  mkdirSync(join(fresh, "feb"));
  writeFileSync(join(fresh, "feb", "snapshot.json"), '{"day":');
  expect(() => readSnapshot(undefined, fresh)).toThrow("no snapshot");
});

test("a case's clone is refused when its agents' transcripts would be named by a hash, never found to remove", () => {
  const clone = (name: string, id: string) =>
    join(
      "/Users/someone/Library/Application Support/Life/question-cases",
      name,
      "asking",
      id,
      "state"
    );
  expect(
    isTranscriptFolderNamedInFull(clone("x".repeat(40), "C12-long-id"))
  ).toBe(true);
  expect(
    isTranscriptFolderNamedInFull(clone("x".repeat(40), `C${"y".repeat(60)}`))
  ).toBe(false);
});

// Block on an open pipe, with the worker identity in argv from process start.
const waitingWorker = (name: string) =>
  Bun.spawn(["sh", "-c", "read line", name], { stdin: "pipe" });

test("a retry first ends the worker a killed run left in its clone, and waits for it", async () => {
  const at = join(mkdtempSync(join(tmpdir(), "question-worker-")), "A1");
  const left = waitingWorker(join(at, "asked.json"));
  const other = waitingWorker("unrelated");
  try {
    await endWorkerOf(at);
    expect(() => process.kill(left.pid, 0)).toThrow();
    expect(() => process.kill(other.pid, 0)).not.toThrow();
  } finally {
    left.stdin.end();
    other.stdin.end();
    await Promise.all([left.exited, other.exited]);
  }
});
