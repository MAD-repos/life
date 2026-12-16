// The promotion rehearsal: a file-only origin, two writers, a trusted production checkout, the real publisher and the
// real pre-push hook. GitHub's PR squashes, Actions runs, the local private check, the repair agent and mail are fakes.
// No credentials or network.
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Io } from "./promotion";
import { readState, tick } from "./promotion";

const ROOT = join(import.meta.dir, "../..");
const REPOSITORY = "owner/life";
const env = {
  ...process.env,
  GIT_AUTHOR_EMAIL: "test@example.test",
  GIT_AUTHOR_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.test",
  GIT_COMMITTER_NAME: "Test",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

let dir = "";
let origin = "";
let trusted = "";
let writer = "";
let clock = 0;

const sh = (cmd: string[], cwd: string, extra: Record<string, string> = {}) => {
  const res = Bun.spawnSync(cmd, {
    cwd,
    env: { ...env, ...extra },
    stderr: "pipe",
    stdout: "pipe",
  });
  return {
    code: res.exitCode ?? 1,
    out: `${res.stdout.toString()}${res.stderr.toString()}`,
  };
};
const git = (cwd: string, ...args: string[]) => {
  const res = sh(["git", ...args], cwd);
  if (res.code !== 0) {
    throw new Error(`git ${args.join(" ")}: ${res.out}`);
  }
  return res.out.trim();
};
const tip = (branch: string) =>
  git(origin, "rev-parse", `refs/heads/${branch}`);

/** GitHub's server-side squash of a reviewed PR onto main: no hook runs, as on GitHub. */
const landReviewed = (
  n: number,
  file: string,
  text: string,
  trailer = "reviewed"
) => {
  git(writer, "fetch", "-q", "origin");
  git(writer, "checkout", "-q", "--detach", "origin/main");
  mkdirSync(join(writer, file, ".."), { recursive: true });
  writeFileSync(join(writer, file), text);
  git(writer, "add", file);
  const tree = git(writer, "write-tree");
  const message =
    trailer === "reviewed"
      ? `Change ${file} (#${n})\n\nReviewed-landing: ${"a".repeat(40)} ${tree} clear\nShown-outcome: synthetic`
      : `Unreviewed ${file}`;
  const commit = git(
    writer,
    "commit-tree",
    tree,
    "-p",
    "origin/main",
    "-m",
    message
  );
  git(
    writer,
    "push",
    "-q",
    "--no-verify",
    "origin",
    `${commit}:refs/heads/main`
  );
  return commit;
};

interface Run {
  branch: string;
  conclusion: string | null;
  failJob?: string;
  head_sha: string;
  id: number;
  status: string;
}
const runs: Run[] = [];
const agents: string[] = [];
const mails: string[] = [];
const logs: string[] = [];
const closed: string[] = [];
const localOk = true;
let localCalls = 0;
let killAfterPush = false;

const JOBS = [
  "Plan checks",
  "Static checks (Linux)",
  "Voice tests (Linux)",
  "Server & script tests (Linux)",
  "iOS & macOS Swift checks (macOS)",
];

const fakeGh = (args: string[]) => {
  const ok = (data: unknown) => ({
    code: 0,
    stderr: "",
    stdout: JSON.stringify(data),
  });
  const [verb, ...rest] = args;
  if (verb === "api" && rest[0] === "-X" && rest[1] === "POST") {
    const ref = rest.find((a) => a.startsWith("ref="))?.slice(4) ?? "";
    const sha = rest.find((a) => a.startsWith("sha="))?.slice(4) ?? "";
    git(origin, "update-ref", ref, sha);
    return ok({});
  }
  if (verb === "api" && rest[0] === "-X" && rest[1] === "DELETE") {
    const ref = rest[2]?.split("/git/refs/")[1] ?? "";
    sh(["git", "update-ref", "-d", `refs/${ref}`], origin);
    return ok({});
  }
  if (verb === "workflow") {
    const branch = rest[rest.indexOf("--ref") + 1] ?? "";
    runs.push({
      branch,
      conclusion: null,
      head_sha: tip(branch),
      id: 100 + runs.length,
      status: "in_progress",
    });
    return ok({});
  }
  if (verb === "run" && rest[0] === "rerun") {
    const run = runs.find((r) => r.id === Number(rest[1]));
    if (run) {
      run.status = "in_progress";
      run.conclusion = null;
      run.failJob = undefined;
    }
    return ok({});
  }
  if (verb === "issue" || verb === "pr") {
    closed.push(rest.join(" "));
    return ok({ closingIssuesReferences: [] });
  }
  const path = rest[0] ?? "";
  if (path.includes("/workflows/portable.yml/runs")) {
    const branch = /branch=(?<b>[^&]+)/u.exec(path)?.groups?.b;
    return ok({ workflow_runs: runs.filter((r) => r.branch === branch) });
  }
  const jobsOf = /actions\/runs\/(?<id>\d+)\/jobs/u.exec(path);
  if (jobsOf) {
    const run = runs.find((r) => r.id === Number(jobsOf.groups?.id));
    return ok({
      jobs: JOBS.map((name) => ({
        conclusion:
          run?.failJob === name
            ? run.conclusion === "cancelled"
              ? "cancelled"
              : "failure"
            : "success",
        name,
        status: "completed",
      })),
    });
  }
  const runOf = /actions\/runs\/(?<id>\d+)$/u.exec(path);
  if (runOf) {
    const run = runs.find((r) => r.id === Number(runOf.groups?.id));
    return ok({
      ...run,
      display_title: "Life CI",
      event: "workflow_dispatch",
      head_branch: run?.branch,
      path: ".github/workflows/portable.yml",
      repository: { full_name: REPOSITORY },
    });
  }
  if (path.includes("/pulls/") || path.includes("/issues/")) {
    return ok({ closingIssuesReferences: [], state: "closed" });
  }
  return { code: 1, stderr: `unhandled gh ${args.join(" ")}`, stdout: "" };
};

const finishRun = (
  conclusion: "success" | "failure" | "cancelled",
  failJob?: string
) => {
  const run = runs.at(-1);
  if (!run) {
    throw new Error("no run");
  }
  run.status = "completed";
  run.conclusion = conclusion;
  run.failJob = failJob;
};

const io = (): Io => ({
  agent: (brief, title) => {
    agents.push(`${title}\n${brief}`);
    return `thread-${agents.length}`;
  },
  common: git(
    trusted,
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir"
  ),
  gh: fakeGh,
  git: (args, cwd = trusted) => git(cwd, ...args),
  gitOk: (args) => sh(["git", ...args], trusted).code === 0,
  localCheck: () => {
    localCalls += 1;
    return { log: "synthetic private checks", ok: localOk };
  },
  log: (line) => {
    logs.push(line);
  },
  mail: (subject) => {
    mails.push(subject);
  },
  now: () => clock,
  publication: (args) => {
    const extra: Record<string, string> = killAfterPush
      ? { LIFE_TEST_KILL_AFTER_PUSH: "1" }
      : {};
    const res = sh(
      [
        "python3",
        "-c",
        `import os, sys, publication as p
if os.environ.get("LIFE_TEST_KILL_AFTER_PUSH"):
    real = p.fetch
    def lost(branch):
        if branch == "production" and p.Path(p.files_of("production")[1]).exists() and "publishing" in p.files_of("production")[1].read_text():
            os._exit(75)
        return real(branch)
    p.fetch = lost
p.main(*sys.argv[1:])`,
        ...args,
      ],
      trusted,
      {
        ...extra,
        LIFE_OWNER_DATA_DIR: join(dir, "no-data"),
        PYTHONPATH: join(ROOT, "scripts/doors"),
      }
    );
    return { code: res.code, out: res.out };
  },
  pushed: () => new Set<string>(),
  repository: REPOSITORY,
});

const advance = (minutes = 31) => {
  clock += minutes * 60_000;
};

beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "life-promotion-")));
  origin = join(dir, "origin.git");
  trusted = join(dir, "production");
  writer = join(dir, "writer");
  mkdirSync(join(dir, "no-data"));
  git(dir, "init", "-q", "--bare", "-b", "main", origin);
  git(dir, "clone", "-q", origin, writer);
  writeFileSync(join(writer, "README.md"), "seed\n");
  git(writer, "add", ".");
  git(writer, "commit", "-qm", "seed");
  git(writer, "push", "-q", "origin", "HEAD:main");
  git(dir, "clone", "-q", origin, trusted);
  // The real pre-push hook logic, from this checkout's code.
  const hooks = join(dir, "hooks");
  mkdirSync(hooks);
  writeFileSync(
    join(hooks, "pre-push"),
    `#!/bin/sh\ncd "$(git rev-parse --show-toplevel)" || exit 1\nexec bun ${ROOT}/scripts/gates/outgoing.ts\n`
  );
  chmodSync(join(hooks, "pre-push"), 0o755);
  git(trusted, "config", "core.hooksPath", hooks);
  // Seeding production at main passes the hook.
  const seeded = sh(
    ["git", "push", "-q", "origin", "origin/main:refs/heads/production"],
    trusted,
    {
      LIFE_OWNER_DATA_DIR: join(dir, "no-data"),
    }
  );
  expect(seeded.code, seeded.out).toBe(0);
  git(trusted, "fetch", "-q", "origin");
  git(trusted, "checkout", "-q", "--detach", "origin/production");
});

afterAll(() => {
  rmSync(dir, { force: true, recursive: true });
});

setDefaultTimeout(120_000);

describe("promotion rehearsal", () => {
  it("refuses a raw production push and promotes only the pinned snapshot while writers keep landing", () => {
    git(trusted, "fetch", "-q", "origin");
    writeFileSync(join(trusted, "x.md"), "x");
    git(trusted, "add", "x.md");
    git(trusted, "commit", "-qm", "raw");
    const refused = sh(
      ["git", "push", "origin", "HEAD:refs/heads/production"],
      trusted,
      {
        LIFE_OWNER_DATA_DIR: join(dir, "no-data"),
      }
    );
    expect(refused.code).not.toBe(0);
    expect(refused.out).toContain("Production moves only by the promoter");
    git(trusted, "checkout", "-q", "--detach", "origin/production");

    const c = landReviewed(1, "a.md", "a");
    landReviewed(2, "b.md", "b");
    const pinned = tip("main");
    let state = tick(io(), { now: true });
    expect(state.phase).toBe("hosted");
    expect(state.candidate).toBe(pinned);
    expect(runs).toHaveLength(1);
    // A third builder lands while the batch runs: no new run, no restart.
    const later = landReviewed(3, "d.md", "d");
    state = tick(io());
    expect(runs).toHaveLength(1);
    finishRun("success");
    state = tick(io());
    expect(state.phase).toBe("idle");
    expect(tip("production")).toBe(pinned);
    expect(
      git(origin, "merge-base", "--is-ancestor", c, tip("production"))
    ).toBe("");
    expect(git(origin, "for-each-ref", "refs/heads/promote")).toBe("");
    // The next cycle carries the later work.
    advance();
    state = tick(io());
    finishRun("success");
    state = tick(io());
    expect(tip("production")).toBe(later);
    expect(state.lastPromoted?.head).toBe(later);
  });

  it("keeps production on failure, launches one repair, retries a runner fault once and escalates a repeat", () => {
    const before = tip("production");
    landReviewed(4, "bad.md", "bad");
    advance();
    tick(io());
    finishRun("cancelled", "Voice tests (Linux)");
    let state = tick(io());
    expect(state.rerun).toBe(true);
    expect(state.phase).toBe("hosted");
    finishRun("failure", "Server & script tests (Linux)");
    state = tick(io());
    expect(state.phase).toBe("failed");
    expect(tip("production")).toBe(before);
    expect(agents.filter((a) => a.startsWith("Repair"))).toHaveLength(1);
    // The same failed snapshot is never re-run.
    advance();
    expect(tick(io()).phase).toBe("failed");
    expect(runs.at(-1)?.status).toBe("completed");
    // The repair lands but the next batch still fails: escalate once, no second agent.
    landReviewed(5, "fix.md", "attempt");
    advance();
    tick(io());
    finishRun("failure", "Static checks (Linux)");
    state = tick(io());
    expect(state.phase).toBe("escalated");
    expect(mails).toHaveLength(1);
    expect(agents.filter((a) => a.startsWith("Repair"))).toHaveLength(1);
    expect(tip("production")).toBe(before);
    // Resumed after a real fix, the batch includes the fix and everything after it.
    writeFileSync(
      join(io().common, "life-promotion.json"),
      JSON.stringify({
        ...readState(io().common),
        failures: 0,
        phase: "idle",
        repair: undefined,
      })
    );
    const fixed = landReviewed(6, "bad.md", "fixed");
    advance();
    tick(io());
    finishRun("success");
    state = tick(io());
    expect(tip("production")).toBe(fixed);
    expect(state.failures).toBe(0);
  });

  it("folds an emergency production fix into main, then promotes twice without drift", () => {
    // An emergency PR squash onto production (GitHub, server side).
    git(writer, "fetch", "-q", "origin");
    git(writer, "checkout", "-q", "--detach", "origin/production");
    writeFileSync(join(writer, "hotfix.md"), "hotfix");
    git(writer, "add", "hotfix.md");
    const tree = git(writer, "write-tree");
    const hotfix = git(
      writer,
      "commit-tree",
      tree,
      "-p",
      "origin/production",
      "-m",
      `Hotfix (#7)\n\nMerged-through-door: ${"b".repeat(40)} ${tree}`
    );
    git(
      writer,
      "push",
      "-q",
      "--no-verify",
      "origin",
      `${hotfix}:refs/heads/production`
    );
    landReviewed(8, "e.md", "e");
    advance();
    let state = tick(io());
    const main = tip("main");
    expect(
      git(origin, "rev-list", "--parents", "-n", "1", main).split(" ")
    ).toHaveLength(3);
    expect(git(origin, "log", "-1", "--format=%B", main)).toContain(
      `Synced-production: ${hotfix}`
    );
    state = tick(io(), { now: true });
    finishRun("success");
    state = tick(io());
    expect(tip("production")).toBe(main);
    landReviewed(9, "f.md", "f");
    advance();
    tick(io());
    finishRun("success");
    state = tick(io());
    expect(tip("production")).toBe(tip("main"));
    expect(
      git(origin, "merge-base", "--is-ancestor", hotfix, tip("main"))
    ).toBe("");
    expect(state.phase).toBe("idle");
  });

  it("holds verifier changes for an approval bound to the candidate and refuses untraced main commits", () => {
    landReviewed(10, "scripts/gates/check.ts", "export {};\n");
    advance();
    let state = tick(io());
    expect(state.phase).toBe("approval");
    expect(state.note).toBe("awaiting approval");
    tick(io());
    expect(agents.filter((a) => a.startsWith("Approve"))).toHaveLength(1);
    expect(runs.at(-1)?.branch).not.toBe(state.branch);
    // An approval of another commit grants nothing.
    writeFileSync(
      join(io().common, "life-promotion-approvals.jsonl"),
      `${JSON.stringify({ candidate: "c".repeat(40), reviewer: "r" })}\n`
    );
    expect(tick(io()).phase).toBe("approval");
    writeFileSync(
      join(io().common, "life-promotion-approvals.jsonl"),
      `${JSON.stringify({ candidate: state.candidate, reviewer: "independent" })}\n`
    );
    state = tick(io());
    expect(state.phase).toBe("hosted");
    finishRun("success");
    state = tick(io());
    expect(tip("production")).toBe(tip("main"));
  });

  it("reconciles a lost promotion response once and refuses stale evidence", () => {
    writeFileSync(
      join(io().common, "life-promotion.json"),
      JSON.stringify({ failures: 0, phase: "idle" })
    );
    const fixed = landReviewed(12, "g.md", "reviewed g");
    advance();
    tick(io());
    finishRun("success");
    killAfterPush = true;
    let state = tick(io());
    killAfterPush = false;
    expect(state.phase).toBe("publishing");
    expect(tip("production")).toBe(fixed);
    const record = join(io().common, "life-publication-production.json");
    expect(JSON.parse(readFileSync(record, "utf8")).phase).toBe("publishing");
    state = tick(io());
    expect(existsSync(record)).toBe(false);
    expect(state.phase).toBe("idle");
    expect(state.lastPromoted?.head).toBe(fixed);
    expect(localCalls).toBeGreaterThan(0);

    // Stale evidence: a green record for another candidate cannot move production.
    landReviewed(13, "h.md", "h");
    const evidence = join(dir, "stale.json");
    writeFileSync(
      evidence,
      JSON.stringify({
        base: tip("production"),
        candidate: fixed,
        run: 1,
        verdict: "green",
      })
    );
    const stale = io().publication([
      "promote",
      tip("production"),
      tip("main"),
      evidence,
    ]);
    expect(stale.code).not.toBe(0);
    expect(stale.out).toContain("does not verify this candidate");
  });

  it("lists a main commit no door admitted and still verifies it in full", () => {
    advance();
    tick(io());
    finishRun("success");
    tick(io());
    const raw = landReviewed(14, "i.md", "i", "raw");
    advance();
    let state = tick(io());
    expect(logs).toContain(`untraced on main: ${raw.slice(0, 12)}`);
    expect(state.phase).toBe("hosted");
    finishRun("success");
    state = tick(io());
    expect(tip("production")).toBe(raw);
  });
});
