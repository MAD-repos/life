// The promoter: moves production to an exact, verified main snapshot. Releases ship production. Run only from a clean
// checkout of production (tools/promote.sh keeps one), so verified code judges the candidate. One tick advances one
// persisted step; a restart resumes from the record. Never restarts a running batch; later main arrivals wait.
//
// Steps: fold production's own commits (an emergency fix) into main; check that the range P..C holds only traced
// landings; require an independent approval bound to C when the range changes the verifier; run all four hosted groups
// on a temporary promote/* branch at C; run the remaining private checks locally on C; fast-forward production from P
// to C through scripts/doors/publication.py. A failure leaves production alone and hands one repair agent the evidence.
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import process from "node:process";
import policy from "../../.work-on-code.json" with { type: "json" };
import { hostedProofFromJobs } from "../gates/hosted-proof";
import { parseScriptArgs } from "../shared/script-cli";
import { readPushed, untracedOf } from "./merge-trace";

const ROOT = join(import.meta.dir, "../..");
const GROUPS = ["static", "voice", "application", "apple"] as const;
const WORKFLOW = ".github/workflows/portable.yml";
const MINUTE = 60_000;
const INTERVAL_MS =
  Number(process.env.LIFE_PROMOTION_INTERVAL_MIN ?? 30) * MINUTE;
const RUN_LOOKUP_MS = 10 * MINUTE;
const MAX_FAILURES_BEFORE_ESCALATION = 2;
const SHA = /^[0-9a-f]{40}$/u;

// The verifier's own code: workflows, gates, proof selectors, hooks, publishers, packaging, signing and release.
// A range touching any of these needs an approval bound to the candidate before it runs with privileges.
const TRUST_BOUNDARY = [
  ".github/**",
  ".githooks/**",
  "scripts/gates/**",
  "scripts/doors/**",
  "scripts/release/**",
  "scripts/packaging/**",
  "tools/**",
  "package.json",
  "bunfig.toml",
  ".work-on-code.json",
  ...policy.strict.filter(
    (glob: string) =>
      !(
        glob.startsWith("!") ||
        glob.startsWith("apps/") ||
        glob === "prompts/**"
      )
  ),
].map((glob: string) => new Bun.Glob(glob));

export type Phase =
  | "idle"
  | "approval"
  | "hosted"
  | "local"
  | "publishing"
  | "failed"
  | "escalated";

export interface PromotionState {
  base?: string;
  branch?: string;
  candidate?: string;
  /** Consecutive failed candidates since the last promotion. */
  failures: number;
  lastGreen?: string;
  lastPromoted?: { at: string; base: string; head: string; run: number };
  lastStart?: number;
  note?: string;
  phase: Phase;
  repair?: { at: string; candidate: string; ref: string };
  rerun?: boolean;
  run?: number;
  updatedAt?: string;
}

export interface Io {
  agent: (brief: string, title: string) => string;
  common: string;
  gh: (args: string[]) => { code: number; stdout: string; stderr: string };
  git: (args: string[], cwd?: string) => string;
  gitOk: (args: string[]) => boolean;
  localCheck: (
    candidate: string,
    groups: string[]
  ) => { ok: boolean; log: string };
  log: (line: string) => void;
  mail: (subject: string, text: string) => void;
  now: () => number;
  publication: (args: string[]) => { code: number; out: string };
  pushed: () => Set<string>;
  repository: string;
}

const isTrustPath = (file: string): boolean =>
  TRUST_BOUNDARY.some((glob) => glob.match(file));

/** The verifier files a range changes. Pure over the file list. */
export const trustChangesOf = (files: string[]): string[] =>
  files.filter(isTrustPath);

const statePath = (io: Io) => join(io.common, "life-promotion.json");
const approvalsPath = (io: Io) =>
  join(io.common, "life-promotion-approvals.jsonl");
const evidenceDir = (io: Io) => join(io.common, "life-promotion");
export const pausedPath = (common: string) =>
  join(common, "life-promotion-paused");

export const readState = (common: string): PromotionState => {
  const path = join(common, "life-promotion.json");
  return existsSync(path)
    ? (JSON.parse(readFileSync(path, "utf8")) as PromotionState)
    : { failures: 0, phase: "idle" };
};

const save = (io: Io, state: PromotionState): PromotionState => {
  const next = { ...state, updatedAt: new Date(io.now()).toISOString() };
  writeFileSync(`${statePath(io)}.tmp`, `${JSON.stringify(next, null, 2)}\n`);
  // Rename is atomic: a crash leaves the old or the new state, never half of one.
  renameSync(`${statePath(io)}.tmp`, statePath(io));
  return next;
};

const isApproved = (io: Io, candidate: string): boolean =>
  existsSync(approvalsPath(io)) &&
  readFileSync(approvalsPath(io), "utf8")
    .split("\n")
    .filter(Boolean)
    .some((line) => {
      const entry = JSON.parse(line) as {
        candidate?: string;
        reviewer?: string;
      };
      return entry.candidate === candidate && Boolean(entry.reviewer);
    });

/** Records an independent reviewer's approval of the verifier changes in M..C, bound to C. */
export const approve = (
  common: string,
  candidate: string,
  reviewer: string,
  note: string
) => {
  if (!(SHA.test(candidate) && reviewer)) {
    throw new Error("Usage: approve <full candidate sha> <reviewer> [note]");
  }
  appendFileSync(
    join(common, "life-promotion-approvals.jsonl"),
    `${JSON.stringify({ at: new Date().toISOString(), candidate, note, reviewer })}\n`
  );
};

const fetchBoth = (io: Io) => {
  io.git([
    "fetch",
    "--quiet",
    "origin",
    "+refs/heads/main:refs/remotes/origin/main",
    "+refs/heads/production:refs/remotes/origin/production",
  ]);
  return {
    main: io.git(["rev-parse", "refs/remotes/origin/main"]),
    production: io.git(["rev-parse", "refs/remotes/origin/production"]),
  };
};

const rangeCommits = (io: Io, base: string, head: string) =>
  io
    .git(["log", "--format=%H%x1f%P%x1f%s%x1f%b%x1e", `${base}..${head}`])
    .split("\x1e")
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [sha = "", parents = "", subject = "", body = ""] = r.split("\x1f");
      return {
        body,
        parents: parents.split(" ").filter(Boolean).length,
        sha,
        subject,
      };
    });

const deleteBranch = (io: Io, branch?: string) => {
  if (branch?.startsWith("promote/")) {
    io.gh([
      "api",
      "-X",
      "DELETE",
      `repos/${io.repository}/git/refs/heads/${branch}`,
    ]);
  }
};

const fail = (
  io: Io,
  state: PromotionState,
  why: string,
  evidence: string
): PromotionState => {
  deleteBranch(io, state.branch);
  const failures = state.failures + 1;
  io.log(`FAILED ${state.candidate?.slice(0, 12)}: ${why}`);
  const brief = [
    `Life promotion failed for main snapshot ${state.candidate} (production ${state.base}).`,
    `Why: ${why}`,
    `Evidence: ${evidence}`,
    "Reproduce on that commit, find the offending change and fix it or revert it safely through a reviewed PR to main",
    "(tools/merge-pr.sh). Never silence a check, drop a regression case or touch production. The next batch verifies the fix.",
  ].join("\n");
  if (failures >= MAX_FAILURES_BEFORE_ESCALATION && state.repair) {
    io.mail(
      "Life promotion needs attention",
      `${brief}\n\nThis is failure ${failures} in a row after one repair attempt, so automated repair is paused. Production and releases are unchanged. An agent resumes it with tools/promote.sh resume once main is fixed.`
    );
    return save(io, { ...state, failures, note: why, phase: "escalated" });
  }
  const repair = state.repair ?? {
    at: new Date(io.now()).toISOString(),
    candidate: state.candidate ?? "",
    ref: io.agent(brief, `Repair Life main ${state.candidate?.slice(0, 9)}`),
  };
  return save(io, { ...state, failures, note: why, phase: "failed", repair });
};

/** Finds the dispatched run of portable.yml on the candidate branch and exact commit. */
const findRun = (io: Io, state: PromotionState): number | undefined => {
  const res = io.gh([
    "api",
    `repos/${io.repository}/actions/workflows/portable.yml/runs?event=workflow_dispatch&branch=${state.branch}&head_sha=${state.candidate}&per_page=5`,
  ]);
  if (res.code !== 0) {
    return undefined;
  }
  const runs = (JSON.parse(res.stdout).workflow_runs ?? []) as { id: number }[];
  return runs.at(-1)?.id;
};

interface RunRecord {
  conclusion: string | null;
  display_title: string;
  event: string;
  head_branch: string;
  head_sha: string;
  id: number;
  path: string;
  repository: { full_name: string };
  status: string;
}
interface JobRecord {
  conclusion: string | null;
  name: string;
  status: string;
}

/**
 * Verifies the run is exactly this candidate's unfiltered dispatch and every group passed. Pure. Returns the problems,
 * the proven groups and whether the failure looks like a runner fault (cancelled or never started, nothing failed).
 */
export const verifyRunOf = (
  run: RunRecord,
  jobs: JobRecord[],
  expected: { branch: string; candidate: string; repository: string }
): { groups: string[]; isRunnerFault: boolean; problems: string[] } => {
  const identity = [
    run.path.split("@")[0] === WORKFLOW || `workflow ${run.path}`,
    run.event === "workflow_dispatch" || `event ${run.event}`,
    run.head_branch === expected.branch || `branch ${run.head_branch}`,
    run.head_sha === expected.candidate || `commit ${run.head_sha}`,
    run.repository.full_name === expected.repository ||
      `repository ${run.repository.full_name}`,
    run.display_title === "Life CI" ||
      `title "${run.display_title}" (filtered or scoped)`,
  ].filter((v): v is string => typeof v === "string");
  const proof = hostedProofFromJobs(
    {
      display_title: run.display_title,
      event: run.event,
      head_sha: run.head_sha,
      id: run.id,
      path: WORKFLOW,
      status: run.status,
    },
    jobs,
    null
  );
  const groups = GROUPS.filter((g) => proof?.groups.includes(g));
  const unfinished = jobs.filter(
    (j) =>
      j.status !== "completed" ||
      !["success", "skipped"].includes(j.conclusion ?? "")
  );
  const problems = [
    ...identity.map((v) => `run identity mismatch: ${v}`),
    ...(run.status === "completed" && run.conclusion === "success"
      ? []
      : [`run ${run.status}/${run.conclusion}`]),
    ...GROUPS.filter((g) => !groups.includes(g)).map(
      (g) => `group ${g} has no passing job`
    ),
    ...unfinished.map((j) => `job "${j.name}" ${j.status}/${j.conclusion}`),
  ];
  const isRunnerFault =
    identity.length === 0 &&
    unfinished.length > 0 &&
    unfinished.every((j) =>
      ["cancelled", "timed_out", "startup_failure"].includes(j.conclusion ?? "")
    );
  return { groups, isRunnerFault, problems };
};

const ghJson = <T>(io: Io, path: string): T | undefined => {
  const res = io.gh(["api", path]);
  return res.code === 0 ? (JSON.parse(res.stdout) as T) : undefined;
};

/** Reconciles an interrupted promotion or sync write once against the remote. */
const reconcileWrites = (io: Io): string | undefined => {
  for (const target of ["production", "main"]) {
    const res = io.publication(["reconcile", target]);
    if (res.code !== 0) {
      return `${target}: ${res.out.trim()}`;
    }
  }
  return undefined;
};

/** One step of the promotion. Returns the new state. */
export const tick = (
  io: Io,
  options: { now?: boolean } = {}
): PromotionState => {
  let state = readState(io.common);
  if (existsSync(pausedPath(io.common))) {
    io.log("paused");
    return state;
  }
  if (state.phase === "escalated") {
    return state;
  }
  const unreconciled = reconcileWrites(io);
  if (unreconciled) {
    io.log(`waiting on an uncertain write: ${unreconciled}`);
    return state;
  }
  const tips = fetchBoth(io);

  if (state.phase === "publishing") {
    // A lost response: the publisher reconciled above. Production either moved to C or stayed at P.
    if (tips.production === state.candidate) {
      return finishPromotion(io, state);
    }
    state = save(io, { ...state, phase: "local" });
  }

  if (state.phase === "idle" || state.phase === "failed") {
    // 1. Keep histories connected before pinning a candidate: production's own commits fold into main first.
    if (
      !io.gitOk(["merge-base", "--is-ancestor", tips.production, tips.main])
    ) {
      const sync = io.publication(["sync", tips.production, tips.main]);
      io.log(
        `fold production ${tips.production.slice(0, 12)} into main: ${sync.out.trim()}`
      );
      if (sync.code !== 0) {
        return save(io, {
          ...state,
          note: `fold needs a reviewed PR: ${sync.out.trim()}`,
        });
      }
      return state;
    }
    if (tips.main === tips.production) {
      return save(io, {
        ...state,
        failures: 0,
        note: "nothing to promote",
        phase: "idle",
      });
    }
    if (
      tips.main === state.lastGreen ||
      (state.phase === "failed" && tips.main === state.candidate)
    ) {
      return state;
    }
    if (
      !options.now &&
      state.lastStart &&
      io.now() - state.lastStart < INTERVAL_MS
    ) {
      return state;
    }
    const pushed = io.pushed();
    const untraced = untracedOf(
      rangeCommits(io, tips.production, tips.main),
      (sha) => pushed.has(sha)
    );
    const pin = {
      base: tips.production,
      candidate: tips.main,
      lastStart: io.now(),
      rerun: false,
      run: undefined,
    };
    // Listed, never blocking (as merge-trace.ts): a GitHub merge-button merge can't be repaired, and the full
    // verification and the verifier approval below cover the whole range either way.
    const untracedNote =
      untraced.length > 0
        ? `untraced on main: ${untraced.map((c) => c.sha.slice(0, 12)).join(", ")}`
        : undefined;
    if (untracedNote) {
      io.log(untracedNote);
    }
    state = save(io, {
      ...state,
      ...pin,
      branch: `promote/${tips.main.slice(0, 12)}`,
      phase: "approval",
    });
  }

  if (state.phase === "approval") {
    const base = state.base ?? "";
    const candidate = state.candidate ?? "";
    const trust = trustChangesOf(
      io
        .git(["diff", "--name-only", "--no-renames", base, candidate])
        .split("\n")
        .filter(Boolean)
    );
    if (trust.length > 0 && !isApproved(io, candidate)) {
      if (state.note !== "awaiting approval") {
        io.agent(
          [
            `Independently review the verifier changes in Life ${base}..${candidate} (production..main): ${trust.join(", ")}.`,
            "Check that no change weakens its own acceptance (checks, proof selection, hooks, publishers, signing, release).",
            `If clear, record it: tools/promote.sh approve ${candidate} <your model and session> "<one line>". Otherwise fix it through a reviewed PR to main or report the finding. You did not write these changes.`,
          ].join("\n"),
          `Approve Life promotion ${candidate.slice(0, 9)}`
        );
        io.log(
          `awaiting approval of ${trust.length} verifier files for ${candidate.slice(0, 12)}`
        );
      }
      return save(io, { ...state, note: "awaiting approval" });
    }
    const made = io.gh([
      "api",
      "-X",
      "POST",
      `repos/${io.repository}/git/refs`,
      "-f",
      `ref=refs/heads/${state.branch}`,
      "-f",
      `sha=${candidate}`,
    ]);
    const dispatched =
      made.code === 0 &&
      io.gh([
        "workflow",
        "run",
        "portable.yml",
        "--ref",
        state.branch ?? "",
        "-f",
        "group=all",
      ]).code === 0;
    if (!dispatched) {
      return fail(
        io,
        state,
        "could not start the hosted run",
        made.stderr.trim()
      );
    }
    io.log(`dispatched ${state.branch} for ${candidate.slice(0, 12)}`);
    return save(io, {
      ...state,
      lastStart: io.now(),
      note: undefined,
      phase: "hosted",
    });
  }

  if (state.phase === "hosted") {
    const run = state.run ?? findRun(io, state);
    if (!run) {
      return io.now() - (state.lastStart ?? 0) > RUN_LOOKUP_MS
        ? fail(
            io,
            state,
            "the hosted run never appeared",
            `branch ${state.branch}`
          )
        : state;
    }
    state = save(io, { ...state, run });
    const runData = ghJson<RunRecord>(
      io,
      `repos/${io.repository}/actions/runs/${run}`
    );
    if (!runData || runData.status !== "completed") {
      return state;
    }
    const jobs =
      ghJson<{ jobs: JobRecord[] }>(
        io,
        `repos/${io.repository}/actions/runs/${run}/jobs?per_page=50`
      )?.jobs ?? [];
    const verdict = verifyRunOf(runData, jobs, {
      branch: state.branch ?? "",
      candidate: state.candidate ?? "",
      repository: io.repository,
    });
    mkdirSync(evidenceDir(io), { recursive: true });
    writeFileSync(
      join(evidenceDir(io), `${state.candidate}-run-${run}.json`),
      JSON.stringify({ jobs, run: runData, verdict }, null, 2)
    );
    if (verdict.problems.length > 0) {
      if (verdict.isRunnerFault && !state.rerun) {
        io.gh(["run", "rerun", String(run), "--failed"]);
        io.log(`runner fault on run ${run}: retrying the missing jobs once`);
        return save(io, { ...state, rerun: true });
      }
      return fail(
        io,
        state,
        verdict.problems.join("; "),
        `https://github.com/${io.repository}/actions/runs/${run}`
      );
    }
    deleteBranch(io, state.branch);
    state = save(io, { ...state, phase: "local" });
  }

  if (state.phase === "local") {
    const candidate = state.candidate ?? "";
    const local = io.localCheck(candidate, [...GROUPS]);
    const logPath = join(evidenceDir(io), `${candidate}-local.log`);
    mkdirSync(evidenceDir(io), { recursive: true });
    writeFileSync(logPath, local.log);
    if (!local.ok) {
      return fail(io, state, "local private checks failed", logPath);
    }
    const evidencePath = join(evidenceDir(io), `${candidate}.json`);
    writeFileSync(
      evidencePath,
      JSON.stringify({
        at: new Date(io.now()).toISOString(),
        base: state.base,
        candidate,
        local: logPath,
        run: state.run,
        verdict: "green",
      })
    );
    state = save(io, { ...state, lastGreen: candidate, phase: "publishing" });
    const pushed = io.publication([
      "promote",
      state.base ?? "",
      candidate,
      evidencePath,
    ]);
    io.log(
      `promote ${state.base?.slice(0, 12)}..${candidate.slice(0, 12)}: ${pushed.out.trim()}`
    );
    if (pushed.code !== 0) {
      const tipsAfter = fetchBoth(io);
      if (tipsAfter.production === state.base) {
        // Production moved or the publisher refused before writing: verify a fresh batch after folding.
        return save(io, { ...state, note: pushed.out.trim(), phase: "idle" });
      }
      return state;
    }
    return finishPromotion(io, state);
  }
  return state;
};

const finishPromotion = (io: Io, state: PromotionState): PromotionState => {
  const base = state.base ?? "";
  const head = state.candidate ?? "";
  io.log(
    `promoted ${base.slice(0, 12)}..${head.slice(0, 12)} (run ${state.run})`
  );
  return save(io, {
    failures: 0,
    lastGreen: head,
    lastPromoted: {
      at: new Date(io.now()).toISOString(),
      base,
      head,
      run: state.run ?? 0,
    },
    lastStart: state.lastStart,
    phase: "idle",
  });
};

const run = (
  cmd: string[],
  cwd = ROOT,
  env?: Record<string, string | undefined>
) => {
  const res = Bun.spawnSync(cmd, {
    cwd,
    env: env ?? process.env,
    stderr: "pipe",
    stdout: "pipe",
  });
  return {
    code: res.exitCode ?? 1,
    stderr: res.stderr.toString(),
    stdout: res.stdout.toString(),
  };
};

/** Real IO from the trusted main checkout this file runs in. */
const realIo = (): Io => {
  const git = (args: string[], cwd = ROOT) => {
    const res = run(["git", ...args], cwd);
    if (res.code !== 0) {
      throw new Error(`git ${args.join(" ")}: ${res.stderr.trim()}`);
    }
    return res.stdout.trim();
  };
  const common = git([
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  const logFile = join(common, "life-promotion.log");
  const log = (line: string) => {
    const stamped = `${new Date().toISOString()} ${line}`;
    appendFileSync(logFile, `${stamped}\n`);
    console.log(stamped);
  };
  return {
    agent: (brief, title) => {
      const command = process.env.LIFE_PROMOTION_AGENT;
      if (!command) {
        log(`no agent launcher configured; brief kept in the log: ${title}`);
        return "none";
      }
      const res = Bun.spawnSync(
        ["sh", "-c", command, "promotion-agent", title],
        { cwd: ROOT, stdin: Buffer.from(brief), stdout: "pipe" }
      );
      return res.stdout.toString().trim() || "started";
    },
    common,
    gh: (args) => run(["gh", ...args]),
    git,
    gitOk: (args) => run(["git", ...args]).code === 0,
    localCheck: (candidate, groups) => {
      const dir = join(common, "life-promotion", "candidate");
      run(["git", "worktree", "remove", "--force", dir]);
      rmSync(dir, { force: true, recursive: true });
      git(["worktree", "add", "--quiet", "--detach", dir, candidate]);
      // Candidate code never sees publisher credentials: no GitHub token, gh config, SSH agent or Git credential helper.
      const env: Record<string, string | undefined> = {
        ...process.env,
        GH_CONFIG_DIR: join(dir, ".build", "no-gh"),
        GH_TOKEN: undefined,
        GIT_ASKPASS: "/usr/bin/false",
        GIT_CONFIG_PARAMETERS: "'credential.helper='",
        GIT_TERMINAL_PROMPT: "0",
        GITHUB_TOKEN: undefined,
        LIFE_PROMOTION_GROUPS: groups.join(","),
        LIFE_PUSH_ATTEMPT: undefined,
        SSH_AUTH_SOCK: undefined,
      };
      try {
        const install = run(
          ["bun", "install", "--frozen-lockfile", "--ignore-scripts"],
          dir,
          env
        );
        const check =
          install.code === 0
            ? run(["bun", "scripts/gates/check.ts", "--promotion"], dir, env)
            : install;
        return {
          log: `${check.stdout}\n${check.stderr}`,
          ok: check.code === 0,
        };
      } finally {
        run(["git", "worktree", "remove", "--force", dir]);
      }
    },
    log,
    mail: (subject, text) => {
      const res = run([
        "sh",
        "-c",
        'tools/promote.sh mail "$1" "$2"',
        "mail",
        subject,
        text,
      ]);
      if (res.code !== 0) {
        log(`mail failed: ${subject}`);
      }
    },
    now: () => Date.now(),
    pushed: () => readPushed(ROOT),
    publication: (args) => {
      const res = run([
        "python3",
        join(ROOT, "scripts/doors/publication.py"),
        ...args,
      ]);
      return { code: res.code, out: `${res.stdout}${res.stderr}` };
    },
    repository:
      process.env.LIFE_PROMOTION_REPOSITORY ??
      run([
        "gh",
        "repo",
        "view",
        "--json",
        "nameWithOwner",
        "-q",
        ".nameWithOwner",
      ]).stdout.trim(),
  };
};

if (import.meta.main) {
  const { positionals, values } = parseScriptArgs({
    allowPositionals: true,
    options: { now: { type: "boolean" } },
    usage:
      "Usage: bun scripts/doors/promotion.ts tick [--now] | status | approve <sha> <reviewer> [note]",
  });
  const [command = "tick", ...rest] = positionals;
  if (command === "approve") {
    const common = run([
      "git",
      "rev-parse",
      "--path-format=absolute",
      "--git-common-dir",
    ]).stdout.trim();
    approve(common, rest[0] ?? "", rest[1] ?? "", rest.slice(2).join(" "));
  } else if (command === "status") {
    const common = run([
      "git",
      "rev-parse",
      "--path-format=absolute",
      "--git-common-dir",
    ]).stdout.trim();
    console.log(
      JSON.stringify(
        { paused: existsSync(pausedPath(common)), ...readState(common) },
        null,
        2
      )
    );
  } else if (command === "tick") {
    const status = run([
      "git",
      "status",
      "--porcelain",
      "--untracked-files=normal",
    ]).stdout.trim();
    if (status) {
      throw new Error(
        "The promoter runs only from a clean production checkout"
      );
    }
    tick(realIo(), { now: Boolean(values.now) });
  } else {
    throw new Error(`Unknown command ${command}`);
  }
}
