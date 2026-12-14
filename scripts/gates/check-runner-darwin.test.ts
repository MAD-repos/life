import { describe, expect, it } from "bun:test";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Fixture } from "./check-runner-fixture";
import {
  check,
  fixtureEnv,
  hasPath,
  runPortableCheck,
  setupFixture,
  TIMEOUT_MS,
  tree,
} from "./check-runner-fixture";

describe("check runner Mac heavy scheduler policy", () => {
  it(
    "preserves Mac heavy scheduler queueing on Darwin when HEAVY_HELD is unset",
    async () => {
      const f = await setupFixture([process.execPath, "--no-env-file"]);
      try {
        const { code, stderr, stepLines } = await runPortableCheck(f);
        const isDarwin = process.platform === "darwin";
        expect(code, stderr).toBe(0);
        expect(await hasPath(join(f.state, "queue"))).toBe(isDarwin);
        expect(await readdir(f.tmp)).toStrictEqual([]);
        const liveStep = stepLines.find(([cmd]) =>
          (cmd ?? "").includes("scripts/gates/baselines.ts")
        );
        expect(liveStep?.[2]).toBe(isDarwin ? "1" : "");
      } finally {
        await rm(f.root, { force: true, recursive: true });
      }
    },
    TIMEOUT_MS
  );
});

const invalidateOnAdmission = async (f: Fixture): Promise<void> => {
  await writeFile(
    join(f.gitCommon, "life-check-passed"),
    `${tree} full=1 platform=darwin swift=1\n`
  );
  // Invalidate the proof as soon as the queued check actually owns the light lane.
  const git = join(f.bin, "git");
  await writeFile(
    git,
    (await readFile(git, "utf8")).replace(
      "status) ;;",
      'status) if [ "$HEAVY_LANE" = light ]; then rm -f "$GIT_COMMON_DIR/life-check-passed"; fi ;;'
    )
  );
  await writeFile(join(f.bin, "python3"), "#!/bin/sh\nexit 0\n", {
    mode: 0o700,
  });
};

const runInvalidatedCheck = async (isLanding: boolean): Promise<string[]> => {
  const f = await setupFixture([process.execPath, "--no-env-file"]);
  try {
    await invalidateOnAdmission(f);
    const proc = Bun.spawn([...f.runner, check, "--unless-passed"], {
      cwd: f.cwd,
      env: fixtureEnv(f, "portable-pass", [
        ["HEAVY_HELD", ""],
        ["HEAVY_LANE", isLanding ? "land" : ""],
      ]),
      stderr: "pipe",
      stdout: "ignore",
      timeout: TIMEOUT_MS,
    });
    const [code, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stderr).text(),
    ]);
    if (code !== 0) {
      throw new Error(stderr);
    }
    return (await readFile(join(f.state, "history.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line: string): string => JSON.parse(line).lane);
  } finally {
    await rm(f.root, { force: true, recursive: true });
  }
};

describe("invalidated-light-check", (): void => {
  if (process.platform !== "darwin") {
    return;
  }
  it(
    "requeues both branch and landing checks when the pass expires in light",
    async (): Promise<void> => {
      const lanes = await Promise.all([
        runInvalidatedCheck(false),
        runInvalidatedCheck(true),
      ]);
      expect(lanes).toStrictEqual([
        ["default", "light"],
        ["land", "light"],
      ]);
    },
    TIMEOUT_MS
  );
});
