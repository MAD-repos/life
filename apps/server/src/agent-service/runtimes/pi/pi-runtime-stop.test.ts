import { expect, setDefaultTimeout, test } from "bun:test";
import { untilAnswers } from "../../../core/proc";
import {
  TEST_LAUNCH_WITHIN_MS,
  TEST_RUNTIME_TIMEOUT_MS,
} from "../../test-support/test-launch";
import { setupPiRuntime } from "../../test-support/test-pi-runtime";
import { piRuntime } from "./pi-runtime";

setDefaultTimeout(TEST_RUNTIME_TIMEOUT_MS);

const { agent, row, provider, isHung } = setupPiRuntime();

test("a stop ends a running turn as cancelled", async () => {
  const pi = piRuntime(row, TEST_LAUNCH_WITHIN_MS);
  const from = provider.asked.length;
  const run = await pi.start(agent, "[hang]");
  await untilAnswers(
    async () => isHung(from) || undefined,
    "the hung turn",
    20_000,
    20
  );
  await pi.stop(run.ref);
  expect(await run.ended).toMatchObject({ ok: false, why: "cancelled" });
  await expect(run.begun).rejects.toThrow();
});
