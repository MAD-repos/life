// tools/try-dev.sh against a file-only origin with fake Mac and phone builds: nothing is built, signed or installed.
// Each case builds its own origin and release state.
import { describe, expect, it, setDefaultTimeout } from "bun:test";
import {
  access,
  chmod,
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
const EXECUTABLE_MODE = 0o755;
const SHA_LENGTH = 40;
const ZERO_SHA = "0".repeat(SHA_LENGTH);
const SHORT_SHA_LENGTH = 9;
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
  dir: string;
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
    dir,
    repo,
    stable,
    state,
    [Symbol.asyncDispose]: async (): Promise<void> => {
      await rm(dir, { force: true, recursive: true });
    },
  };
};

interface TryDevOptions {
  direct?: boolean;
  extraEnv?: Record<string, string>;
  failing?: string;
  macCmd?: string;
  phoneCmd?: string;
}

/** Runs the script with fake builds that log their calls; `failing` names the steps that fail. */
const tryDev = (
  r: Rehearsal,
  args: string[],
  options: string | TryDevOptions = ""
): { code: number; stderr: string; stdout: string } => {
  const opts: TryDevOptions =
    typeof options === "string" ? { failing: options } : options;
  const failing = opts.failing ?? "";
  const macCmd =
    opts.macCmd ??
    `print "mac $2" >>${r.calls}; [[ ",${failing}," == *",mac,"* ]] && exit 1; print SWAP_OK`;
  const phoneCmd =
    opts.phoneCmd ??
    `print "phone $2 $3" >>${r.calls}; step="phone\${3:-install}"; [[ ",${failing}," == *",$step,"* ]] && exit 1; exit 0`;
  const cmd =
    opts.direct === true ? [SCRIPT, ...args] : ["zsh", SCRIPT, ...args];
  return execSyncResult(cmd, {
    env: {
      ...ENV,
      ...Object.fromEntries([["HOME", r.dir]]),
      ...opts.extraEnv,
      ...Object.fromEntries([
        ["LIFE_RELEASE_REPO", r.repo],
        ["LIFE_RELEASE_STATE", r.state],
        ["LIFE_TRY_MAC", macCmd],
        ["LIFE_TRY_PHONE", phoneCmd],
      ]),
    },
  });
};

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
    expect(await textOf(join(r.state, "pin", "phone"))).toBe(dev);
    expect(await textOf(join(r.state, "mac.installed"))).toBe(dev);
    expect(await textOf(join(r.state, "phone.installed"))).toBe(dev);
    // The Mac built from a clean separate checkout at the revision.
    expect(await isPresent(join(r.state, "try", dev))).toBe(true);
  });
});

describe("try-dev: failed builds and pin restoration", () => {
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

  it("leaves mac pinned and phone unpinned when phone install fails after a successful Mac swap", async () => {
    await using r = await rehearsalOf();
    const dev = await landOn(r, "apps/server/src/next.ts", "export {};\n");
    expect(tryDev(r, ["both", dev], "phoneinstall").code).not.toBe(0);
    expect(await callsOf(r)).toStrictEqual([
      `phone ${dev} --no-install`,
      `mac ${dev}`,
      `phone ${dev}`,
    ]);
    expect(await textOf(join(r.state, "pin", "mac"))).toBe(dev);
    expect(await textOf(join(r.state, "mac.installed"))).toBe(dev);
    expect(await textOf(join(r.state, "pin", "phone"))).toBe("");
    expect(await textOf(join(r.state, "phone.installed"))).toBe("");
  });
});

describe("try-dev: pin recovery and interruptions", () => {
  it("restores the prior pinned revision when a later dev install fails", async () => {
    await using r = await rehearsalOf();
    const first = await landOn(
      r,
      "apps/server/src/a.ts",
      "export const a = 1;\n"
    );
    expect(tryDev(r, ["both", first]).code).toBe(0);
    const second = await landOn(
      r,
      "apps/server/src/b.ts",
      "export const b = 2;\n"
    );

    expect(tryDev(r, ["mac", second], "mac").code).not.toBe(0);
    expect(await textOf(join(r.state, "pin", "mac"))).toBe(first);
    expect(await textOf(join(r.state, "mac.installed"))).toBe(first);

    expect(tryDev(r, ["both", second], "phoneinstall").code).not.toBe(0);
    expect(await textOf(join(r.state, "pin", "mac"))).toBe(second);
    expect(await textOf(join(r.state, "pin", "phone"))).toBe(first);
    expect(await textOf(join(r.state, "phone.installed"))).toBe(first);
  });

  it("keeps the pin in place on interruption after each device change and clears it on stable", async () => {
    await using r = await rehearsalOf();
    const dev = await landOn(r, "apps/server/src/interrupt.ts", "export {};\n");

    // Interruption during/after Mac swap leaves mac pinned and phone untouched.
    const macInterrupted = tryDev(r, ["both", dev], {
      macCmd: `print "mac $2" >>${r.calls}; print SWAP_OK; kill -TERM $(cat ${r.state}/lock/pid); sleep 1`,
    });
    expect(macInterrupted.code).not.toBe(0);
    expect(await textOf(join(r.state, "pin", "mac"))).toBe(dev);
    expect(await textOf(join(r.state, "pin", "phone"))).toBe("");
    expect(tryDev(r, ["stable"]).code).toBe(0);
    expect(await textOf(join(r.state, "pin", "mac"))).toBe("");
    expect(await textOf(join(r.state, "pin", "phone"))).toBe("");

    // Interruption during/after phone install leaves both mac and phone pinned.
    const phoneInterrupted = tryDev(r, ["both", dev], {
      phoneCmd: `print "phone $2 $3" >>${r.calls}; if [[ -z "$3" ]]; then kill -TERM $(cat ${r.state}/lock/pid); sleep 1; fi; exit 0`,
    });
    expect(phoneInterrupted.code).not.toBe(0);
    expect(await textOf(join(r.state, "pin", "mac"))).toBe(dev);
    expect(await textOf(join(r.state, "pin", "phone"))).toBe(dev);
    expect(tryDev(r, ["stable"]).code).toBe(0);
    expect(await textOf(join(r.state, "pin", "mac"))).toBe("");
    expect(await textOf(join(r.state, "pin", "phone"))).toBe("");
  });
});

describe("try-dev: incompatible data and contracts", () => {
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

  it("blocks schema, store, migration and wire authorities across server, voice-db and voice-server", async () => {
    const authorities = [
      "apps/server/src/agent-service-reads/agent-service-schema.ts",
      "apps/server/src/agent-service-reads/agent-service-shape.ts",
      "apps/server/src/memory/matters/matter-index-schema.ts",
      "apps/server/src/sources/archive/archive-store.ts",
      "apps/server/src/records/matter.ts",
      "apps/server/src/host/connector/oauth-store.ts",
      "packages/voice-db/src/migrations/20261216_new.sql",
      "apps/voice-server/src/store/pages.ts",
      "apps/voice-server/src/shared/wire.ts",
    ];
    await Promise.all(
      authorities.map(async (file): Promise<void> => {
        await using r = await rehearsalOf();
        const rev = await landOn(r, file, "// change\n");
        const blocked = tryDev(r, ["check", "mac", rev]);
        expect(blocked.code).not.toBe(0);
        expect(blocked.stdout).toContain("blocked");
        expect(blocked.stdout).toContain(file);
      })
    );
  });
});

describe("try-dev: fail-closed checks", () => {
  it("fails closed when the baseline revision does not resolve or git diff errors", async () => {
    await using r = await rehearsalOf();
    const dev = await landOn(r, "apps/server/src/feature.ts", "export {};\n");

    // Unresolved baseline revision in state refuses the switch.
    await writeFile(join(r.state, "mac.installed"), `${ZERO_SHA}\n`);
    const unresolved = tryDev(r, ["mac", dev]);
    expect(unresolved.code).not.toBe(0);
    expect(unresolved.stdout).toContain("could not be resolved");
    expect(await callsOf(r)).toStrictEqual([]);

    // git diff error with empty stdout refuses the switch even when revisions resolve.
    await writeFile(join(r.state, "mac.installed"), `${r.stable}\n`);
    const realGit = Bun.which("git");
    expect(realGit).toBeTruthy();
    const fakeBin = join(r.dir, "fake-bin");
    await mkdir(fakeBin, { recursive: true });
    const fakeGit = join(fakeBin, "git");
    await writeFile(
      fakeGit,
      `#!/bin/sh\nfor arg in "$@"; do\n  if [ "$arg" = "diff" ]; then exit 128; fi\ndone\nexec "${realGit}" "$@"\n`
    );
    await chmod(fakeGit, EXECUTABLE_MODE);
    const diffErr = tryDev(r, ["mac", dev], {
      extraEnv: Object.fromEntries([
        ["PATH", `${fakeBin}:${ENV.PATH ?? "/usr/bin:/bin"}`],
      ]),
    });
    expect(diffErr.code).not.toBe(0);
    expect(diffErr.stdout).toContain("could not diff");
    expect(await callsOf(r)).toStrictEqual([]);
  });
});

describe("try-dev: phone.published baseline", () => {
  it("compares phone against phone.published and reports it as published and unconfirmed", async () => {
    await using r = await rehearsalOf();
    const published = await landOn(
      r,
      "apps/server/src/agent-service-reads/agent-service-schema.ts",
      "// schema at published\n"
    );
    const compatible = await landOn(
      r,
      "apps/server/src/feature.ts",
      "export {};\n"
    );
    await writeFile(join(r.state, "phone.published"), `${published}\n`);

    // Compared against phone.published (not older phone.released), compatible passes and notes unconfirmed.
    const ok = tryDev(r, ["check", "phone", compatible]);
    expect(ok.code).toBe(0);
    expect(ok.stdout).toContain(published.slice(0, SHORT_SHA_LENGTH));
    expect(ok.stdout).toContain("published, unconfirmed");

    const status = tryDev(r, ["status"]);
    expect(status.code).toBe(0);
    expect(status.stdout).toContain(
      `phone: published ${published.slice(0, SHORT_SHA_LENGTH)} (unconfirmed)`
    );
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

describe("try-dev: direct executable invocation", () => {
  it("runs tools/try-dev.sh status directly without zsh prefix", async () => {
    await using r = await rehearsalOf();
    const res = tryDev(r, ["status"], { direct: true });
    expect(res.code).toBe(0);
    expect(res.stdout).toContain(
      `mac: installed ${r.stable.slice(0, SHORT_SHA_LENGTH)}`
    );
    expect(res.stdout).toContain(
      `phone: published ${r.stable.slice(0, SHORT_SHA_LENGTH)} (unconfirmed)`
    );
    expect(res.stdout).toContain("stable:");
    expect(res.stdout).toContain("main:");
  });
});
