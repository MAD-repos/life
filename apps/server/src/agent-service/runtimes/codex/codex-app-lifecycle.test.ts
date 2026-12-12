import { expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { untilAnswers } from "../../../core/proc";
import { CODEX_HOME, readCodexBlock } from "../../../models/runtime-auth";
import {
  agent,
  fakeCodex,
  fakeDir,
  logFile,
} from "../../test-support/codex-app-fixture";
import {
  runtimeFakeCommand,
  runtimeFakeShell,
} from "../../test-support/runtime-fakes";
import { TEST_LAUNCH_WITHIN_MS } from "../../test-support/test-launch";
import { READS_SERVER } from "../contract";
import {
  codexAppRuntime,
  codexThreadParamsOf,
  MAIN_SESSION_CODEX,
  SECOND_LIFE_CODEX,
} from "./codex-app-runtime";
import { codexServerOf } from "./codex-server";

/** Waits for the fake server tagged `tag` to log its input's end: Life has closed it, so its requests reject. */
const untilClosed = (tag: string) =>
  untilAnswers(
    async () =>
      readFileSync(logFile, "utf8").includes(
        JSON.stringify({ agent: tag, msg: { method: "<end>" } })
      ) || undefined,
    `${tag}'s close`,
    TEST_LAUNCH_WITHIN_MS,
    10
  );

test("a server let go once idle is never handed out again, and a request to it rejects at once", async () => {
  const serverOf = codexServerOf(
    () =>
      Promise.resolve({
        command: [fakeCodex, "app-server"],
        env: { LIFE_DESK_AGENT: "idle-let-go" },
      }),
    () => ({ result: {} }),
    10,
    TEST_LAUNCH_WITHIN_MS
  );
  const one = await serverOf();
  await untilClosed("idle-let-go");
  await expect(one.request("thread/start", {})).rejects.toThrow("exited");
  expect(await serverOf()).not.toBe(one);
});

test("a server that dies as it starts says its exit code", async () => {
  const dies = runtimeFakeCommand("process.exit(3);");
  const serverOf = codexServerOf(
    () => Promise.resolve({ command: [...dies, "app-server"], env: {} }),
    () => ({ result: {} }),
    10,
    TEST_LAUNCH_WITHIN_MS
  );
  await expect(serverOf()).rejects.toThrow("code 3, signal null");
});

// Regression case codex-idle-closes-starting-server (5 Dec 2026): the idle timer armed at launch closed the server under a
// slow `thread/start` ("codex app-server exited" on a loaded Mac).
test("a request in flight keeps the server warm: a thread slower to start than its idle wait still starts (#2203)", async () => {
  const serverOf = codexServerOf(
    () =>
      Promise.resolve({
        command: [fakeCodex, "app-server"],
        env: { LIFE_DESK_AGENT: "warm-in-flight" },
      }),
    () => ({ result: {} }),
    10,
    TEST_LAUNCH_WITHIN_MS
  );
  const s = await serverOf();
  expect(await s.request("thread/start", { slow: true })).toMatchObject({
    thread: { id: "thr_1" },
  });
  expect(await serverOf()).toBe(s);
  await untilClosed("warm-in-flight");
  await expect(s.request("thread/start", {})).rejects.toThrow("exited");
});

const TURN_ID = /^turn_/;
test("codex-steer-independent-fixture: a steer goes into the running turn by `turn/steer`, even right after launch, before `turn/start` names it; never a new turn", async () => {
  const rt = codexAppRuntime(false, TEST_LAUNCH_WITHIN_MS, 5000, {
    readProgram: () => fakeCodex,
  });
  // Thread ids repeat across this file's servers: only what this test sent.
  const from = readFileSync(logFile, "utf8").length;
  const steersOf = (thread: string) =>
    readFileSync(logFile, "utf8")
      .slice(from)
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l).msg)
      .filter((m) => m.params?.threadId === thread)
      .filter((m) => m.method === "turn/steer" || m.method === "turn/start");
  // `start`, then `talk`: each steered while `turn/start` is still on its way.
  const s = await rt.start(agent, "[slow-start] first");
  expect(await rt.steer(s.ref, "news one")).toBe(true);
  await rt.cancel(s.ref);
  await s.ended;
  const t = await rt.talk(agent, s.ref, "[slow-start] second", () => undefined);
  expect(await rt.steer(s.ref, "news two")).toBe(true);
  await rt.cancel(s.ref);
  await t.ended;
  expect(
    steersOf(s.ref).map((m) => [
      m.method,
      m.params.expectedTurnId ?? null,
      m.params.input[0].text,
    ])
  ).toEqual([
    ["turn/start", null, expect.stringContaining("first")],
    ["turn/steer", expect.stringMatching(TURN_ID), "news one"],
    ["turn/start", null, expect.stringContaining("second")],
    ["turn/steer", expect.stringMatching(TURN_ID), "news two"],
  ]);
  await rt.stop(s.ref);
});

test("Codex is blocked while its home is signed out (`codex login status`), and compacts a thread by `thread/compact/start` once its compaction item came, with what it spent (codex-compaction-tokens-uncounted)", async () => {
  const rt = codexAppRuntime(false, TEST_LAUNCH_WITHIN_MS, 5000, {
    probeWithin: TEST_LAUNCH_WITHIN_MS,
    readProgram: () => fakeCodex,
  });
  expect(await rt.block()).toBeUndefined();
  const signedOut = join(fakeDir, "signed-out");
  writeFileSync(signedOut, "");
  try {
    expect(await rt.block()).toContain("Not logged in");
  } finally {
    rmSync(signedOut);
  }
  writeFileSync(logFile, "");
  const s = await rt.start(agent, "hello");
  await s.ended;
  // codex-compaction-tokens-uncounted (#2436): what it spent is its total's move past the one the resume replayed.
  expect(await rt.compact?.(agent, s.ref)).toMatchObject({
    tokensCached: 0,
    tokensIn: 500,
    tokensOut: 40,
  });
  // With no total replayed, the first one is the thread's whole life: none rather than counted twice.
  const replaysNone = join(fakeDir, "resume-replays-none");
  writeFileSync(replaysNone, "");
  try {
    expect(await rt.compact?.(agent, s.ref)).toBeUndefined();
  } finally {
    rmSync(replaysNone);
  }
  // A replayed or no-op total, the same as before: none, never a compaction of zero tokens.
  const spendsNone = join(fakeDir, "compact-spends-none");
  writeFileSync(spendsNone, "");
  try {
    expect(await rt.compact?.(agent, s.ref)).toBeUndefined();
  } finally {
    rmSync(spendsNone);
  }
  const methods = readFileSync(logFile, "utf8")
    .trim()
    .split("\n")
    .map((l) => (JSON.parse(l) as { msg: { method?: string } }).msg.method);
  expect(methods).toContain("thread/compact/start");
  await rt.stop(s.ref);
});

test("a Codex compaction that fails says why, and one stopped while it runs ends at once", async () => {
  const rt = codexAppRuntime(false, TEST_LAUNCH_WITHIN_MS, 5000, {
    readProgram: () => fakeCodex,
  });
  const s = await rt.start(agent, "hello");
  await s.ended;
  const fails = join(fakeDir, "compact-fails");
  writeFileSync(fails, "");
  try {
    await expect(rt.compact?.(agent, s.ref)).rejects.toThrow(
      "Test: compaction failed"
    );
  } finally {
    rmSync(fails);
  }
  const hangs = join(fakeDir, "compact-hangs");
  writeFileSync(hangs, "");
  try {
    // The failing half already logged one `thread/compact/start`: wait for this one, so the stop hits the compaction.
    const from = readFileSync(logFile, "utf8").length;
    const compacting = rt.compact?.(agent, s.ref);
    await untilAnswers(
      async () =>
        readFileSync(logFile, "utf8")
          .slice(from)
          .includes('"thread/compact/start"') || undefined,
      "the compaction's start",
      TEST_LAUNCH_WITHIN_MS,
      10
    );
    await rt.stop(s.ref);
    await expect(compacting).rejects.toThrow("cancelled");
  } finally {
    rmSync(hangs);
  }
});

test("Codex's sign-in check runs in the home its sessions run on: his, or Life's own for a second Life", async () => {
  const probe = runtimeFakeShell('echo "home=$CODEX_HOME"\nexit 1');
  expect(await readCodexBlock(probe, false)).toContain(`home=${CODEX_HOME}`);
  expect(await readCodexBlock(probe, true)).toBe("codex login status: home=");
});

// Regression case desk-codex-block-ignores-timeout (#2726): under load a signed-in Codex's `login status` outlasted the
// probe's 5 s and read as blocked.
test("a Codex sign-in check that times out is no block", async () => {
  const slow = runtimeFakeShell("exec sleep 1");
  expect(await readCodexBlock(slow, true, 100)).toBeUndefined();
});

test("the main session's Codex on his own Life is slim: his MCP servers off (never Life's agent tools or reads), no plugins, apps, project docs or skills; hooks, shell and the web stay; a worker's and a second Life's threads are untouched", () => {
  expect(MAIN_SESSION_CODEX.features).not.toHaveProperty("hooks");
  expect(MAIN_SESSION_CODEX.features).toMatchObject({ plugins: false });
  const mainAgent = { ...agent, isMainSession: true };
  const main = codexThreadParamsOf(mainAgent, true).config as {
    mcp_servers: Record<string, unknown>;
  } & Record<string, unknown>;
  expect(main).toMatchObject(MAIN_SESSION_CODEX);
  expect(main).not.toHaveProperty("web_search");
  expect(main.mcp_servers.made_up).toBeUndefined();
  // Life's own agent tool server wins over a server of his named the same.
  expect(main.mcp_servers.desk).toEqual({
    http_headers: { Authorization: `Bearer ${agent.agentToolConnection.key}` },
    url: agent.agentToolConnection.url,
  });
  expect(main.mcp_servers[READS_SERVER]).toMatchObject({
    url: expect.any(String),
  });
  const worker = codexThreadParamsOf(agent, true).config as Record<
    string,
    unknown
  >;
  expect(worker).not.toHaveProperty("skills");
  expect(worker).not.toHaveProperty("project_doc_max_bytes");
  const second = codexThreadParamsOf(mainAgent, false).config as Record<
    string,
    unknown
  >;
  expect(second).toMatchObject(SECOND_LIFE_CODEX);
  expect(second).toMatchObject({ features: { hooks: false } });
});
