import { describe, expect, test as it } from "bun:test";
import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { gitOut } from "@life/server/src/core/git";
import { execSyncResult } from "../shared/script-cli";
import { testWorkspace } from "../shared/test-workspace";
import { releaseRange, verifiedNotes } from "./release-notes";

const repository = (cwd: string): ((...args: string[]) => string) => {
  const run = (...args: string[]): string =>
    gitOut(cwd, [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.test",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "tag.gpgSign=false",
      ...args,
    ]);
  run("init", "-b", "main");
  run("commit", "--allow-empty", "-m", "Start");
  run("commit", "--allow-empty", "-m", "Second");
  run("update-ref", "refs/remotes/origin/production", "HEAD");
  return run;
};

describe("release notes", () => {
  it("production tip and initial contract", async () => {
    using dir = testWorkspace();
    const run = repository(dir.path);
    await Bun.write(`${dir.path}/apps/voice-server/openapi.json`, "{}");
    run("add", ".");
    run("commit", "-m", "Contract");
    expect(() => releaseRange(dir.path)).toThrow("production tip");
    run("update-ref", "refs/remotes/origin/production", "HEAD");
    expect(releaseRange(dir.path).version).toBe("v0.1.0");
    expect(releaseRange(dir.path).header).toContain(
      "Voice server contract: changed"
    );
  });
  it("release annotation binds notes, audit and contract changes to the approved main tip", () => {
    using dir = testWorkspace();
    const run = repository(dir.path);
    const { header, version, commit } = releaseRange(dir.path);

    const notes = `${header}\nIndependent privacy audit: safe\n\nNew features.`;
    const verify = (): string => verifiedNotes(dir.path, version, commit);
    run("tag", version);
    expect(verify).toThrow("annotated");
    for (const invalid of [
      header,
      notes.replace("safe", "unknown"),
      notes.replace("unchanged", "changed"),
      notes.replace(commit, "other"),
      notes.replace("New features.", ""),
    ]) {
      run("tag", "-f", "-a", version, "-m", invalid);
      expect(verify).toThrow("Missing release notes");
    }
  });
});
describe("tag selection", () => {
  it("accepts only the exact tag target", () => {
    using dir = testWorkspace();
    const run = repository(dir.path);
    const { header, version, commit } = releaseRange(dir.path);
    const notes = `${header}\nIndependent privacy audit: safe\n\nNew features.`;
    const verify = (): string => verifiedNotes(dir.path, version, commit);
    run("tag", "-f", "-a", version, "-m", notes);
    expect(verify()).toBe(notes);
    expect(() => verifiedNotes(dir.path, version, "wrong")).toThrow();
    run("tag", "-f", "-a", version, "HEAD^", "-m", notes);
    expect(verify).toThrow("annotated");
  });

  it("only increasing numeric releases with the latest baseline qualify", () => {
    using dir = testWorkspace();
    const run = repository(dir.path);
    for (const tag of ["v0.9.1", "v0.10.2", "v1.0.0-preview"]) {
      run("tag", tag);
    }
    const { header, version } = releaseRange(dir.path, undefined, false, [
      "v0.9.1",
    ]);
    expect(version).toBe("v0.10.3");
    expect(header).toContain("Since: v0.9.1");
    expect(header).toContain("contract: unchanged");
    for (const tag of ["v0.9.9", "v0.10.2", "v0.10.3-test", "v1.00.0"]) {
      expect(() => releaseRange(dir.path, tag)).toThrow("numeric");
    }
  });
});

describe("failed release recovery", () => {
  it("reserves the failed first tag without dropping unshipped contract changes", async () => {
    using dir = testWorkspace();
    const run = repository(dir.path);
    await Bun.write(`${dir.path}/apps/voice-server/openapi.json`, "{}");
    run("add", ".");
    run("commit", "-m", "Contract");
    run("update-ref", "refs/remotes/origin/production", "HEAD");
    run("tag", "v0.1.0");
    const { version, header } = releaseRange(dir.path);
    expect(version).toBe("v0.1.1");
    expect(header).toContain(
      "Since: initial commit\nVoice server contract: changed"
    );
  });
  it("fails closed when published history is incomplete", () => {
    using dir = testWorkspace();
    repository(dir.path);
    expect(() => releaseRange(dir.path, undefined, false, ["v0.1.0"])).toThrow(
      "missing"
    );
  });
});

const cliFixture = async (
  cwd: string
): Promise<{
  run: (...args: string[]) => string;
  notes: string;
  verify: () => ReturnType<typeof execSyncResult>;
}> => {
  const run = repository(cwd);
  run("tag", "v0.1.0", "HEAD^");
  run("tag", "v0.1.1");
  const { commit, header } = releaseRange(cwd, undefined, false, ["v0.1.0"]);
  const notes = `${header}\nIndependent privacy audit: safe\n\nChanges since first release.`;
  await Bun.write(
    join(cwd, "gh"),
    '#!/bin/sh\n[ "$1" = api ] && [ "$2" = --paginate ] || exit 1\necho v0.1.0\n'
  );
  const ownerExecutable = 0o700;
  await chmod(join(cwd, "gh"), ownerExecutable);
  const env = Object.fromEntries([
    ["PATH", `${cwd}:/usr/bin:/bin`],
    ["GITHUB_REF", "refs/tags/v0.1.2"],
    ["GITHUB_SHA", commit],
    ["LIFE_VERSION", "0.1.2"],
  ]);
  const verify = (): ReturnType<typeof execSyncResult> =>
    execSyncResult(
      [process.execPath, join(import.meta.dir, "release-notes.ts"), "verify"],
      { cwd, env }
    );
  return { notes, run, verify };
};
describe("release verification CLI", () => {
  it("reads published history and rejects an unshipped baseline or an unavailable API", async () => {
    using dir = testWorkspace();
    const { notes, run, verify } = await cliFixture(dir.path);
    run("tag", "-a", "v0.1.2", "-m", notes);
    expect(verify().stdout.trim()).toBe(notes);
    run(
      "tag",
      "-f",
      "-a",
      "v0.1.2",
      "-m",
      notes.replace("Since: v0.1.0", "Since: v0.1.1")
    );
    expect(verify().stderr).toContain("Missing release notes");
    await Bun.write(join(dir.path, "gh"), "#!/bin/sh\nexit 1\n");
    expect(verify().stderr).toContain(
      "Cannot determine published release history"
    );
  });
});
