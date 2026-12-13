import { expect, test as it, setDefaultTimeout } from "bun:test";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  TEST_LAUNCH_WITHIN_MS,
  TEST_RUNTIME_TIMEOUT_MS,
} from "../../test-support/test-launch";
import { setupPiRuntime } from "../../test-support/test-pi-runtime";

import { piRuntime } from "./pi-runtime";
import { closeDanglingCalls, INTERRUPTED } from "./pi-session-repair";

setDefaultTimeout(TEST_RUNTIME_TIMEOUT_MS);

const { agent, dir, row, provider } = setupPiRuntime();

it("a session left with a call that has no result resumes with that call closed as interrupted, its outcome unknown", async () => {
  const pi = piRuntime(row, TEST_LAUNCH_WITHIN_MS);
  const first = await pi.start(agent, "Your brief.");
  await first.ended;
  // Its process gone (a crash), the session file as it left it.
  await pi.stop(first.ref);
  const sessions = join(dir, "sessions");
  const file = join(
    sessions,
    readdirSync(sessions).find((f) => f.includes(first.ref)) ?? ""
  );
  const last = readFileSync(file, "utf8").trim().split("\n").at(-1) ?? "{}";
  appendFileSync(
    file,
    `${JSON.stringify({
      id: "dangle01",
      message: {
        api: "openai-completions",
        content: [
          {
            arguments: { command: "ls" },
            id: "call_cut",
            name: "bash",
            type: "toolCall",
          },
        ],
        model: "up",
        provider: "life",
        role: "assistant",
        stopReason: "toolUse",
        timestamp: 1,
        usage: {
          cacheRead: 0,
          cacheWrite: 0,
          cost: { cacheRead: 0, cacheWrite: 0, input: 0, output: 0, total: 0 },
          input: 0,
          output: 0,
          totalTokens: 0,
        },
      },
      parentId: JSON.parse(last).id,
      timestamp: new Date(1).toISOString(),
      type: "message",
    })}\n`
  );
  const before = provider.asked.length;
  expect((await (await pi.send(agent, first.ref, "A wake.")).ended).ok).toBe(
    true
  );
  expect(JSON.stringify(provider.asked[before]?.body.messages)).toContain(
    INTERRUPTED
  );
  // Closed once: the session's last answer has every result now.
  expect(closeDanglingCalls(file)).toBe(0);
});
