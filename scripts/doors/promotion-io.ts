// The promoter's real IO, from the trusted production checkout it runs in: git, gh, the publisher, the local private
// check on a detached candidate worktree, the repair agent launcher and mail.
import { appendFile, rm } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { execSyncResult } from "../shared/script-cli";
import { readPushed } from "./merge-trace";

const ROOT = join(import.meta.dir, "../..");

/** Everything the promoter does outside its own state files. Tests pass a fake. */
interface Io {
  agent: (brief: string, title: string) => Promise<string>;
  common: string;
  gh: (args: string[]) => { code: number; stdout: string; stderr: string };
  git: (args: string[], cwd?: string) => string;
  gitOk: (args: string[]) => boolean;
  localCheck: (
    candidate: string,
    groups: string[]
  ) => Promise<{ isPassed: boolean; log: string }>;
  log: (line: string) => Promise<void>;
  mail: (subject: string, text: string) => Promise<void>;
  now: () => number;
  publication: (args: string[]) => { code: number; out: string };
  pushed: () => Set<string>;
  repository: string;
}

type Env = Record<string, string | undefined>;

const commandOf = (
  cmd: string[],
  cwd: string = ROOT,
  env?: Env
): { code: number; stderr: string; stdout: string } =>
  execSyncResult(cmd, { cwd, env });

const gitIn = (args: string[], cwd: string = ROOT): string => {
  const res = commandOf(["git", ...args], cwd);
  if (res.code !== 0) {
    throw new Error(`git ${args.join(" ")}: ${res.stderr.trim()}`);
  }
  return res.stdout.trim();
};

/** Candidate code never sees publisher credentials: no GitHub token, gh config, SSH agent or Git credential helper. */
const candidateEnvOf = (dir: string, groups: string[]): Env => ({
  ...Bun.env,
  ...Object.fromEntries<string | undefined>([
    ["GH_CONFIG_DIR", join(dir, ".build", "no-gh")],
    ["GH_TOKEN", undefined],
    ["GIT_ASKPASS", "/usr/bin/false"],
    ["GIT_CONFIG_PARAMETERS", "'credential.helper='"],
    ["GIT_TERMINAL_PROMPT", "0"],
    ["GITHUB_TOKEN", undefined],
    ["LIFE_PROMOTION_GROUPS", groups.join(",")],
    ["LIFE_PUSH_ATTEMPT", undefined],
    ["SSH_AUTH_SOCK", undefined],
  ]),
});

/** Runs the candidate's own full check, less the verified hosted groups, in a fresh detached worktree. */
const localCheckIn =
  (common: string) =>
  async (
    candidate: string,
    groups: string[]
  ): Promise<{ isPassed: boolean; log: string }> => {
    const dir = join(common, "life-promotion", "candidate");
    commandOf(["git", "worktree", "remove", "--force", dir]);
    await rm(dir, { force: true, recursive: true });
    gitIn(["worktree", "add", "--quiet", "--detach", dir, candidate]);
    const env = candidateEnvOf(dir, groups);
    try {
      const install = commandOf(
        ["bun", "install", "--frozen-lockfile", "--ignore-scripts"],
        dir,
        env
      );
      const check =
        install.code === 0
          ? commandOf(
              ["bun", "scripts/gates/check.ts", "--promotion"],
              dir,
              env
            )
          : install;
      return {
        isPassed: check.code === 0,
        log: `${check.stdout}\n${check.stderr}`,
      };
    } finally {
      commandOf(["git", "worktree", "remove", "--force", dir]);
    }
  };

const loggerOf =
  (common: string) =>
  async (line: string): Promise<void> => {
    const stamped = `${new Date().toISOString()} ${line}`;
    await appendFile(join(common, "life-promotion.log"), `${stamped}\n`);
    process.stdout.write(`${stamped}\n`);
  };

const agentOf =
  (log: (line: string) => Promise<void>) =>
  async (brief: string, title: string): Promise<string> => {
    const command = Bun.env.LIFE_PROMOTION_AGENT;
    if (command === undefined || command === "") {
      await log(
        `no agent launcher configured; brief kept in the log: ${title}`
      );
      return "none";
    }
    const res = execSyncResult(
      ["sh", "-c", command, "promotion-agent", title],
      { cwd: ROOT, stdin: brief }
    );
    return res.stdout.trim() || "started";
  };

const mailOf =
  (log: (line: string) => Promise<void>) =>
  async (subject: string, text: string): Promise<void> => {
    const res = commandOf([
      "sh",
      "-c",
      'tools/promote.sh mail "$1" "$2"',
      "mail",
      subject,
      text,
    ]);
    if (res.code !== 0) {
      await log(`mail failed: ${subject}`);
    }
  };

const readRepositoryName = (): string =>
  Bun.env.LIFE_PROMOTION_REPOSITORY ??
  commandOf([
    "gh",
    "repo",
    "view",
    "--json",
    "nameWithOwner",
    "-q",
    ".nameWithOwner",
  ]).stdout.trim();

/** Real IO from the trusted checkout this file runs in. */
const realIo = (): Io => {
  const common = gitIn([
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  const log = loggerOf(common);
  return {
    agent: agentOf(log),
    common,
    gh: (args: string[]) => commandOf(["gh", ...args]),
    git: gitIn,
    gitOk: (args: string[]): boolean => commandOf(["git", ...args]).code === 0,
    localCheck: localCheckIn(common),
    log,
    mail: mailOf(log),
    now: (): number => Date.now(),
    publication: (args: string[]): { code: number; out: string } => {
      const res = commandOf([
        "python3",
        join(ROOT, "scripts/doors/publication.py"),
        ...args,
      ]);
      return { code: res.code, out: `${res.stdout}${res.stderr}` };
    },
    pushed: (): Set<string> => readPushed(ROOT),
    repository: readRepositoryName(),
  };
};

export type { Io };
export { commandOf, realIo };
