// tools/try-dev.sh against a file-only origin with fake Mac and phone builds: nothing is built, signed or installed.
// Each case builds its own origin and release state.
import { describe, expect, it, setDefaultTimeout } from "bun:test";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execSyncResult } from "../shared/script-cli";

const SCRIPT = join(import.meta.dir, "../../tools/try-dev.sh");
const CASE_TIMEOUT_MS = 120_000;
const SHA_LENGTH = 40;
const ZERO_SHA = "0".repeat(SHA_LENGTH);
const ENV: Record<string, string | undefined> = {
  ...Bun.env,
  ...Object.fromEntries([
    ["GIT_AUTHOR_EMAIL", "test@example.test"],
    ["GIT_AUTHOR_NAME", "Test"],
    ["GIT_COMMITTER_EMAIL", "test@example.test"],
    ["GIT_COMMITTER_NAME", "Test"],
    ["GIT_CONFIG_GLOBAL", "/dev/null"],
    ["GIT_CONFIG_NOSYSTEM", "1"],
  ]),
};

setDefaultTimeout(CASE_TIMEOUT_MS);

interface Rehearsal {
  calls: string;
  repo: string;
  stable: string;
  state: string;
  [Symbol.asyncDispose]: () => Promise<void>;
}

const gitIn = (repo: string, ...args: string[]): string => {
  const res = execSyncResult(["git", "-C", repo, ...args], { env: ENV });
  if (res.code !== 0) {
    throw new Error(res.stderr);
  }
  return res.stdout.trim();
};

const isPresent = async (path: string): Promise<boolean> =>
  await access(path).then(
    (): boolean => true,
    (): boolean => false
  );

const landOn = async (
  r: Rehearsal,
  file: string,
  text: string
): Promise<string> => {
  await mkdir(join(r.repo, file, ".."), { recursive: true });
  await writeFile(join(r.repo, file), text);
  gitIn(r.repo, "add", file);
  gitIn(r.repo, "commit", "-qm", file);
  gitIn(r.repo, "push", "-q", "origin", "HEAD:main");
  return gitIn(r.repo, "rev-parse", "HEAD");
};

const rehearsalOf = async (): Promise<Rehearsal> => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "life-try-dev-")));
  const origin = join(dir, "origin.git");
  const repo = join(dir, "repo");
  const state = join(dir, "state");
  execSyncResult(["git", "init", "-q", "--bare", "-b", "main", origin], {
    env: ENV,
  });
  execSyncResult(["git", "clone", "-q", origin, repo], { env: ENV });
  await writeFile(join(repo, "README.md"), "stable\n");
  gitIn(repo, "add", "README.md");
  gitIn(repo, "commit", "-qm", "stable");
  gitIn(repo, "push", "-q", "origin", "HEAD:main", "HEAD:production");
  const stable = gitIn(repo, "rev-parse", "HEAD");
  await mkdir(state, { recursive: true });
  await writeFile(join(state, "mac.released"), stable);
  await writeFile(join(state, "phone.released"), stable);
  return {
    calls: join(dir, "calls.log"),
    repo,
    stable,
    state,
    [Symbol.asyncDispose]: async (): Promise<void> => {
      await rm(dir, { force: true, recursive: true });
    },
  };
};

/** Runs the script with fake builds that log their calls; `failing` names the steps that fail. */
const tryDev = (
  r: Rehearsal,
  args: string[],
  failing = ""
): { code: number; stdout: string } =>
  execSyncResult(["zsh", SCRIPT, ...args], {
    env: {
      ...ENV,
      ...Object.fromEntries([
        ["LIFE_RELEASE_REPO", r.repo],
        ["LIFE_RELEASE_STATE", r.state],
        [
          "LIFE_TRY_MAC",
          `print "mac $2" >>${r.calls}; [[ "${failing}" == *mac* ]] && exit 1; print SWAP_OK`,
        ],
        [
          "LIFE_TRY_PHONE",
          `print "phone $2 $3" >>${r.calls}; [[ "${failing}" == *"phone$3"* ]] && exit 1; exit 0`,
        ],
      ]),
    },
  });

const callsOf = async (r: Rehearsal): Promise<string[]> =>
  (await isPresent(r.calls))
    ? (await readFile(r.calls, "utf8")).trim().split("\n")
    : [];

const textOf = async (path: string): Promise<string> =>
  (await isPresent(path)) ? (await readFile(path, "utf8")).trim() : "";

describe("try-dev: both devices", () => {
  it("builds the phone first, swaps the Mac, installs the phone and pins both", async () => {
    await using r = await rehearsalOf();
    const dev = await landOn(r, "apps/server/src/feature.ts", "export {};\n");
    expect(tryDev(r, ["both", dev]).code).toBe(0);
    expect(await callsOf(r)).toStrictEqual([
      `phone ${dev} --no-install`,
      `mac ${dev}`,
      `phone ${dev}`,
    ]);
    expect(await textOf(join(r.state, "pin", "mac"))).toBe(dev);
    expect(await textOf(join(r.state, "phone.installed"))).toBe(dev);
    // The Mac built from a clean separate checkout at the revision.
    expect(await isPresent(join(r.state, "try", dev))).toBe(true);
  });
});

describe("try-dev: failed builds", () => {
  it("changes neither device when one build fails", async () => {
    await using r = await rehearsalOf();
    const next = await landOn(r, "apps/server/src/next.ts", "export {};\n");
    expect(tryDev(r, ["both", next], "phone--no-install").code).not.toBe(0);
    expect(await callsOf(r)).toStrictEqual([`phone ${next} --no-install`]);
    expect(tryDev(r, ["both", next], "mac").code).not.toBe(0);
    expect((await callsOf(r)).at(-1)).toBe(`mac ${next}`);
    expect(await textOf(join(r.state, "pin", "phone"))).toBe("");
    expect(await textOf(join(r.state, "pin", "mac"))).toBe("");
  });
});

describe("try-dev: incompatible data", () => {
  it("blocks a switch that changes stored data or a contract, and an unknown revision", async () => {
    await using r = await rehearsalOf();
    const schema = await landOn(
      r,
      "packages/voice-db/src/schema/people.ts",
      "export {};\n"
    );
    const blocked = tryDev(r, ["mac", schema]);
    expect(blocked.code).not.toBe(0);
    expect(blocked.stdout).toContain("blocked");
    expect(blocked.stdout).toContain("packages/voice-db/src/schema/people.ts");
    expect(await callsOf(r)).toStrictEqual([]);
    expect(tryDev(r, ["mac", ZERO_SHA]).code).not.toBe(0);
  });
});

describe("try-dev: return to stable", () => {
  it("installs production, clears the pins and records production as released", async () => {
    await using r = await rehearsalOf();
    const dev = await landOn(r, "apps/server/src/feature.ts", "export {};\n");
    expect(tryDev(r, ["both", dev]).code).toBe(0);
    await rm(r.calls);
    expect(tryDev(r, ["stable"]).code).toBe(0);
    expect(await callsOf(r)).toStrictEqual([
      `phone ${r.stable} --no-install`,
      `mac ${r.stable}`,
      `phone ${r.stable}`,
    ]);
    expect(await textOf(join(r.state, "pin", "mac"))).toBe("");
    expect(await textOf(join(r.state, "pin", "phone"))).toBe("");
    expect(await textOf(join(r.state, "mac.released"))).toBe(r.stable);
  });
});
