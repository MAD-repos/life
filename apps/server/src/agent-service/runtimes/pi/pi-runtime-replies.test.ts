import { expect, setDefaultTimeout, test } from "bun:test";
import { untilAnswers } from "../../../core/proc";
import {
  TEST_LAUNCH_WITHIN_MS,
  TEST_RUNTIME_TIMEOUT_MS,
} from "../../test-support/test-launch";
import { setupPiRuntime } from "../../test-support/test-pi-runtime";
import type { Update } from "../contract";
import { piRuntime } from "./pi-runtime";

setDefaultTimeout(TEST_RUNTIME_TIMEOUT_MS);

const { agent, row, provider, isHung } = setupPiRuntime();

test("talk keeps the warm session across prompts, line separators and cancellation", async (): Promise<void> => {
  const pi = piRuntime(row, TEST_LAUNCH_WITHIN_MS);
  const heard: Update[] = [];
  const one = await pi.talk(agent, null, "Hi.", (u) => heard.push(u));
  expect((await one.ended).ok).toBe(true);
  expect(heard).toContainEqual({ kind: "words", text: "hello" });
  expect(await pi.state(one.ref)).toBe("idle");
  const two = await pi.talk(agent, null, "[sep]", (u) => heard.push(u));
  expect(two.ref).toBe(one.ref);
  expect(await two.ended).toMatchObject({ ok: true, usage: { tokensOut: 2 } });
  expect(heard).toContainEqual({ kind: "words", text: "one\u2028two" });
  expect(await pi.state(one.ref)).toBe("idle");

  const from = provider.asked.length;
  const hung = await pi.talk(agent, one.ref, "[hang]", () => undefined);
  await untilAnswers(
    async () => isHung(from) || undefined,
    "the hung turn",
    20_000,
    20
  );
  await pi.cancel(one.ref);
  expect(await hung.ended).toMatchObject({ ok: false, why: "cancelled" });
  // Kept, idle: an agent service turn may use the warm process.
  expect(await pi.state(one.ref)).toBe("idle");
  await pi.stop(one.ref);
  expect(await pi.state(one.ref)).toBe("idle");
});
