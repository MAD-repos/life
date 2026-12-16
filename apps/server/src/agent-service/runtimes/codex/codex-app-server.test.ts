import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { writeJson } from "../../../core/files";
import { untilAnswers } from "../../../core/proc";
import type { CodexResolveResult } from "../../../models/runtime-auth";
import { installCodex } from "../../../models/runtime-auth";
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

const SHA_LENGTH = 64;
const WARM_SERVER_MS = 60_000;
const IDLE_POLL_MS = 10;
const ActiveState = z.object({
  active: z.object({ sha256: z.string(), version: z.string() }),
});

const readActiveState = async (
  root: string
): Promise<z.infer<typeof ActiveState>> =>
  ActiveState.parse(
    JSON.parse(await readFile(join(root, "active.json"), "utf8"))
  );

const stagedFixtureBinary = (
  stagedPath: string,
  sha256: string,
  ino: number
): Extract<CodexResolveResult, { ok: true }>["binary"] => ({
  identity: {
    ctimeMs: 3,
    dev: 2,
    ino,
    mtimeMs: 4,
    path: stagedPath,
    sha256,
    size: 5,
  },
  sourcePath: stagedPath,
  stagedPath,
});

const stagedUpgrade =
  (
    v2Binary: ReturnType<typeof stagedFixtureBinary>,
    v2Digest: string
  ): NonNullable<NonNullable<Parameters<typeof installCodex>[1]>["stage"]> =>
  async (
    _: string,
    folder: string
  ): Promise<typeof v2Binary & { hostSha256: string }> => {
    const dir = join(folder, v2Digest);
    await mkdir(dir, { mode: 0o700 });
    return {
      ...v2Binary,
      stagedPath: join(dir, "codex"),
      hostSha256: v2Digest,
    };
  };

const warmUpgradeFixture = async (): Promise<{
  dailyOptions: NonNullable<Parameters<typeof installCodex>[1]>;
  resolvedVersions: string[];
  resolveBinary: () => Promise<CodexResolveResult>;
  root: string;
  v1Digest: string;
  v2Digest: string;
}> => {
  const root = await mkdtemp(join(tmpdir(), "life-codex-warm-upgrade-"));
  const v1Digest = "1".repeat(SHA_LENGTH);
  const v2Digest = "2".repeat(SHA_LENGTH);
  await mkdir(join(root, "versions", v1Digest), {
    mode: 0o700,
    recursive: true,
  });
  await mkdir(join(root, "versions", v2Digest), {
    mode: 0o700,
    recursive: true,
  });
  writeJson(join(root, "active.json"), {
    active: { sha256: v1Digest, version: "1.0.0" },
  });
  const resolvedVersions: string[] = [];
  const resolveBinary = async (): Promise<CodexResolveResult> => {
    const state = await readActiveState(root);
    resolvedVersions.push(state.active.version);
    const ino = state.active.version === "2.0.0" ? 2 : 1;
    return {
      binary: stagedFixtureBinary(fakeCodex, state.active.sha256, ino),
      ok: true as const,
      rejections: [],
    };
  };
  const v2Binary = stagedFixtureBinary(
    join(root, "versions", v2Digest, "codex"),
    v2Digest,
    2
  );
  const nextVersion: string = "2.0.0";
  const fixtureSource: string = "fixture";
  const dailyOptions: NonNullable<Parameters<typeof installCodex>[1]> = {
    check: (): Promise<void> => Promise.resolve(),
    confirm: (): Promise<typeof v2Binary> => Promise.resolve(v2Binary),
    download: (): Promise<string> => Promise.resolve(fixtureSource),
    idle: (): Promise<void> => Promise.resolve(),
    latest: (): Promise<string> => Promise.resolve(nextVersion),
    root,
    stage: stagedUpgrade(v2Binary, v2Digest),
  };
  return {
    dailyOptions,
    resolveBinary,
    resolvedVersions,
    root,
    v1Digest,
    v2Digest,
  };
};

describe("codex warm server upgrades", () => {
  test("codex-idle-warm-upgrade: active turn blocks daily upgrade without suppressing retry, idle warm server drains and next turn picks up the new version", async () => {
    const {
      dailyOptions,
      resolveBinary,
      resolvedVersions,
      root,
      v1Digest,
      v2Digest,
    } = await warmUpgradeFixture();
    try {
      const rt = codexAppRuntime(false, TEST_LAUNCH_WITHIN_MS, WARM_SERVER_MS, {
        componentRoot: root,
        resolveBinary,
      });

      const active = await rt.start(agent, "[hang] active turn");
      await active.begun;
      await expect(installCodex("daily", dailyOptions)).rejects.toThrow(
        "in use"
      );
      expect(await readActiveState(root)).toStrictEqual({
        active: { sha256: v1Digest, version: "1.0.0" },
      });
      expect(await rt.steer(active.ref, "still running")).toBe(true);
      await rt.cancel(active.ref);
      await active.ended;

      await rt.keep(agent, active.ref);
      await untilAnswers(
        async (): Promise<true | undefined> =>
          (await readdir(root)).some((name) => name.endsWith("-busy.lock"))
            ? undefined
            : true,
        "warm server idle",
        TEST_LAUNCH_WITHIN_MS,
        IDLE_POLL_MS
      );
      await expect(installCodex("daily", dailyOptions)).resolves.toBe("2.0.0");
      expect((await readActiveState(root)).active).toStrictEqual({
        sha256: v2Digest,
        version: "2.0.0",
      });

      const next = await rt.talk(
        agent,
        active.ref,
        "after upgrade",
        () => undefined
      );
      expect((await next.ended).ok).toBe(true);
      expect(resolvedVersions).toStrictEqual(["1.0.0", "2.0.0"]);
      await rt.stop(active.ref);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});
