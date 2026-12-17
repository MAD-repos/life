import { expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CODEX_HOME, readCodexBlock } from "../../../models/runtime-auth";
import {
  agent,
  fakeCodex,
  fakeDir,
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

test("Codex is blocked while its home is signed out (`codex login status`)", async () => {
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
  // His conversation compacts as Codex does by itself (the owner's word of 17 Dec 2026); a worker keeps Life's window.
  expect(main).not.toHaveProperty("model_auto_compact_token_limit");
  expect(worker.model_auto_compact_token_limit).toBe(300_000);
  expect(worker).not.toHaveProperty("skills");
  expect(worker).not.toHaveProperty("project_doc_max_bytes");
  const second = codexThreadParamsOf(mainAgent, false).config as Record<
    string,
    unknown
  >;
  expect(second).toMatchObject(SECOND_LIFE_CODEX);
  expect(second).toMatchObject({ features: { hooks: false } });
});
