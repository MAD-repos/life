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
import { runtimeFakeShell } from "../../test-support/runtime-fakes";
import { TEST_LAUNCH_WITHIN_MS } from "../../test-support/test-launch";
import { READS_SERVER } from "../contract";
import { codexAppRuntime } from "./codex-app-runtime";
import {
  codexThreadParamsOf,
  MAIN_SESSION_CODEX,
  SECOND_LIFE_CODEX,
} from "./codex-thread-params";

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

// Regression case agent-service-codex-block-ignores-timeout (#2726): under load a signed-in Codex's `login status` outlasted the
// probe's 5 s and read as blocked.
test("a Codex sign-in check that times out is no block", async () => {
  const slow = runtimeFakeShell("exec sleep 1");
  expect(await readCodexBlock(slow, true, 100)).toBeUndefined();
});

test("full main keeps native tools, helpers, project docs and skills while Life owns its scoped endpoints", () => {
  expect(MAIN_SESSION_CODEX.features).not.toHaveProperty("hooks");
  expect(MAIN_SESSION_CODEX.features).toMatchObject({ plugins: false });
  const mainAgent = { ...agent, isMainSession: true };
  const main = codexThreadParamsOf(mainAgent, true).config as {
    mcp_servers: Record<string, unknown>;
  } & Record<string, unknown>;
  expect(main).toMatchObject(MAIN_SESSION_CODEX);
  expect(main).not.toHaveProperty("web_search");
  expect(main).not.toHaveProperty("project_doc_max_bytes");
  expect(main).not.toHaveProperty("skills");
  expect(main.features).not.toHaveProperty("multi_agent");
  expect(main.mcp_servers.made_up).toBeUndefined();
  // Life's own agent tool server wins over a server of his named the same.
  expect(main.mcp_servers.agent_service).toEqual({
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
