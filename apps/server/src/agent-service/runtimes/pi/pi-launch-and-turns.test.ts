import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { agent, dir, fakePiRow } from "../../test-support/pi-row-fixture";
import { TEST_LAUNCH_WITHIN_MS } from "../../test-support/test-launch";
import { PI_EXTENSION_COMMAND } from "./pi-extension";
import { piRuntime } from "./pi-runtime";

const SPAWN_ERROR = /pi exited as it started \(.*(ENOENT|no such file)/i;

// The 150 ms cap is what this test checks: a pi alive and silent, killed at its launch cap.
test("withinLaunch times out and kills a pi process that never answers get_commands", async () => {
  const row = fakePiRow("process.stdin.resume();");
  await expect(piRuntime(row, 150).start(agent, "Hi.")).rejects.toThrow(
    "pi did not answer within 0.15 s"
  );
});

// Regression case agent-service-pi-exit-says-why (#2737): "pi exited as it started" said nothing of how it ended.
test("a pi that exits as it starts says how it ended", async () => {
  await expect(
    piRuntime(fakePiRow("process.exit(3);"), TEST_LAUNCH_WITHIN_MS).start(
      agent,
      "Hi."
    )
  ).rejects.toThrow("pi exited as it started (code 3, signal null)");
});

test("a pi that cannot even spawn says the spawn error", async () => {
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

test("stop on an idle kept session sends no abort command", async () => {
  const seenFile = join(dir, "seen.log");
  const script = `
    import { appendFileSync } from "node:fs";
    import { createInterface } from "node:readline";
    const rl = createInterface({ input: process.stdin });
    rl.on("line", (raw) => {
      const m = JSON.parse(raw);
      appendFileSync(process.env.LIFE_RUNTIME_FAKE_SEEN, m.type + "\\n");
      if (m.type === "get_commands") {
        console.log(JSON.stringify({ id: m.id, type: "response", success: true, data: { commands: [{ name: ${JSON.stringify(PI_EXTENSION_COMMAND)} }] } }));
      } else if (m.type === "prompt") {
        console.log(JSON.stringify({ id: m.id, type: "response", success: true }));
        console.log(JSON.stringify({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "ok" } }));
        console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "stop" } }));
        console.log(JSON.stringify({ type: "agent_settled" }));
      }
    });
    rl.on("close", () => process.exit(0));
  `;
  const pi = piRuntime(fakePiRow(script, seenFile), TEST_LAUNCH_WITHIN_MS);
  const run = await pi.talk(agent, null, "Hi.", () => undefined);
  expect((await run.ended).ok).toBe(true);
  await pi.stop(run.ref);
  const commands = readFileSync(seenFile, "utf8").trim().split("\n");
  expect(commands).not.toContain("abort");
});

test("stopping a background turn guarantees cancelled and never arms providerPause, while a real background error arms it", async () => {
  const script = `
    import { createInterface } from "node:readline";
    const rl = createInterface({ input: process.stdin });
    rl.on("line", (raw) => {
      const m = JSON.parse(raw);
      if (m.type === "get_commands") {
        console.log(JSON.stringify({ id: m.id, type: "response", success: true, data: { commands: [{ name: ${JSON.stringify(PI_EXTENSION_COMMAND)} }] } }));
      } else if (m.type === "prompt") {
        console.log(JSON.stringify({ id: m.id, type: "response", success: true }));
        if (m.message.includes("[err]")) {
          console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "500 upstream" } }));
          console.log(JSON.stringify({ type: "agent_settled" }));
        } else if (m.message.includes("[ok]")) {
          console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "stop" } }));
          console.log(JSON.stringify({ type: "agent_settled" }));
        } else {
          console.log(JSON.stringify({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "working" } }));
        }
      } else if (m.type === "abort") {
        // Simulate a provider error racing the caller's stop().
        console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "aborted upstream" } }));
        console.log(JSON.stringify({ type: "agent_settled" }));
      }
    });
    rl.on("close", () => process.exit(0));
  `;
  const pi = piRuntime(fakePiRow(script), TEST_LAUNCH_WITHIN_MS);

  const stopped = await pi.start(agent, "[hang]");
  await stopped.begun;
  await pi.stop(stopped.ref);
  expect(await stopped.ended).toMatchObject({ ok: false, why: "cancelled" });
  expect(pi.paused?.(agent.model)).toBeUndefined();

  const failed = await pi.start(agent, "[err]");
  expect(await failed.ended).toMatchObject({ ok: false, why: "500 upstream" });
  expect(pi.paused?.(agent.model)).toBeDefined();

  const ok = await pi.start(agent, "[ok]");
  expect((await ok.ended).ok).toBe(true);
  expect(pi.paused?.(agent.model)).toBeUndefined();
});

test("withinLaunch rejects and kills pi when get_commands omits Life's extension without exiting", async () => {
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

test("talk error leaves providerPause unarmed, and Life never asks pi to compact (pi does it itself)", async () => {
  const seenFile = join(dir, "compact-seen.log");
  const script = `
    import { appendFileSync } from "node:fs";
    import { createInterface } from "node:readline";
    const rl = createInterface({ input: process.stdin });
    rl.on("line", (raw) => {
      const m = JSON.parse(raw);
      appendFileSync(process.env.LIFE_RUNTIME_FAKE_SEEN, m.type + "\\n");
      if (m.type === "get_commands") {
        console.log(JSON.stringify({ id: m.id, type: "response", success: true, data: { commands: [{ name: ${JSON.stringify(PI_EXTENSION_COMMAND)} }] } }));
      } else if (m.type === "prompt") {
        console.log(JSON.stringify({ id: m.id, type: "response", success: true }));
        if (m.message.includes("[err]")) {
          console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "500 upstream" } }));
          console.log(JSON.stringify({ type: "agent_settled" }));
        } else {
          console.log(JSON.stringify({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "working" } }));
        }
      } else if (m.type === "abort") {
        // Race: agent_settled arrives with aborted: false and a large usage right as stop() runs.
        console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "stop", usage: { cacheRead: 0, cacheWrite: 0, input: 100, output: 10, totalTokens: 500 } } }));
        console.log(JSON.stringify({ type: "agent_settled", aborted: false }));
      }
    });
    rl.on("close", () => process.exit(0));
  `;
  const pi = piRuntime(fakePiRow(script, seenFile), TEST_LAUNCH_WITHIN_MS);

  const talkErr = await pi.talk(agent, null, "[err]", () => undefined);
  expect(await talkErr.ended).toMatchObject({ ok: false, why: "500 upstream" });
  expect(pi.paused?.(agent.model)).toBeUndefined();
  await pi.stop(talkErr.ref);

  const run = await pi.start(agent, "[big-cancel]");
  await run.begun;
  await pi.stop(run.ref);
  expect(await run.ended).toMatchObject({ ok: false, why: "cancelled" });
  const commands = readFileSync(seenFile, "utf8").trim().split("\n");
  expect(commands).not.toContain("compact");
});
