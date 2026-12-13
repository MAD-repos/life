import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { untilAnswers } from "../../../core/proc";
import {
  agent,
  fakeCodex,
  logFile,
} from "../../test-support/codex-app-fixture";
import { runtimeFakeCommand } from "../../test-support/runtime-fakes";
import { TEST_LAUNCH_WITHIN_MS } from "../../test-support/test-launch";
import { codexAppRuntime } from "./codex-app-runtime";
import { codexServerOf } from "./codex-server";

/** Waits for the fake server tagged `tag` to log its input's end: Life has closed it, so its requests reject. */
const untilClosed = (tag: string) =>
  untilAnswers(
    async () =>
      readFileSync(logFile, "utf8").includes(
        JSON.stringify({ agent: tag, msg: { method: "<end>" } })
      ) || undefined,
    `${tag}'s close`,
    TEST_LAUNCH_WITHIN_MS,
    10
  );

test("a server let go once idle is never handed out again, and a request to it rejects at once", async () => {
  const serverOf = codexServerOf(
    () =>
      Promise.resolve({
        command: [fakeCodex, "app-server"],
        env: { LIFE_AGENT_SERVICE_AGENT: "idle-let-go" },
      }),
    () => ({ result: {} }),
    10,
    TEST_LAUNCH_WITHIN_MS
  );
  const one = await serverOf();
  await untilClosed("idle-let-go");
  await expect(one.request("thread/start", {})).rejects.toThrow("exited");
  expect(await serverOf()).not.toBe(one);
});

test("a server that dies as it starts says its exit code", async () => {
  const dies = runtimeFakeCommand("process.exit(3);");
  const serverOf = codexServerOf(
    () => Promise.resolve({ command: [...dies, "app-server"], env: {} }),
    () => ({ result: {} }),
    10,
    TEST_LAUNCH_WITHIN_MS
  );
  await expect(serverOf()).rejects.toThrow("code 3, signal null");
});

// Regression case codex-idle-closes-starting-server (5 Dec 2026): the idle timer armed at launch closed the server under a
// slow `thread/start` ("codex app-server exited" on a loaded Mac).
test("a request in flight keeps the server warm: a thread slower to start than its idle wait still starts (#2203)", async () => {
  const serverOf = codexServerOf(
    () =>
      Promise.resolve({
        command: [fakeCodex, "app-server"],
        env: { LIFE_AGENT_SERVICE_AGENT: "warm-in-flight" },
      }),
    () => ({ result: {} }),
    10,
    TEST_LAUNCH_WITHIN_MS
  );
  const s = await serverOf();
  expect(await s.request("thread/start", { slow: true })).toMatchObject({
    thread: { id: "thr_1" },
  });
  expect(await serverOf()).toBe(s);
  await untilClosed("warm-in-flight");
  await expect(s.request("thread/start", {})).rejects.toThrow("exited");
});

const TURN_ID = /^turn_/;
test("codex-steer-independent-fixture: a steer goes into the running turn by `turn/steer`, even right after launch, before `turn/start` names it; never a new turn", async () => {
  const rt = codexAppRuntime(false, TEST_LAUNCH_WITHIN_MS, 5000, {
    readProgram: () => fakeCodex,
  });
  // Thread ids repeat across this file's servers: only what this test sent.
  const from = readFileSync(logFile, "utf8").length;
  const steersOf = (thread: string) =>
    readFileSync(logFile, "utf8")
      .slice(from)
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l).msg)
      .filter((m) => m.params?.threadId === thread)
      .filter((m) => m.method === "turn/steer" || m.method === "turn/start");
  // `start`, then `talk`: each steered while `turn/start` is still on its way.
  const s = await rt.start(agent, "[slow-start] first");
  expect(await rt.steer(s.ref, "news one")).toBe(true);
  await rt.cancel(s.ref);
  await s.ended;
  const t = await rt.talk(agent, s.ref, "[slow-start] second", () => undefined);
  expect(await rt.steer(s.ref, "news two")).toBe(true);
  await rt.cancel(s.ref);
  await t.ended;
  expect(
    steersOf(s.ref).map((m) => [
      m.method,
      m.params.expectedTurnId ?? null,
      m.params.input[0].text,
    ])
  ).toEqual([
    ["turn/start", null, expect.stringContaining("first")],
    ["turn/steer", expect.stringMatching(TURN_ID), "news one"],
    ["turn/start", null, expect.stringContaining("second")],
    ["turn/steer", expect.stringMatching(TURN_ID), "news two"],
  ]);
  await rt.stop(s.ref);
});
