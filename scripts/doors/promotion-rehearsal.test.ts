// The promotion rehearsal: a file-only origin, two writers, a trusted production checkout, the real publisher and the
// real pre-push hook. GitHub's PR squashes, Actions runs, the local private check, the repair agent and mail are fakes.
// No credentials or network. Each case builds its own origin.
import { describe, expect, it, setDefaultTimeout } from "bun:test";
import {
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
import type { Io, PromotionState } from "./promotion";
import { readState, stepPromotion } from "./promotion";

const ROOT = join(import.meta.dir, "../..");
const REPOSITORY = "owner/life";
const SHA_LENGTH = 40;
const SHORT_SHA = 12;
const MINUTE = 60_000;
const NEXT_BATCH_MINUTES = 31;
const FIRST_RUN_ID = 100;
const EXECUTABLE = 0o755;
const CASE_TIMEOUT_MS = 120_000;
const MERGE_PARENT_LINE_PARTS = 3;
const DISPLAY_TITLE = "display_title";
const FULL_NAME = "full_name";
const HEAD_BRANCH = "head_branch";
const HEAD_SHA = "head_sha";
const WORKFLOW_RUNS = "workflow_runs";
const RUNS_OF_BRANCH = /branch=(?<b>[^&]+)/u;
const JOBS_OF_RUN = /actions\/runs\/(?<id>\d+)\/jobs/u;
const RUN_OF_ID = /actions\/runs\/(?<id>\d+)$/u;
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
const JOBS = [
  "Plan checks",
  "Static checks (Linux)",
  "Voice tests (Linux)",
  "Server & script tests (Linux)",
  "iOS & macOS Swift checks (macOS)",
];
// The publisher, with a lost response after the production push when the rehearsal asks for one.
const PUBLISHER = `import os, sys, publication as p
if os.environ.get("LIFE_TEST_KILL_AFTER_PUSH"):
    real = p.fetch
    def lost(branch):
        if branch == "production" and p.Path(p.files_of("production")[1]).exists() and "publishing" in p.files_of("production")[1].read_text():
            os._exit(75)
        return real(branch)
    p.fetch = lost
p.main(*sys.argv[1:])`;

const LOCAL_PASS: { isPassed: boolean; log: string } = {
  isPassed: true,
  log: "synthetic private checks",
};

interface Run {
  branch: string;
  conclusion?: string;
  failJob?: string;
  headSha: string;
  id: number;
  status: string;
}

interface Rehearsal extends AsyncDisposable {
  agents: string[];
  clock: number;
  common: string;
  dir: string;
  isKillingAfterPush: boolean;
  localCalls: number;
  logs: string[];
  mails: string[];
  origin: string;
  prs: number;
  runs: Run[];
  trusted: string;
  writer: string;
}

interface GhResult {
  code: number;
  stderr: string;
  stdout: string;
}

const sh = (
  cmd: string[],
  cwd: string,
  extra: Record<string, string> = {}
): { code: number; out: string } => {
  const res = execSyncResult(cmd, { cwd, env: { ...ENV, ...extra } });
  return { code: res.code, out: `${res.stdout}${res.stderr}` };
};
const git = (cwd: string, ...args: string[]): string => {
  const res = sh(["git", ...args], cwd);
  if (res.code !== 0) {
    throw new Error(`git ${args.join(" ")}: ${res.out}`);
  }
  return res.out.trim();
};
const tip = (r: Rehearsal, branch: string): string =>
  git(r.origin, "rev-parse", `refs/heads/${branch}`);
const fakeSha = (letter: string): string => letter.repeat(SHA_LENGTH);
const ok = (data: unknown): GhResult => ({
  code: 0,
  stderr: "",
  stdout: JSON.stringify(data),
});

/** GitHub's server-side squash of a reviewed PR onto main: no hook runs, as on GitHub. */
const landReviewed = async (
  r: Rehearsal,
  file: string,
  text: string,
  trailer = "reviewed"
): Promise<string> => {
  r.prs += 1;
  git(r.writer, "fetch", "-q", "origin");
  git(r.writer, "checkout", "-q", "--detach", "origin/main");
  await mkdir(join(r.writer, file, ".."), { recursive: true });
  await writeFile(join(r.writer, file), text);
  git(r.writer, "add", file);
  const tree = git(r.writer, "write-tree");
  const message =
    trailer === "reviewed"
      ? `Change ${file} (#${r.prs})\n\nReviewed-landing: ${fakeSha("a")} ${tree} clear\nShown-outcome: synthetic`
      : `Unreviewed ${file}`;
  const commit = git(
    r.writer,
    "commit-tree",
    tree,
    "-p",
    "origin/main",
    "-m",
    message
  );
  git(
    r.writer,
    "push",
    "-q",
    "--no-verify",
    "origin",
    `${commit}:refs/heads/main`
  );
  return commit;
};

/** Ref writes and workflow dispatches against the file origin. */
const writeGh = (r: Rehearsal, verb: string, rest: string[]): GhResult => {
  if (rest[1] === "POST") {
    const ref = rest.find((a: string): boolean => a.startsWith("ref="));
    const sha = rest.find((a: string): boolean => a.startsWith("sha="));
    git(
      r.origin,
      "update-ref",
      ref?.slice("ref=".length) ?? "",
      sha?.slice("sha=".length) ?? ""
    );
  } else if (rest[1] === "DELETE") {
    const ref = rest.at(-1)?.split("/git/refs/")[1] ?? "";
    sh(["git", "update-ref", "-d", `refs/${ref}`], r.origin);
  } else if (verb === "workflow") {
    const branch = rest[rest.indexOf("--ref") + 1] ?? "";
    r.runs.push({
      branch,
      headSha: tip(r, branch),
      id: FIRST_RUN_ID + r.runs.length,
      status: "in_progress",
    });
  } else {
    const run = r.runs.find((x: Run): boolean => x.id === Number(rest[1]));
    if (run !== undefined) {
      run.status = "in_progress";
      run.conclusion = undefined;
      run.failJob = undefined;
    }
  }
  return ok({});
};

const jobConclusionOf = (
  run: Run | undefined,
  name: string
): "success" | "cancelled" | "failure" => {
  if (run?.failJob !== name) {
    return "success";
  }
  return run.conclusion === "cancelled" ? "cancelled" : "failure";
};

const runJsonOf = (run: Run | undefined): Record<string, unknown> => ({
  conclusion: run?.conclusion,
  [DISPLAY_TITLE]: "Life CI",
  event: "workflow_dispatch",
  [HEAD_BRANCH]: run?.branch,
  [HEAD_SHA]: run?.headSha,
  id: run?.id,
  path: ".github/workflows/portable.yml",
  repository: { [FULL_NAME]: REPOSITORY },
  status: run?.status,
});

/** Actions reads: the runs of a branch, one run, its jobs. */
const readGh = (r: Rehearsal, path: string): GhResult | undefined => {
  const runOf = (id: string | undefined): Run | undefined =>
    r.runs.find((x: Run): boolean => x.id === Number(id));
  if (path.includes("/workflows/portable.yml/runs")) {
    const branch = RUNS_OF_BRANCH.exec(path)?.groups?.b;
    return ok({
      [WORKFLOW_RUNS]: r.runs
        .filter((x: Run): boolean => x.branch === branch)
        .map(runJsonOf),
    });
  }
  const jobsOf = JOBS_OF_RUN.exec(path);
  if (jobsOf) {
    const run = runOf(jobsOf.groups?.id);
    return ok({
      jobs: JOBS.map((name: string) => ({
        conclusion: jobConclusionOf(run, name),
        name,
        status: "completed",
      })),
    });
  }
  const single = RUN_OF_ID.exec(path);
  return single ? ok(runJsonOf(runOf(single.groups?.id))) : undefined;
};

const fakeGhOf =
  (r: Rehearsal) =>
  (args: string[]): GhResult => {
    const [verb = "", ...rest] = args;
    const isRefWrite = verb === "api" && rest[0] === "-X";
    if (
      isRefWrite ||
      verb === "workflow" ||
      (verb === "run" && rest[0] === "rerun")
    ) {
      return writeGh(r, verb, rest);
    }
    return (
      readGh(r, rest[0] ?? "") ?? {
        code: 1,
        stderr: `unhandled gh ${args.join(" ")}`,
        stdout: "",
      }
    );
  };

const finishRun = (
  r: Rehearsal,
  conclusion: "success" | "failure" | "cancelled",
  failJob?: string
): void => {
  const run = r.runs.at(-1);
  if (!run) {
    throw new Error("no run");
  }
  run.status = "completed";
  run.conclusion = conclusion;
  run.failJob = failJob;
};

const publicationOf =
  (r: Rehearsal) =>
  (args: string[]): { code: number; out: string } =>
    sh(["python3", "-c", PUBLISHER, ...args], r.trusted, {
      ...Object.fromEntries(
        r.isKillingAfterPush ? [["LIFE_TEST_KILL_AFTER_PUSH", "1"]] : []
      ),
      ...ownerDataEnvOf(r.dir),
      ...Object.fromEntries([["PYTHONPATH", join(ROOT, "scripts/doors")]]),
    });

const ioOf = (r: Rehearsal): Io => ({
  agent: (brief: string, title: string): Promise<string> => {
    r.agents.push(`${title}\n${brief}`);
    return Promise.resolve(`thread-${r.agents.length}`);
  },
  common: r.common,
  gh: fakeGhOf(r),
  git: (args: string[], cwd: string = r.trusted): string => git(cwd, ...args),
  gitOk: (args: string[]): boolean =>
    sh(["git", ...args], r.trusted).code === 0,
  localCheck: (): Promise<typeof LOCAL_PASS> => {
    r.localCalls += 1;
    return Promise.resolve(LOCAL_PASS);
  },
  log: (line: string): Promise<void> => {
    r.logs.push(line);
    return Promise.resolve();
  },
  mail: (subject: string): Promise<void> => {
    r.mails.push(subject);
    return Promise.resolve();
  },
  now: (): number => r.clock,
  publication: publicationOf(r),
  pushed: (): Set<string> => new Set<string>(),
  repository: REPOSITORY,
});

const advance = (r: Rehearsal, minutes = NEXT_BATCH_MINUTES): void => {
  r.clock += minutes * MINUTE;
};
const step = (r: Rehearsal, isNow = false): Promise<PromotionState> =>
  stepPromotion(ioOf(r), { isNow });
const repairs = (r: Rehearsal): string[] =>
  r.agents.filter((a: string): boolean => a.startsWith("Repair"));

interface Paths {
  dir: string;
  origin: string;
  trusted: string;
  writer: string;
}

const ownerDataEnvOf = (dir: string): Record<string, string> =>
  Object.fromEntries([["LIFE_OWNER_DATA_DIR", join(dir, "no-data")]]);

/** The real pre-push hook logic, from this checkout's code. Seeding production at main passes it. */
const installHookAndSeed = async (p: Paths): Promise<void> => {
  const hooks = join(p.dir, "hooks");
  await mkdir(hooks);
  await writeFile(
    join(hooks, "pre-push"),
    `#!/bin/sh\ncd "$(git rev-parse --show-toplevel)" || exit 1\nexec bun ${ROOT}/scripts/gates/outgoing.ts\n`
  );
  await chmod(join(hooks, "pre-push"), EXECUTABLE);
  git(p.trusted, "config", "core.hooksPath", hooks);
  const seeded = sh(
    ["git", "push", "-q", "origin", "origin/main:refs/heads/production"],
    p.trusted,
    ownerDataEnvOf(p.dir)
  );
  if (seeded.code !== 0) {
    throw new Error(`seeding production failed: ${seeded.out}`);
  }
  git(p.trusted, "fetch", "-q", "origin");
  git(p.trusted, "checkout", "-q", "--detach", "origin/production");
};

/** A bare origin with one seed commit on main and production, a writer clone and the trusted production checkout. */
const seedOrigin = async (p: Paths): Promise<string> => {
  await mkdir(join(p.dir, "no-data"));
  git(p.dir, "init", "-q", "--bare", "-b", "main", p.origin);
  git(p.dir, "clone", "-q", p.origin, p.writer);
  await writeFile(join(p.writer, "README.md"), "seed\n");
  git(p.writer, "add", ".");
  git(p.writer, "commit", "-qm", "seed");
  git(p.writer, "push", "-q", "origin", "HEAD:main");
  git(p.dir, "clone", "-q", p.origin, p.trusted);
  await installHookAndSeed(p);
  return git(
    p.trusted,
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir"
  );
};

const rehearsalOf = async (): Promise<Rehearsal> => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "life-promotion-")));
  const removeDir = (): Promise<void> =>
    rm(dir, { force: true, recursive: true });
  const paths: Paths = {
    dir,
    origin: join(dir, "origin.git"),
    trusted: join(dir, "production"),
    writer: join(dir, "writer"),
  };
  const common = await seedOrigin(paths).catch(
    async (error: unknown): Promise<never> => {
      await removeDir();
      throw error;
    }
  );
  return {
    ...paths,
    agents: [],
    clock: 0,
    common,
    isKillingAfterPush: false,
    localCalls: 0,
    logs: [],
    mails: [],
    prs: 0,
    runs: [],
    [Symbol.asyncDispose]: removeDir,
  };
};

/** One due batch: a step dispatches, the hosted run passes, the next step promotes. */
const promoteNextBatch = async (r: Rehearsal): Promise<PromotionState> => {
  advance(r);
  await step(r);
  finishRun(r, "success");
  return step(r);
};

/** An emergency PR squash onto production (GitHub, server side). */
const landHotfix = async (r: Rehearsal): Promise<string> => {
  git(r.writer, "fetch", "-q", "origin");
  git(r.writer, "checkout", "-q", "--detach", "origin/production");
  await writeFile(join(r.writer, "hotfix.md"), "hotfix");
  git(r.writer, "add", "hotfix.md");
  const tree = git(r.writer, "write-tree");
  const hotfix = git(
    r.writer,
    "commit-tree",
    tree,
    "-p",
    "origin/production",
    "-m",
    `Hotfix (#7)\n\nMerged-through-door: ${fakeSha("b")} ${tree}`
  );
  git(
    r.writer,
    "push",
    "-q",
    "--no-verify",
    "origin",
    `${hotfix}:refs/heads/production`
  );
  return hotfix;
};

setDefaultTimeout(CASE_TIMEOUT_MS);

describe("promotion rehearsal: pinned snapshot", () => {
  it("refuses a raw production push and promotes only the pinned snapshot while writers keep landing", async () => {
    await using r = await rehearsalOf();
    git(r.trusted, "fetch", "-q", "origin");
    await writeFile(join(r.trusted, "x.md"), "x");
    git(r.trusted, "add", "x.md");
    git(r.trusted, "commit", "-qm", "raw");
    const refused = sh(
      ["git", "push", "origin", "HEAD:refs/heads/production"],
      r.trusted,
      ownerDataEnvOf(r.dir)
    );
    expect(refused.code).not.toBe(0);
    expect(refused.out).toContain("Production moves only by the promoter");
    git(r.trusted, "checkout", "-q", "--detach", "origin/production");

    const c = await landReviewed(r, "a.md", "a");
    await landReviewed(r, "b.md", "b");
    const pinned = tip(r, "main");
    const started = await step(r, true);
    expect(started.phase).toBe("hosted");
    expect(started.candidate).toBe(pinned);
    expect(r.runs).toHaveLength(1);
    // A third builder lands while the batch runs: no new run, no restart.
    const later = await landReviewed(r, "d.md", "d");
    await step(r);
    expect(r.runs).toHaveLength(1);
    finishRun(r, "success");
    expect((await step(r)).phase).toBe("idle");
    expect(tip(r, "production")).toBe(pinned);
    expect(
      git(r.origin, "merge-base", "--is-ancestor", c, tip(r, "production"))
    ).toBe("");
    expect(git(r.origin, "for-each-ref", "refs/heads/promote")).toBe("");
    // The next cycle carries the later work.
    const next = await promoteNextBatch(r);
    expect(tip(r, "production")).toBe(later);
    expect(next.lastPromoted?.head).toBe(later);
  });
});

describe("promotion rehearsal: failure", () => {
  it("keeps production on failure, launches one repair, retries a runner fault once and escalates a repeat", async () => {
    await using r = await rehearsalOf();
    const before = tip(r, "production");
    await landReviewed(r, "bad.md", "bad");
    advance(r);
    await step(r);
    finishRun(r, "cancelled", "Voice tests (Linux)");
    const retried = await step(r);
    expect(retried.rerun).toBe(true);
    expect(retried.phase).toBe("hosted");
    finishRun(r, "failure", "Server & script tests (Linux)");
    expect((await step(r)).phase).toBe("failed");
    expect(tip(r, "production")).toBe(before);
    expect(repairs(r)).toHaveLength(1);
    // The same failed snapshot is never re-run.
    advance(r);
    expect((await step(r)).phase).toBe("failed");
    expect(r.runs.at(-1)?.status).toBe("completed");
    // The repair lands but the next batch still fails: escalate once, no second agent.
    await landReviewed(r, "fix.md", "attempt");
    advance(r);
    await step(r);
    finishRun(r, "failure", "Static checks (Linux)");
    expect((await step(r)).phase).toBe("escalated");
    expect(r.mails).toHaveLength(1);
    expect(repairs(r)).toHaveLength(1);
    expect(tip(r, "production")).toBe(before);
    // Resumed after a real fix, the batch includes the fix and everything after it.
    await writeFile(
      join(r.common, "life-promotion.json"),
      JSON.stringify({
        ...(await readState(r.common)),
        failures: 0,
        phase: "idle",
        repair: undefined,
      })
    );
    const fixed = await landReviewed(r, "bad.md", "fixed");
    const resumed = await promoteNextBatch(r);
    expect(tip(r, "production")).toBe(fixed);
    expect(resumed.failures).toBe(0);
  });
});

describe("promotion rehearsal: emergency fold", () => {
  it("folds an emergency production fix into main, then promotes twice without drift", async () => {
    await using r = await rehearsalOf();
    const hotfix = await landHotfix(r);
    await landReviewed(r, "e.md", "e");
    advance(r);
    await step(r);
    const main = tip(r, "main");
    expect(
      git(r.origin, "rev-list", "--parents", "-n", "1", main).split(" ")
    ).toHaveLength(MERGE_PARENT_LINE_PARTS);
    expect(git(r.origin, "log", "-1", "--format=%B", main)).toContain(
      `Synced-production: ${hotfix}`
    );
    await step(r, true);
    finishRun(r, "success");
    await step(r);
    expect(tip(r, "production")).toBe(main);
    await landReviewed(r, "f.md", "f");
    const last = await promoteNextBatch(r);
    expect(tip(r, "production")).toBe(tip(r, "main"));
    expect(
      git(r.origin, "merge-base", "--is-ancestor", hotfix, tip(r, "main"))
    ).toBe("");
    expect(last.phase).toBe("idle");
  });
});

describe("promotion rehearsal: verifier approval", () => {
  it("holds verifier changes for an approval bound to the candidate and refuses untraced main commits", async () => {
    await using r = await rehearsalOf();
    await landReviewed(r, "scripts/gates/check.ts", "export {};\n");
    advance(r);
    const held = await step(r);
    expect(held.phase).toBe("approval");
    expect(held.note).toBe("awaiting approval");
    await step(r);
    expect(
      r.agents.filter((a: string): boolean => a.startsWith("Approve"))
    ).toHaveLength(1);
    expect(r.runs.at(-1)?.branch).not.toBe(held.branch);
    // An approval of another commit grants nothing.
    const approvals = join(r.common, "life-promotion-approvals.jsonl");
    await writeFile(
      approvals,
      `${JSON.stringify({ candidate: fakeSha("c"), reviewer: "r" })}\n`
    );
    expect((await step(r)).phase).toBe("approval");
    await writeFile(
      approvals,
      `${JSON.stringify({ candidate: held.candidate, reviewer: "independent" })}\n`
    );
    expect((await step(r)).phase).toBe("hosted");
    finishRun(r, "success");
    await step(r);
    expect(tip(r, "production")).toBe(tip(r, "main"));
  });
});

describe("promotion rehearsal: lost response", () => {
  it("reconciles a lost promotion response once and refuses stale evidence", async () => {
    await using r = await rehearsalOf();
    const fixed = await landReviewed(r, "g.md", "reviewed g");
    advance(r);
    await step(r);
    finishRun(r, "success");
    r.isKillingAfterPush = true;
    const lost = await step(r);
    r.isKillingAfterPush = false;
    expect(lost.phase).toBe("publishing");
    expect(tip(r, "production")).toBe(fixed);
    const record = join(r.common, "life-publication-production.json");
    expect(JSON.parse(await readFile(record, "utf8")).phase).toBe("publishing");
    const reconciled = await step(r);
    expect(await Bun.file(record).exists()).toBe(false);
    expect(reconciled.phase).toBe("idle");
    expect(reconciled.lastPromoted?.head).toBe(fixed);
    expect(r.localCalls).toBeGreaterThan(0);

    // Stale evidence: a green record for another candidate cannot move production.
    await landReviewed(r, "h.md", "h");
    const evidence = join(r.dir, "stale.json");
    await writeFile(
      evidence,
      JSON.stringify({
        base: tip(r, "production"),
        candidate: fixed,
        run: 1,
        verdict: "green",
      })
    );
    const stale = ioOf(r).publication([
      "promote",
      tip(r, "production"),
      tip(r, "main"),
      evidence,
    ]);
    expect(stale.code).not.toBe(0);
    expect(stale.out).toContain("does not verify this candidate");
  });
});

describe("promotion rehearsal: untraced commits", () => {
  it("lists a main commit no door admitted and still verifies it in full", async () => {
    await using r = await rehearsalOf();
    const raw = await landReviewed(r, "i.md", "i", "raw");
    advance(r);
    const listed = await step(r);
    expect(r.logs).toContain(`untraced on main: ${raw.slice(0, SHORT_SHA)}`);
    expect(listed.phase).toBe("hosted");
    finishRun(r, "success");
    await step(r);
    expect(tip(r, "production")).toBe(raw);
  });
});
