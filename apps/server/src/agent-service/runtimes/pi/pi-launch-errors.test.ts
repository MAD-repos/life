import { expect, test as it } from "bun:test";
import { join } from "node:path";
import { agent, dir, fakePiRow } from "../../test-support/pi-row-fixture";
import { TEST_LAUNCH_WITHIN_MS } from "../../test-support/test-launch";
import { piRuntime } from "./pi-runtime";

const SPAWN_ERROR = /pi exited as it started \(.*(ENOENT|no such file)/i;

// The 150 ms cap is what this test checks: a pi alive and silent, killed at its launch cap.
it("withinLaunch times out and kills a pi process that never answers get_commands", async () => {
  const row = fakePiRow("process.stdin.resume();");
  await expect(piRuntime(row, 150).start(agent, "Hi.")).rejects.toThrow(
    "pi did not answer within 0.15 s"
  );
});

// Regression case agent-service-pi-exit-says-why (#2737): "pi exited as it started" said nothing of how it ended.
it("a pi that exits as it starts says how it ended", async () => {
  await expect(
    piRuntime(fakePiRow("process.exit(3);"), TEST_LAUNCH_WITHIN_MS).start(
      agent,
      "Hi."
    )
  ).rejects.toThrow("pi exited as it started (code 3, signal null)");
});

it("a pi that cannot even spawn says the spawn error", async () => {
  const row = {
    ...fakePiRow(""),
    spawn: () =>
      Promise.resolve({
        command: [join(dir, "no-such-pi")],
        env: {},
        inForceFile: join(dir, "in-force.txt"),
      }),
  };
  await expect(
    piRuntime(row, TEST_LAUNCH_WITHIN_MS).start(agent, "Hi.")
  ).rejects.toThrow(SPAWN_ERROR);
});

it("withinLaunch rejects and kills pi when get_commands omits Life's extension without exiting", async () => {
  const script = `
    import { createInterface } from "node:readline";
    const rl = createInterface({ input: process.stdin });
    rl.on("line", (raw) => {
      const m = JSON.parse(raw);
      if (m.type === "get_commands") {
        console.log(JSON.stringify({ id: m.id, type: "response", success: true, data: { commands: [] } }));
      }
    });
  `;
  await expect(
    piRuntime(fakePiRow(script), TEST_LAUNCH_WITHIN_MS).start(agent, "Hi.")
  ).rejects.toThrow(
    "Life's pi extension did not load: no agent runs unguarded"
  );
});
