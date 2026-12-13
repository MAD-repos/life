import { describe, expect, it, setDefaultTimeout, test } from "bun:test";
import {
  TEST_LAUNCH_WITHIN_MS,
  TEST_RUNTIME_TIMEOUT_MS,
} from "../../test-support/test-launch";
import { setupPiRuntime } from "../../test-support/test-pi-runtime";

import type { PiRow } from "./pi-connection";
import { piRuntime } from "./pi-runtime";

setDefaultTimeout(TEST_RUNTIME_TIMEOUT_MS);

const { agent, row } = setupPiRuntime();

test("no turn runs on a pi whose Life extension did not load", async () => {
  const unguarded: PiRow = {
    ...row,
    async spawn(...args) {
      const s = await row.spawn(...args);
      const at = s.command.indexOf("-e");
      return {
        ...s,
        command: s.command.filter((_, i) => i !== at && i !== at + 1),
      };
    },
  };
  await expect(
    piRuntime(unguarded, TEST_LAUNCH_WITHIN_MS).start(agent, "Your brief.")
  ).rejects.toThrow();
});

describe("pi launch constraints", () => {
  it("a prompt pi takes as a command ends its turn at once", async () => {
    const run = await piRuntime(row, TEST_LAUNCH_WITHIN_MS).start(
      agent,
      "/life-agent-service"
    );
    expect(await run.ended).toEqual({
      ok: false,
      why: "pi handled the prompt as a command",
    });
  });

  it("pi runs its one model by the agent service's word, and refuses another", async () => {
    const pi = piRuntime(row, TEST_LAUNCH_WITHIN_MS);
    expect(
      (await (await pi.start({ ...agent, model: "flash" }, "Hi.")).ended).ok
    ).toBe(true);
    await expect(pi.start({ ...agent, model: "opus" }, "Hi.")).rejects.toThrow(
      "one model"
    );
  });
});
