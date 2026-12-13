import { expect, test as it, setDefaultTimeout } from "bun:test";
import {
  TEST_LAUNCH_WITHIN_MS,
  TEST_RUNTIME_TIMEOUT_MS,
} from "../../test-support/test-launch";
import { setupPiRuntime } from "../../test-support/test-pi-runtime";

import { piRuntime } from "./pi-runtime";

setDefaultTimeout(TEST_RUNTIME_TIMEOUT_MS);

const { agent, row, provider } = setupPiRuntime();

it("a first turn makes the session, ends with its usage, and the next turn resumes it", async () => {
  const pi = piRuntime(row, TEST_LAUNCH_WITHIN_MS);
  const first = await pi.start(agent, "Your brief.");
  await first.begun;
  expect(await first.ended).toEqual({
    ok: true,
    usage: {
      billedUsd: 0.001,
      contextFirst: 12,
      contextLast: 12,
      searchUsd: 0,
      tokensCached: 4,
      tokensIn: 6,
      tokensOut: 2,
    },
  });
  expect(await pi.state(first.ref)).toBe("idle");
  const before = provider.asked.length;
  const next = await pi.send(agent, first.ref, "A wake.");
  expect((await next.ended).ok).toBe(true);
  // The resumed session sends the first exchange back: the brief, its answer, then the wake.
  expect(provider.asked.at(before)?.body.messages.length).toBeGreaterThan(
    provider.asked[before - 1]?.body.messages.length ?? 0
  );
  expect(await pi.state("no-such-session")).toBe("gone");
});
