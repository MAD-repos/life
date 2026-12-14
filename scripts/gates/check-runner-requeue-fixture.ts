import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Fixture } from "./check-runner-fixture";
import {
  check,
  fixtureEnv,
  setupFixture,
  TIMEOUT_MS,
  tree,
} from "./check-runner-fixture";

// Run the actual check launcher and stale-proof check. At readmission the
// worker takes the released light slot instead of starting a nested build.
const workerFor = async (f: Fixture): Promise<string> => {
  const proof = join(f.gitCommon, "life-check-passed");
  const worker = join(f.root, "worker.ts");
  await writeFile(proof, `${tree} full=1 platform=darwin swift=1\n`);
  await writeFile(
    worker,
    `import { mkdirSync, readFileSync, unlinkSync, rmdirSync } from "node:fs";
import { mock } from "bun:test";
// Keep Git in memory. Each real synchronous spawn forces a full GC on older Bun.
const gitPath = ${JSON.stringify(join(import.meta.dir, "../../apps/server/src/core/git.ts"))};
const gitOut = (_, args) => {
  if (args.includes("--git-common-dir")) return process.env.GIT_COMMON_DIR;
  if (["merge-base", "rev-parse"].includes(args[0])) return "${tree}";
  if (args[0] === "diff" && !args.some(a => a.startsWith("--diff-filter="))) return "apps/server/src/fixture.ts";
  return "";
};
mock.module(gitPath, () => ({ gitOut, git: (...args) => ({ exitCode: 0, stdout: Buffer.from(gitOut(...args)) }) }));
const { HEAVY_HELD, HEAVY_LANE, LIFE_CHECK_LANDING } = process.env;
const light = ${JSON.stringify(join(f.state, "check.lock.light"))};
if (!HEAVY_HELD || HEAVY_LANE === "light") {
  if (HEAVY_HELD) {
    readFileSync(light + "/pid");
    unlinkSync(${JSON.stringify(proof)});
  }
  await import(${JSON.stringify(check)});
} else {
  mkdirSync(light);
  rmdirSync(light);
  await Bun.write("admission", JSON.stringify([HEAVY_HELD, HEAVY_LANE, LIFE_CHECK_LANDING]));
}`
  );
  return worker;
};

const runCheck = async (f: Fixture, lane: string): Promise<string> => {
  const worker = await workerFor(f);
  const job = Bun.spawn([...f.runner, worker, "--unless-passed"], {
    cwd: f.cwd,
    env: fixtureEnv(f, "portable-pass", [
      ["HEAVY_HELD", ""],
      ["HEAVY_LANE", lane],
    ]),
    stderr: "pipe",
    stdout: "ignore",
    timeout: TIMEOUT_MS,
  });
  const [code, stderr] = await Promise.all([
    job.exited,
    new Response(job.stderr).text(),
  ]);
  if (code !== 0) {
    throw new Error(`check exited ${code}: ${stderr}`);
  }
  return readFile(join(f.cwd, "admission"), "utf8");
};

export const readAdmissions = async (
  runner: string[],
  lane: "" | "land"
): Promise<unknown[]> => {
  const f = await setupFixture(runner);
  try {
    const admission = JSON.parse(await runCheck(f, lane));
    const history = await readFile(join(f.state, "history.jsonl"), "utf8");
    return [
      admission,
      history
        .trim()
        .split("\n")
        .map((line: string): unknown => JSON.parse(line).lane),
    ];
  } finally {
    await rm(f.root, { recursive: true, force: true });
  }
};
