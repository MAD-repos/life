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
import { approve, stepPromotion } from "./promotion";
import type { Io } from "./promotion-io";
import { claimRepair, reportRepair } from "./promotion-repair";
import type { PromotionState } from "./promotion-state";
import { readState } from "./promotion-state";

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
const JOBS_PAGE = 50;
const CREATED_AT = "created_at";
const APPROVAL_TOKEN = /(?<token>[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/u;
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
  createdAt: string;
  failJob?: string;
  headSha: string;
  id: number;
  status: string;
}

interface Rehearsal extends AsyncDisposable {
  /** The next agent launches fail (the launcher is down) while this is above zero. */
  agentFailures: number;
  agents: string[];
  autofixPatch: string;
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
      createdAt: new Date(r.clock).toISOString(),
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
  [CREATED_AT]: run?.createdAt,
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

// GitHub as the publisher and the pre-push hook read it back: each run and its jobs, from the rehearsal's runs.
const FAKE_GH = `#!/usr/bin/env bun
const answers = JSON.parse(await Bun.file(process.env.LIFE_FAKE_GH ?? "").text());
const path = process.argv[3] ?? "";
if (process.argv[2] === "api" && path in answers) {
  process.stdout.write(answers[path]);
} else {
  process.exit(1);
}
`;

const writeGitHubAnswers = async (r: Rehearsal): Promise<string> => {
  const answers: Record<string, string> = {};
  for (const run of r.runs) {
    const runPath = `repos/${REPOSITORY}/actions/runs/${run.id}`;
    const jobsPath = `${runPath}/jobs?per_page=${JOBS_PAGE}`;
    answers[runPath] = readGh(r, runPath)?.stdout ?? "";
    answers[jobsPath] = readGh(r, jobsPath)?.stdout ?? "";
  }
  const file = join(r.dir, "gh-answers.json");
  await writeFile(file, JSON.stringify(answers));
  const bin = join(r.dir, "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "gh"), FAKE_GH);
  await chmod(join(bin, "gh"), EXECUTABLE);
  return file;
};

const publicationOf =
  (r: Rehearsal) =>
  async (args: string[]): Promise<{ code: number; out: string }> => {
    const answers = await writeGitHubAnswers(r);
    return sh(["python3", "-c", PUBLISHER, ...args], r.trusted, {
      ...Object.fromEntries(
        r.isKillingAfterPush ? [["LIFE_TEST_KILL_AFTER_PUSH", "1"]] : []
      ),
      ...ownerDataEnvOf(r.dir),
      ...Object.fromEntries([
        ["LIFE_FAKE_GH", answers],
        ["LIFE_PROMOTION_REPOSITORY", REPOSITORY],
        ["PATH", `${join(r.dir, "bin")}:${Bun.env.PATH ?? ""}`],
        ["PYTHONPATH", join(ROOT, "scripts/doors")],
      ]),
    });
  };

const ioOf = (r: Rehearsal): Io => ({
  agent: (brief: string, title: string, role: string): Promise<string> => {
    if (r.agentFailures > 0) {
      r.agentFailures -= 1;
      return Promise.reject(new Error("launcher down"));
    }
    r.agents.push(`${title}\n[${role}]\n${brief}`);
    return Promise.resolve(`thread-${r.agents.length}`);
  },
  autofix: (): Promise<string> => Promise.resolve(r.autofixPatch),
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
const CLAIM_WAIT_MINUTES = 21;
const SILENT_COORDINATOR_MINUTES = 361;
const RUN_LOOKUP_WAIT_MINUTES = 11;

/** The coordinator's side: claim the open batch, then report it. */
const coordinate = async (
  r: Rehearsal,
  thread: string,
  outcome: "repaired" | "unrepaired",
  causes: { id: string; landed?: string[]; status: "fixed" | "unfixed" }[]
): Promise<void> => {
  const batch = (await readState(r.common)).repair?.batch ?? "";
  await claimRepair(r.common, batch, thread, r.clock);
  await reportRepair(r.common, {
    batch,
    by: thread,
    causes: JSON.stringify(causes),
    outcome,
  });
};

/** A combined recheck that fails its server tests again. */
const failRecheck = async (r: Rehearsal): Promise<PromotionState> => {
  await step(r);
  await step(r);
  finishRun(r, "failure", "Server & script tests (Linux)");
  return step(r);
};

/** A batch whose hosted run fails its server tests. */
const failNextBatch = async (r: Rehearsal): Promise<PromotionState> => {
  advance(r);
  await step(r);
  finishRun(r, "failure", "Server & script tests (Linux)");
  return step(r);
};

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
    agentFailures: 0,
    agents: [],
    autofixPatch: "",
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
    // Healthy batches make no model call.
    expect(r.agents).toHaveLength(0);
  });
});

describe("promotion rehearsal: repair", () => {
  it("retries a runner fault once, then collects evidence and launches one coordinator a duplicate cannot claim", async () => {
    await using r = await rehearsalOf();
    r.autofixPatch = "diff --git a/bad.md b/bad.md\n";
    await landReviewed(r, "bad.md", "bad");
    advance(r);
    await step(r);
    // A runner fault reruns the missing jobs once, without a model.
    finishRun(r, "cancelled", "Voice tests (Linux)");
    expect((await step(r)).rerun).toBe(true);
    finishRun(r, "failure", "Server & script tests (Linux)");
    const failed = await step(r);
    expect(failed.phase).toBe("repairing");
    expect(failed.repair?.batch).toBe(failed.candidate);
    expect(repairs(r)).toHaveLength(1);
    expect(repairs(r)[0]).toContain("[coordinate]");
    const evidence = failed.repair?.evidence ?? "";
    expect(await Bun.file(join(evidence, "failure.md")).exists()).toBe(true);
    expect(await Bun.file(join(evidence, "autofix.patch")).text()).toContain(
      "bad.md"
    );
    // The coordinator claims; a duplicate coordinator is refused.
    const batch = failed.repair?.batch ?? "";
    await claimRepair(r.common, batch, "thread-1", r.clock);
    await expect(claimRepair(r.common, batch, "thread-dup")).rejects.toThrow(
      "already claimed"
    );
    expect(r.mails).toHaveLength(0);
  });
});

describe("promotion rehearsal: repair pinned batch", () => {
  it("keeps the failed batch pinned while main moves, runs one coordinator and promotes one combined recheck", async () => {
    await using r = await rehearsalOf();
    const before = tip(r, "production");
    await landReviewed(r, "bad.md", "bad");
    const failed = await failNextBatch(r);
    const batch = failed.repair?.batch ?? "";
    await claimRepair(r.common, batch, "thread-1", r.clock);
    // Builders keep landing; the promoter starts nothing new and counts nothing.
    const runs = r.runs.length;
    await landReviewed(r, "feature.md", "unrelated feature");
    advance(r);
    const waiting = await step(r);
    expect(waiting.phase).toBe("repairing");
    expect(waiting.repair?.rounds).toBe(0);
    expect(r.runs).toHaveLength(runs);
    expect(repairs(r)).toHaveLength(1);
    // The coordinator lands a fix through main and reports.
    const fix = await landReviewed(r, "bad.md", "fixed");
    const report = {
      batch,
      by: "thread-1",
      causes: JSON.stringify([
        { id: "server-test", landed: [fix], status: "fixed", workers: ["w-1"] },
      ]),
      outcome: "repaired",
    };
    await reportRepair(r.common, report);
    // A repeated identical report (a lost response) changes nothing; another report or reporter is refused.
    await reportRepair(r.common, report);
    await expect(
      reportRepair(r.common, { ...report, outcome: "unrepaired" })
    ).rejects.toThrow("already reported");
    await expect(
      reportRepair(r.common, { ...report, by: "thread-dup" })
    ).rejects.toThrow("Only the coordinator that claimed");
    expect(
      (await readState(r.common)).repair?.causes[0]?.workers
    ).toStrictEqual(["w-1"]);
    // One combined recheck at once (no interval wait), including the later feature.
    await step(r);
    const recheck = await step(r);
    expect(recheck.phase).toBe("hosted");
    expect(recheck.candidate).toBe(tip(r, "main"));
    expect(r.runs).toHaveLength(runs + 1);
    finishRun(r, "success");
    const promoted = await step(r);
    expect(promoted.phase).toBe("idle");
    expect(promoted.repair).toBeUndefined();
    expect(tip(r, "production")).toBe(fix);
    expect(tip(r, "production")).not.toBe(before);
    expect(r.mails).toHaveLength(0);
  });
});

describe("promotion rehearsal: repair escalation", () => {
  it("escalates once after two unsuccessful attempts and resumes after a real fix", async () => {
    await using r = await rehearsalOf();
    const before = tip(r, "production");
    await landReviewed(r, "bad.md", "bad");
    await failNextBatch(r);
    const attempt = await landReviewed(r, "try.md", "attempt one");
    await coordinate(r, "thread-1", "repaired", [
      { id: "server-test", landed: [attempt], status: "fixed" },
    ]);
    const second = await failRecheck(r);
    expect(second.phase).toBe("repairing");
    expect(second.repair?.rounds).toBe(1);
    expect(repairs(r)).toHaveLength(2);
    expect(repairs(r)[1]).toContain("round 2");
    // The same cause recurred and the second coordinator gives up on it: two failed attempts stop the loop once.
    await coordinate(r, "thread-2", "unrepaired", [
      { id: "server-test", status: "unfixed" },
    ]);
    const stopped = await step(r);
    expect(stopped.phase).toBe("escalated");
    expect(r.mails).toHaveLength(1);
    advance(r);
    await step(r);
    expect(repairs(r)).toHaveLength(2);
    expect(r.mails).toHaveLength(1);
    expect(tip(r, "production")).toBe(before);
    // Resumed after a real fix, the batch includes the fix and everything after it.
    await writeFile(
      join(r.common, "life-promotion.json"),
      JSON.stringify({
        ...(await readState(r.common)),
        phase: "idle",
        repair: undefined,
      })
    );
    const fixed = await landReviewed(r, "bad.md", "fixed");
    const resumed = await promoteNextBatch(r);
    expect(tip(r, "production")).toBe(fixed);
    expect(resumed.repair).toBeUndefined();
  });
});

describe("promotion rehearsal: repair attribution", () => {
  it("counts attempts per cause: unrelated failures in later work never stop the loop, and an unlanded fix fails", async () => {
    await using r = await rehearsalOf();
    await landReviewed(r, "bad.md", "bad");
    await failNextBatch(r);
    // Round 1 claims a fix that never reached main: that cause failed once, and a new round starts.
    await coordinate(r, "thread-1", "repaired", [
      { id: "a", landed: [fakeSha("d")], status: "fixed" },
    ]);
    const unlanded = await step(r);
    expect(unlanded.repair?.causes[0]).toMatchObject({
      failed: 1,
      status: "unfixed",
    });
    expect(repairs(r)).toHaveLength(2);
    // Round 2 fixes A; the recheck fails on new work (cause B); round 3 fixes B; the recheck then passes.
    const fixA = await landReviewed(r, "bad.md", "fixed");
    await coordinate(r, "thread-2", "repaired", [
      { id: "a", landed: [fixA], status: "fixed" },
    ]);
    await landReviewed(r, "new.md", "new work breaks something else");
    await failRecheck(r);
    const fixB = await landReviewed(r, "new.md", "fixed too");
    await coordinate(r, "thread-3", "repaired", [
      { id: "b", landed: [fixB], status: "fixed" },
    ]);
    await step(r);
    await step(r);
    finishRun(r, "success");
    await step(r);
    expect(tip(r, "production")).toBe(fixB);
    expect(r.mails).toHaveLength(0);
  });

  it("relaunches a claimed coordinator that never reports", async () => {
    await using r = await rehearsalOf();
    await landReviewed(r, "bad.md", "bad");
    const failed = await failNextBatch(r);
    await claimRepair(
      r.common,
      failed.repair?.batch ?? "",
      "thread-1",
      r.clock
    );
    advance(r, SILENT_COORDINATOR_MINUTES);
    const relaunched = await step(r);
    expect(relaunched.repair?.launches).toBe(2);
    expect(relaunched.repair?.claimedBy).toBeUndefined();
    expect(repairs(r)).toHaveLength(2);
  });
});

describe("promotion rehearsal: repair launches", () => {
  it("retries an unclaimed or failed coordinator launch without duplicating it, then escalates", async () => {
    await using r = await rehearsalOf();
    await landReviewed(r, "bad.md", "bad");
    r.agentFailures = 1;
    const down = await failNextBatch(r);
    expect(down.phase).toBe("repairing");
    expect(down.repair?.launches).toBe(1);
    expect(repairs(r)).toHaveLength(0);
    // Restarts before the claim window: no relaunch.
    await step(r);
    await step(r);
    expect(repairs(r)).toHaveLength(0);
    advance(r, CLAIM_WAIT_MINUTES);
    const relaunched = await step(r);
    expect(relaunched.repair?.launches).toBe(2);
    expect(repairs(r)).toHaveLength(1);
    // That launch was lost (never claims): one more, then escalate.
    advance(r, CLAIM_WAIT_MINUTES);
    await step(r);
    expect(repairs(r)).toHaveLength(2);
    advance(r, CLAIM_WAIT_MINUTES);
    expect((await step(r)).phase).toBe("escalated");
    expect(repairs(r)).toHaveLength(2);
    expect(r.mails).toHaveLength(1);
  });
});

describe("promotion rehearsal: repair infrastructure", () => {
  it("retries infrastructure failures on the same snapshot without a model", async () => {
    await using r = await rehearsalOf();
    await landReviewed(r, "j.md", "j");
    advance(r);
    const started = await step(r);
    // The run never appears (lost dispatch): retry the same candidate.
    r.runs.length = 0;
    advance(r, RUN_LOOKUP_WAIT_MINUTES);
    const retry = await step(r);
    expect(retry.phase).toBe("approval");
    expect(retry.infra).toBe(1);
    const again = await step(r);
    expect(again.phase).toBe("hosted");
    expect(again.candidate).toBe(started.candidate);
    finishRun(r, "success");
    await step(r);
    expect(tip(r, "production")).toBe(started.candidate ?? "");
    expect(r.agents).toHaveLength(0);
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
    // A self-approval without the approver's token, or a hand-written entry, grants nothing.
    const candidate = held.candidate ?? "";
    await expect(
      approve(r.common, {
        candidate,
        note: "",
        reviewer: "builder",
        token: "guess",
      })
    ).rejects.toThrow("only the launched approver");
    const approvals = join(r.common, "life-promotion-approvals.jsonl");
    await writeFile(
      approvals,
      `${JSON.stringify({ candidate, reviewer: "builder", token: "guess" })}\n`
    );
    expect((await step(r)).phase).toBe("approval");
    // The launched approver's own token approves exactly this candidate.
    const brief =
      r.agents.find((a: string): boolean => a.startsWith("Approve")) ?? "";
    const token = APPROVAL_TOKEN.exec(brief)?.groups?.token ?? "";
    await approve(r.common, {
      candidate,
      note: "clear",
      reviewer: "astra",
      token,
    });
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
    const dir = join(r.common, "life-promotion");
    const local = join(dir, "forged-local.log");
    await writeFile(local, "forged");
    const forge = async (fields: Record<string, unknown>): Promise<string> => {
      const evidence = join(dir, "forged.json");
      await writeFile(
        evidence,
        JSON.stringify({
          base: tip(r, "production"),
          branch: `promote/${tip(r, "main").slice(0, SHORT_SHA)}`,
          candidate: tip(r, "main"),
          local,
          run: FIRST_RUN_ID,
          verdict: "green",
          ...fields,
        })
      );
      return evidence;
    };
    const promoteWith = async (evidence: string) =>
      ioOf(r).publication([
        "promote",
        tip(r, "production"),
        tip(r, "main"),
        evidence,
      ]);
    const stale = await promoteWith(await forge({ candidate: fixed }));
    expect(stale.code).not.toBe(0);
    expect(stale.out).toContain("does not verify this candidate");
    // Fabricated evidence naming exactly this range: its run is another commit's, and GitHub says so.
    const fabricated = await promoteWith(await forge({}));
    expect(fabricated.code).not.toBe(0);
    expect(fabricated.out).toContain(`run ${FIRST_RUN_ID} does not verify`);
    // Evidence outside the promoter's own directory is refused outright.
    const outside = join(r.dir, "outside.json");
    await writeFile(outside, await Bun.file(await forge({})).text());
    expect((await promoteWith(outside)).out).toContain(
      "must be the promoter's own record"
    );
    expect(tip(r, "production")).toBe(fixed);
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
