import { readFileSync, statSync } from "node:fs";
import { mkdir, readlink, symlink } from "node:fs/promises";
import { join, win32 } from "node:path";
import { cliEnv } from "../../../core/cli-env";
import { MIN, realTime } from "../../../core/clock";
import type { LinePage } from "../../../core/file-lines";
import { readLinePage, readLinesReverse } from "../../../core/file-lines";
import { firstFileOf, isMissing, isThere } from "../../../core/files";
import { HOME, MACHINE_DIR, WINDOWS } from "../../../core/platform";
import { firstLine } from "../../../core/proc";
import { codexExchangesOf } from "../../../core/session-exchanges";
import type { CodexResolveResult } from "../../../models/runtime-auth";
import {
  CODEX_HOME,
  readCodexBlock,
  resolveManagedCodex,
} from "../../../models/runtime-auth";
import type { Usage } from "../contract";
import type { SessionState } from "../host-sessions";
import { SEND_GUARD_HOOK } from "../send-guard";
import type { SessionRow } from "../session-runtime";
import type { TokenBreakdown } from "./codex-turn-watch";
import { codexTurnUsageOf, isSpent } from "./codex-turn-watch";

// Codex's host sessions: its sign-in, the trust its app server gives Life's hooks, and its rollouts (state, folder,
// exchanges). The runtime is `codex-app-runtime.ts`.

/** Where Codex's `hooks/list` keys the hooks of the session's flags (`-c hooks=...`). */
const SESSION_FLAGS = "/<session-flags>/";
// Codex resolves this synthetic path against C:\ on Windows, regardless of the installation drive.
const sessionFlagsRoot: string = WINDOWS
  ? win32.join("C:\\", SESSION_FLAGS)
  : SESSION_FLAGS;
export const CODEX_GUARD_KEY = `${sessionFlagsRoot}config.toml:pre_tool_use:0:0`;
const codexTrust = new Map<
  string,
  Promise<Record<string, { trusted_hash: string }>>
>();

/** `hooks/list`'s answer, as far as the guard reads it. */
interface HookList {
  result?: { data?: { hooks?: { currentHash?: string; key?: string }[] }[] };
}

/** The `-c hooks` TOML entry running `hook` on `event`. */
const codexHookOf = (
  event: string,
  hook: { command: string; matcher: string }
) =>
  `${event}=[{matcher=${JSON.stringify(hook.matcher)},hooks=[{type="command",command=${JSON.stringify(hook.command)}}]}]`;

/** The inner TOML body of Life's Codex hooks: the send guard's before a call, and after it (its act line and the outside-result notice, `send-guard-hook.ts`); shared by trust hashing and startup flags. */
export const codexHooksBody = () =>
  `${codexHookOf("PreToolUse", SEND_GUARD_HOOK)},${codexHookOf("PostToolUse", SEND_GUARD_HOOK)}`;

/** Codex's startup `-c hooks=...` TOML value for Life's hooks. */
const codexHooksToml = () => `{${codexHooksBody()}}`;

/**
 * The trust Codex needs to run Life's hooks, hooks of the session's flags: the hashes `program` gives them (`hooks/list`
 * of its app server), as `hooks.state`, checked at each start: asked again whenever the program changed (an update),
 * else from this process's last answer. Throws when it gives none for the guard: no agent runs unguarded.
 */
export function readCodexHooksTrust(program: string, env = cliEnv()) {
  const at = `${env.CODEX_HOME ?? ""}:${program}@${statSync(program, { throwIfNoEntry: false })?.mtimeMs}`;
  const asked = codexTrust.get(at);
  if (asked) {
    return asked;
  }
  const trust = (async () => {
    const line = await firstLine(
      [program, "app-server", "-c", `hooks=${codexHooksToml()}`],
      [
        {
          id: 1,
          method: "initialize",
          params: { clientInfo: { name: "life", version: "0" } },
        },
        { method: "initialized" },
        {
          id: 2,
          method: "hooks/list",
          params: { cwds: [env.HOME ?? env.USERPROFILE ?? HOME] },
        },
      ]
        .map((m) => `${JSON.stringify(m)}\n`)
        .join(""),
      (l) => l.includes('"id":2'),
      { env, timeout: 30_000 }
    );
    const list: HookList = JSON.parse(line ?? "{}");
    const hashes = Object.fromEntries(
      (list.result?.data ?? [])
        .flatMap((d) => d.hooks ?? [])
        .filter((h) => h.key?.startsWith(sessionFlagsRoot) && h.currentHash)
        .map((h) => [h.key, { trusted_hash: h.currentHash as string }])
    );
    if (!hashes[CODEX_GUARD_KEY]) {
      throw new Error(
        "Codex gave no hash for Life's send guard: no agent starts unguarded"
      );
    }
    return hashes;
  })();
  codexTrust.set(at, trust);
  trust.catch(() => codexTrust.delete(at));
  return trust;
}

/** How long a rollout's open turn counts as his running turn, written to or not. */
const OPEN_FOR = 10 * MIN;

/** Whether a rollout's last turn is open: `task_started` is the last of its turn events (a killed turn leaves one open). */
export const isRolloutTurnOpen = (newestFirst: Iterable<string>): boolean => {
  for (const line of newestFirst) {
    try {
      const event: { payload?: { type?: string } } = JSON.parse(line);
      const type = event.payload?.type;
      if (type === "task_started") {
        return true;
      }
      if (type === "task_complete" || type === "turn_aborted") {
        return false;
      }
    } catch {
      // Ignore torn records.
    }
  }
  return false;
};

/** Codex session `ref`'s rollout file, if Codex wrote one (`.zst` once Codex compressed it). */
function codexRolloutOf(ref: string, isOwn: boolean) {
  const sessions = join(isOwn ? join(HOME, ".codex") : CODEX_HOME, "sessions");
  return firstFileOf(`*/*/*/rollout-*-${ref}.jsonl{,.zst}`, sessions);
}

/** A rollout's lines, decompressed when Codex compressed it. */
const compressedLinesOf = (file: string): string[] => {
  const all = new TextDecoder()
    .decode(Bun.zstdDecompressSync(readFileSync(file)))
    .split("\n");
  all.pop();
  return all;
};

const newestFirstOf = (file: string): Iterable<string> =>
  file.endsWith(".zst")
    ? compressedLinesOf(file).reverse()
    : readLinesReverse(file);

/** Codex session `ref`'s exchanges (`codexExchangesOf`), none when it has no rollout. */
// biome-ignore lint/suspicious/useAwait: async, so a read that throws is a rejected read
export async function readCodexExchanges(
  ref: string,
  isOwn: boolean,
  page?: LinePage
) {
  const file = codexRolloutOf(ref, isOwn);
  if (file === undefined) {
    return [];
  }
  if (!file.endsWith(".zst")) {
    return codexExchangesOf(readLinePage(file, page));
  }
  // Compressed historical rollouts must decompress whole; only the selected page is parsed.
  const lines = compressedLinesOf(file);
  const from =
    page?.cursor ?? (page ? Math.max(0, lines.length - page.limit) : 0);
  return codexExchangesOf(
    lines.slice(from, page ? from + page.limit : undefined)
  );
}

/** `key` in camelCase: Codex's rollout writes snake_case. */
const camelKeyOf = (key: string): string =>
  key
    .split("_")
    .map((w, i) => (i > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join("");

/** `JSON.parse`'s reviver: every object's keys in camelCase (`camelKeyOf`). */
const camelCased = (_key: string, value: unknown): unknown =>
  value instanceof Object && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).map(([k, v]) => [camelKeyOf(k), v])
      )
    : value;

/** The thread's total at a rollout line (`token_count`), as `codexTurnUsageOf` reads it; none on any other line. */
const threadTotalOf = (
  l: string
): { at: number; total: TokenBreakdown } | undefined => {
  try {
    const e: {
      payload?: { info?: { totalTokenUsage?: TokenBreakdown } | null };
      timestamp?: string;
    } = JSON.parse(l, camelCased);
    const total = e.payload?.info?.totalTokenUsage;
    return total ? { at: Date.parse(e.timestamp ?? ""), total } : undefined;
  } catch {
    return undefined;
  }
};

/**
 * What Codex rollout lines (newest first) spent after `since` (ISO; empty: from its start): the thread's last total less its
 * last total at or before `since` (`codexTurnUsageOf`); none when nothing was spent.
 */
export const codexSpentSinceOf = (
  newestFirst: Iterable<string>,
  since: string
): Usage | undefined => {
  const sinceMs = since ? Date.parse(since) : Number.NEGATIVE_INFINITY;
  const totals = Iterator.from(newestFirst)
    .map(threadTotalOf)
    .filter((t) => t !== undefined);
  try {
    const last = totals.next().value;
    if (!(last && last.at > sinceMs)) {
      return undefined;
    }
    const before = since ? totals.find((t) => t.at <= sinceMs) : undefined;
    const u = codexTurnUsageOf(last.total, before?.total ?? {});
    return u && isSpent(u) ? u : undefined;
  } finally {
    totals.return?.();
  }
};

/** What Codex session `ref` spent after `since`, as its rollout holds it (`codexSpentSinceOf`); none without one. */
export const readCodexSpentSince = (
  ref: string,
  since: string,
  isOwn: boolean
): Usage | undefined => {
  const file = codexRolloutOf(ref, isOwn);
  return file === undefined
    ? undefined
    : codexSpentSinceOf(newestFirstOf(file), since);
};

/**
 * Whether Codex session `ref` is running his turn (rollout's last turn open and written within `OPEN_FOR`), idle on
 * disk, or gone.
 */
// biome-ignore lint/suspicious/useAwait: async, so a read that throws is a rejected state
export async function readCodexSessionState(
  ref: string,
  isOwn: boolean
): Promise<SessionState> {
  const file = codexRolloutOf(ref, isOwn);
  if (file === undefined) {
    return "gone";
  }
  try {
    if (realTime() - statSync(file).mtimeMs >= OPEN_FOR) {
      return "idle";
    }
    return isRolloutTurnOpen(newestFirstOf(file)) ? "running" : "idle";
  } catch (e) {
    if (isMissing(e)) {
      return "idle";
    }
    throw e;
  }
}

/** A separate config root for Ask Life. Link the existing login and rollout tree so refreshes and old sessions stay visible. */
const linkedCodexHome: (
  source?: string,
  home?: string,
  isFullMain?: boolean
) => Promise<string> = async (
  source = join(HOME, ".codex"),
  home = join(MACHINE_DIR, "codex-main-linked"),
  isFullMain = false
): Promise<string> => {
  // Link before Codex can create a private skills folder, even on the first run.
  // The shared full pool gets a distinct home so existing local skills are untouched.
  await mkdir(join(source, "sessions"), { mode: 0o700, recursive: true });
  if (isFullMain) {
    await mkdir(join(source, "skills"), { mode: 0o700, recursive: true });
  }
  await mkdir(home, { mode: 0o700, recursive: true });
  await Promise.all(
    [
      "auth.json",
      "sessions",
      ...(isFullMain ? ["AGENTS.md", "AGENTS.override.md", "skills"] : []),
    ].map(async (name) => {
      const target = join(source, name);
      if (name !== "auth.json" && !isThere(target)) {
        return;
      }
      const link = join(home, name);
      try {
        await symlink(
          target,
          link,
          name === "sessions" || name === "skills" ? "dir" : "file"
        );
      } catch (error) {
        if (
          !(
            error instanceof Error &&
            "code" in error &&
            error.code === "EEXIST"
          ) ||
          (await readlink(link)) !== target
        ) {
          throw error;
        }
      }
    })
  );
  return home;
};

/** Full main alone sees native instructions and skills. Never link config.toml. */
export const mainCodexHome: (
  source?: string,
  home?: string
) => Promise<string> = (source?: string, home?: string): Promise<string> =>
  linkedCodexHome(source, home, true);

/**
 * Read-only turns' config root (`AgentPower` `reads`): its login and rollout tree linked as Ask Life's are, and none of
 * his `~/.codex` config, so his MCP servers, plugins and instructions never merge into a reader thread.
 */
export const readerCodexHome = (
  source?: string,
  home = join(MACHINE_DIR, "codex-reader")
): Promise<string> => linkedCodexHome(source, home);

const requireResolvedCodex = async (
  resolveBinary: () => Promise<CodexResolveResult>
): Promise<string> => {
  const resolved = await resolveBinary();
  if (!resolved.ok) {
    const err = new Error(resolved.message);
    err.name = resolved.kind;
    throw err;
  }
  return resolved.binary.stagedPath;
};

/** Resolves the Codex CLI path for an agent-service runtime (test injection or managed Codex in production). */
export const resolveCodexRuntimeProgram = async (
  readProgramFn?: (name: string) => string,
  resolveBinary?: () => Promise<CodexResolveResult>
): Promise<string> => {
  if (resolveBinary !== undefined) {
    return await requireResolvedCodex(resolveBinary);
  }
  if (readProgramFn !== undefined) {
    return readProgramFn("codex");
  }
  return await requireResolvedCodex(resolveManagedCodex);
};

/** Non-owner Windows sandbox flag confining Codex runs to the unelevated workspace sandbox. */
export const codexWindowsSandboxArgsOf = (isWindows = WINDOWS): string[] =>
  isWindows ? ["-c", 'windows.sandbox="unelevated"'] : [];

/** Reads the Codex agent-service block using an injected test binary/resolver or managed Codex in production. */
export const readCodexSessionBlock = async (
  isOwn: boolean,
  program?: string,
  probeWithin?: number,
  resolveBinary?: () => Promise<CodexResolveResult>
): Promise<string | undefined> => {
  if (resolveBinary === undefined && program !== undefined) {
    return await readCodexBlock(program, isOwn, probeWithin);
  }
  const resolved = await (resolveBinary ?? resolveManagedCodex)();
  if (!resolved.ok) {
    return `${resolved.kind}: ${resolved.message}`;
  }
  return await readCodexBlock(resolved.binary.stagedPath, isOwn, probeWithin);
};

/** Codex's host row (`SessionRow`). */
export const codexSessionRow = (
  isOwn: boolean,
  program?: string,
  probeWithin?: number,
  resolveBinary?: () => Promise<CodexResolveResult>
): SessionRow => ({
  block: () =>
    readCodexSessionBlock(isOwn, program, probeWithin, resolveBinary),
  canCompact: true,
  link: (ref) => `codex://threads/${ref}`,
  readExchanges: (ref, page) => readCodexExchanges(ref, isOwn, page),
  readSessionState: (ref) => readCodexSessionState(ref, isOwn),
  readSpentSince: (ref, since) => readCodexSpentSince(ref, since, isOwn),
});
