import { describe, expect, it } from "bun:test";
import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { untilAnswers } from "@life/server/src/core/proc";
import type { Fixture } from "./check-runner-fixture";
import {
  check,
  fixtureEnv,
  hasPath,
  POLL_EVERY_MS,
  POLL_LIMIT_MS,
  SIGTERM_TIMEOUT_MS,
  setupFixture,
  TIMEOUT_MS,
} from "./check-runner-fixture";

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const waitForPid = (marker: string): Promise<number> =>
  untilAnswers(
    async (): Promise<number | undefined> => {
      const text = await readFile(join(marker, "child.pid"), "utf8").catch(
        (): string => ""
      );
      const pid = Number(text.trim());
      return pid > 0 ? pid : undefined;
    },
    "child pid",
    POLL_LIMIT_MS,
    POLL_EVERY_MS
  );

const runSigtermCleanup = async (
  f: Fixture,
  mode = "sigterm"
): Promise<{
  code: number;
  hasTmpAfter: boolean;
  hasTmpBefore: boolean;
  isAliveBefore: boolean;
  isKilledAfter: boolean;
  runTmp: string;
  runningEntries: number;
}> => {
  const proc = Bun.spawn([process.execPath, "--no-env-file", check], {
    cwd: f.cwd,
    env: fixtureEnv(f, mode),
    stderr: "pipe",
    stdout: "ignore",
  });
  const childPid = await waitForPid(f.marker);
  const runTmp = (await readFile(join(f.marker, "run.tmp"), "utf8")).trim();
  const isAliveBefore = isAlive(childPid);
  const hasTmpBefore = await hasPath(runTmp);
  proc.kill("SIGTERM");
  const code = await proc.exited;
  const isKilledAfter = await untilAnswers(
    async (): Promise<true | undefined> =>
      isAlive(childPid) ? undefined : true,
    "child killed on sigterm",
    POLL_LIMIT_MS,
    POLL_EVERY_MS
  );
  return {
    code,
    hasTmpAfter: await hasPath(runTmp),
    hasTmpBefore,
    isAliveBefore,
    isKilledAfter,
    runTmp,
    runningEntries: (await readdir(join(f.cwd, "derived/check/running")))
      .length,
  };
};

describe("check runner failure visibility and cleanup", () => {
  it(
    "skips slow-tests when a sibling step already failed and still fails the check",
    async () => {
      const f = await setupFixture();
      try {
        const proc = Bun.spawn([process.execPath, "--no-env-file", check], {
          cwd: f.cwd,
          env: fixtureEnv(f, "sibling-fail"),
          stderr: "pipe",
          stdout: "ignore",
          timeout: TIMEOUT_MS,
        });
        const [code, stderr] = await Promise.all([
          proc.exited,
          new Response(proc.stderr).text(),
        ]);
        expect(code).toBe(1);
        expect(stderr).toContain("baselines");
        expect(await hasPath(join(f.marker, "slow-called"))).toBe(false);
      } finally {
        await rm(f.root, { force: true, recursive: true });
      }
    },
    TIMEOUT_MS
  );

  it(
    "terminates detached child steps and removes the per-run temp dir on sigterm",
    async () => {
      const f = await setupFixture();
      try {
        const result = await runSigtermCleanup(f);
        expect({
          hasTmpAfter: result.hasTmpAfter,
          hasTmpBefore: result.hasTmpBefore,
          isAliveBefore: result.isAliveBefore,
          isKilledAfter: result.isKilledAfter,
          usesOsTmp: result.runTmp.startsWith(join(f.tmp, "life-check-")),
        }).toStrictEqual({
          hasTmpAfter: false,
          hasTmpBefore: true,
          isAliveBefore: true,
          isKilledAfter: true,
          usesOsTmp: true,
        });
        expect(result.code).not.toBe(0);
        expect(result.runningEntries).toBeGreaterThan(0);
      } finally {
        await rm(f.root, { force: true, recursive: true });
      }
    },
    SIGTERM_TIMEOUT_MS
  );
});

describe("check runner slow-tests abort cleanup", () => {
  it(
    "terminates slow-tests subprocesses and removes run temp dir on sigterm",
    async () => {
      const f = await setupFixture();
      try {
        const result = await runSigtermCleanup(f, "slow-sigterm");
        expect(result.isAliveBefore).toBe(true);
        expect(result.hasTmpBefore).toBe(true);
        expect(result.runTmp.startsWith(join(f.tmp, "life-check-"))).toBe(true);
        expect(result.code).not.toBe(0);
        expect(result.isKilledAfter).toBe(true);
        expect(result.hasTmpAfter).toBe(false);
      } finally {
        await rm(f.root, { force: true, recursive: true });
      }
    },
    SIGTERM_TIMEOUT_MS
  );
});
