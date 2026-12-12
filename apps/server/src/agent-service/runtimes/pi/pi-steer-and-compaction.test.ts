import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { untilAnswers } from "../../../core/proc";
import { agent, dir, fakePiRow } from "../../test-support/pi-row-fixture";
import {
  TEST_LAUNCH_WITHIN_MS,
  TEST_RUNTIME_TIMEOUT_MS,
} from "../../test-support/test-launch";
import { invalidCallsOf } from "../invalid-calls";
import { runHeard, spentSinceOf } from "./pi-connection";
import { PI_EXTENSION_COMMAND } from "./pi-extension";
import { piRuntime } from "./pi-runtime";

test("a steer goes into the running turn as pi's `steer`, on `start` and on `talk`; never a follow-up or a new prompt", async () => {
  const seenFile = join(dir, "steer-seen.log");
  const script = `
    import { appendFileSync } from "node:fs";
    import { createInterface } from "node:readline";
    const rl = createInterface({ input: process.stdin });
    const say = (m) => console.log(JSON.stringify(m));
    rl.on("line", (raw) => {
      const m = JSON.parse(raw);
      appendFileSync(process.env.LIFE_RUNTIME_FAKE_SEEN, m.type + "\\n");
      if (m.type === "get_commands") {
        say({ id: m.id, type: "response", success: true, data: { commands: [{ name: ${JSON.stringify(PI_EXTENSION_COMMAND)} }] } });
      } else if (m.type === "prompt") {
        // The turn runs until the steer comes.
        say({ id: m.id, type: "response", success: true });
      } else if (m.type === "steer") {
        say({ id: m.id, type: "response", success: true });
        say({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: m.message } });
        say({ type: "message_end", message: { role: "assistant", stopReason: "stop" } });
        say({ type: "agent_settled" });
      }
    });
    rl.on("close", () => process.exit(0));
  `;
  const pi = piRuntime(fakePiRow(script, seenFile), TEST_LAUNCH_WITHIN_MS);
  const started = await pi.start(agent, "Hi.");
  expect(await pi.steer(started.ref, "News one.")).toBe(true);
  expect((await started.ended).ok).toBe(true);
  const talked = await pi.talk(agent, started.ref, "Again.", () => undefined);
  expect(await pi.steer(talked.ref, "News two.")).toBe(true);
  expect((await talked.ended).ok).toBe(true);
  await pi.stop(talked.ref);
  expect(
    readFileSync(seenFile, "utf8")
      .trim()
      .split("\n")
      .filter((c) => c !== "get_commands")
  ).toEqual(["prompt", "steer", "prompt", "steer"]);
});

// steered-step-by-id: pi's step is the count of its assistant messages begun in the run; a user's or a tool's is none.
test("pi: each assistant message_start is the run's next step", () => {
  const c = {
    invalidCalls: invalidCallsOf(),
    onBegun: () => undefined,
    usage: {
      billedUsd: 0,
      contextFirst: null,
      contextLast: null,
      searchUsd: 0,
      tokensCached: 0,
      tokensIn: 0,
      tokensOut: 0,
    },
  } as Parameters<typeof runHeard>[0];
  const start = (role: string) =>
    runHeard(c, { message: { role }, type: "message_start" });
  start("user");
  expect(c.step).toBeUndefined();
  start("assistant");
  start("toolResult");
  expect(c.step).toBe("1");
  start("assistant");
  expect(c.step).toBe("2");
});

test("Life's compaction of an idle session is pi's own `compact` command: done on its success, failed on its error", async () => {
  const seenFile = join(dir, "compact-asked.log");
  const script = `
    import { appendFileSync, readFileSync } from "node:fs";
    import { createInterface } from "node:readline";
    const rl = createInterface({ input: process.stdin });
    rl.on("line", (raw) => {
      const m = JSON.parse(raw);
      appendFileSync(process.env.LIFE_RUNTIME_FAKE_SEEN, m.type + "\\n");
      if (m.type === "get_commands") {
        console.log(JSON.stringify({ id: m.id, type: "response", success: true, data: { commands: [{ name: ${JSON.stringify(PI_EXTENSION_COMMAND)} }] } }));
      } else if (m.type === "prompt") {
        console.log(JSON.stringify({ id: m.id, type: "response", success: true }));
        console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "stop" } }));
        console.log(JSON.stringify({ type: "agent_settled" }));
      } else if (m.type === "compact") {
        // Each compaction is its own process: the count is the log's.
        const compactions = readFileSync(process.env.LIFE_RUNTIME_FAKE_SEEN, "utf8").split("compact").length - 1;
        console.log(JSON.stringify(compactions === 1
          ? { id: m.id, type: "response", command: "compact", success: true, data: { summary: "Test summary", usage: { input: 900, output: 40, cacheRead: 100, cacheWrite: 0, totalTokens: 1040, cost: { total: 0.01, totalFromProvider: true } } } }
          : { id: m.id, type: "response", command: "compact", success: false, error: "Nothing to compact" }));
      }
    });
    rl.on("close", () => process.exit(0));
  `;
  const pi = piRuntime(
    { ...fakePiRow(script, seenFile), canCompact: true },
    TEST_LAUNCH_WITHIN_MS
  );
  const run = await pi.start(agent, "Hi.");
  await run.ended;
  // What its summary call spent comes back (compaction-tokens-uncounted).
  expect(await pi.compact?.(agent, run.ref)).toMatchObject({
    billedUsd: 0.01,
    contextLast: null,
    tokensCached: 100,
    tokensIn: 900,
    tokensOut: 40,
  });
  await expect(pi.compact?.(agent, run.ref)).rejects.toThrow(
    "Nothing to compact"
  );
  expect(readFileSync(seenFile, "utf8")).toContain("compact");
  await pi.stop(run.ref);
});

test("a pi compaction stopped while it runs fails at once: nothing waits on the process it ended", async () => {
  const seenFile = join(dir, "compact-stopped.log");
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
        console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "stop" } }));
        console.log(JSON.stringify({ type: "agent_settled" }));
      }
    });
    rl.on("close", () => process.exit(0));
  `;
  const pi = piRuntime(
    { ...fakePiRow(script, seenFile), canCompact: true },
    TEST_LAUNCH_WITHIN_MS
  );
  const run = await pi.start(agent, "Hi.");
  await run.ended;
  const compacting = pi.compact?.(agent, run.ref);
  compacting?.catch(() => undefined);
  await untilAnswers(
    async () =>
      (existsSync(seenFile) &&
        readFileSync(seenFile, "utf8").includes("compact")) ||
      undefined,
    "the compact line",
    TEST_RUNTIME_TIMEOUT_MS,
    20
  );
  await pi.stop(run.ref);
  await expect(compacting).rejects.toThrow("pi exited");
});

test("pi-exit-drops-usage: pi exiting mid-turn ends it failed with the usage heard so far", async () => {
  const script = `
    import { createInterface } from "node:readline";
    const rl = createInterface({ input: process.stdin });
    rl.on("line", (raw) => {
      const m = JSON.parse(raw);
      if (m.type === "get_commands") {
        console.log(JSON.stringify({ id: m.id, type: "response", success: true, data: { commands: [{ name: ${JSON.stringify(PI_EXTENSION_COMMAND)} }] } }));
      } else if (m.type === "prompt") {
        console.log(JSON.stringify({ id: m.id, type: "response", success: true }));
        console.log(JSON.stringify({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "Working" } }));
        process.stdout.write(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "toolUse", usage: { input: 500, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 520 } } }) + "\\n", () => process.exit(1));
      }
    });
  `;
  const run = await piRuntime(fakePiRow(script), TEST_LAUNCH_WITHIN_MS).start(
    agent,
    "Hi."
  );
  const end = await run.ended;
  expect(end.ok).toBe(false);
  expect(end.why).toBe("pi exited");
  expect(end.usage).toMatchObject({ tokensIn: 500, tokensOut: 20 });
});

test("pi-terminal-spend-uncounted: a session file's spend after an instant is its assistant calls' alone", () => {
  const line = (timestamp: string, role: string, input: number) =>
    JSON.stringify({
      message: {
        role,
        usage: {
          cacheRead: 10,
          cacheWrite: 0,
          cost: { total: 0.5, totalFromProvider: true },
          input,
          output: 5,
          totalTokens: input + 15,
        },
      },
      timestamp,
      type: "message",
    });
  const lines = [
    line("2026-12-01T09:00:00.000Z", "assistant", 100),
    line("2026-12-01T11:00:00.000Z", "user", 999),
    line("2026-12-01T11:01:00.000Z", "assistant", 200),
    line("2026-12-01T11:02:00.000Z", "assistant", 300),
    "not json",
  ];
  expect(spentSinceOf(lines, "2026-12-01T10:00:00.000Z")).toMatchObject({
    billedUsd: 1,
    tokensCached: 20,
    tokensIn: 500,
    tokensOut: 10,
  });
  expect(spentSinceOf(lines, "2026-12-02T00:00:00.000Z")).toBeUndefined();
  // An instant is compared as one, whatever its offset: 11:01:30 in Paris is 10:01:30Z, before both calls.
  expect(spentSinceOf(lines, "2026-12-01T11:01:30+01:00")).toMatchObject({
    tokensIn: 500,
  });
  // No row before it: the whole file.
  expect(spentSinceOf(lines, "")).toMatchObject({ tokensIn: 600 });
});

test("pi-compact-no-usage: a compaction pi says nothing of the spend of comes back with none, never zeros", async () => {
  const script = `
    import { createInterface } from "node:readline";
    const rl = createInterface({ input: process.stdin });
    rl.on("line", (raw) => {
      const m = JSON.parse(raw);
      if (m.type === "get_commands") {
        console.log(JSON.stringify({ id: m.id, type: "response", success: true, data: { commands: [{ name: ${JSON.stringify(PI_EXTENSION_COMMAND)} }] } }));
      } else if (m.type === "prompt") {
        console.log(JSON.stringify({ id: m.id, type: "response", success: true }));
        console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "stop" } }));
        console.log(JSON.stringify({ type: "agent_settled" }));
      } else if (m.type === "compact") {
        console.log(JSON.stringify({ id: m.id, type: "response", command: "compact", success: true, data: { summary: "s" } }));
      }
    });
    rl.on("close", () => process.exit(0));
  `;
  const pi = piRuntime(
    { ...fakePiRow(script), canCompact: true },
    TEST_LAUNCH_WITHIN_MS
  );
  const run = await pi.start(agent, "Hi.");
  await run.ended;
  expect(await pi.compact?.(agent, run.ref)).toBeUndefined();
  await pi.stop(run.ref);
});
