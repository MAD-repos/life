import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { AGENT_SERVICE_ID } from "../../../core/life-names";
import { HOME, WINDOWS } from "../../../core/platform";
import { firstLine } from "../../../core/proc";
import { writePrivate } from "../../../core/secret";
import { isObject } from "../../../core/settings";
import { UNDER_AGENT_ENV } from "../../../core/write-allowlists";
import { READS_SERVER } from "../contract";
import { SEND_GUARD_HOOK } from "../send-guard";

// The Codex home of Life's embedded T3 Codex instance (`CODEX_HOME` of the app server T3 runs): his own Codex on full
// asks (his decision of 17 Dec 2026), less what Life keeps out. It links his login (`auth.json`, so a refreshed token is
// his one token) and his skills folder (a skill installed in a full ask persists as his), and Life writes its own
// `config.toml` and `AGENTS.md` (`writeCodexHome`): his MCP servers and skill switches, with their restrictions and
// credentials, but never a server named as one of Life's two (`agent_service`, `life_connector`) or his personal `life`
// entry, nor one at that entry's address; his own instructions, never an agent's brief; and none of his hooks,
// plugins, account apps or Codex memories. SECURITY.md, "Agents", says what such a server can see.

/**
 * T3's own servers in every session it runs (`t3-code`, and `t3-code-direct` for `delegate_task` and `t3_thread_wait`):
 * launching, steering, waiting on and reading other threads, worktrees, pull requests. Life's agents get none of them:
 * work goes on only through Life (`forward_owner_ask_to_agent`, an assignment), never a thread of the agent's own.
 * T3 sets their address per thread on Codex's session layer, which keeps this file's `enabled = false`. Codex refuses
 * the whole file for a server with no transport, so each gets a loopback address it never calls (it is off) until T3's.
 */
export const T3_OWN_SERVERS = ["t3-code", "t3-code-direct"] as const;
export const T3_OWN_SERVER_OFF = {
  enabled: false,
  url: "http://127.0.0.1:1/t3-off",
} as const;

/** The names Life's own servers take in a session, never his. */
const RESERVED = new Set<string>([
  "life",
  AGENT_SERVICE_ID,
  READS_SERVER,
  ...T3_OWN_SERVERS,
]);

/** His MCP servers and skill switches, from his `config.toml` in `source`; none when it is missing or unreadable. */
export function readOwnerCodexTools(source: string): {
  servers: Record<string, unknown>;
  skills?: Record<string, unknown>;
} {
  let config: unknown;
  try {
    config = Bun.TOML.parse(readFileSync(join(source, "config.toml"), "utf8"));
  } catch {
    // Missing is normal; an error message may quote a secret, so none is kept.
    return { servers: {} };
  }
  if (!isObject(config)) {
    return { servers: {} };
  }
  const servers = isObject(config.mcp_servers) ? config.mcp_servers : {};
  const ownerUrl = isObject(servers.life) ? servers.life.url : undefined;
  return {
    servers: Object.fromEntries(
      Object.entries(servers).filter(
        ([name, value]) =>
          !RESERVED.has(name.toLowerCase()) &&
          isObject(value) &&
          (typeof value.command === "string" ||
            typeof value.url === "string") &&
          !(ownerUrl !== undefined && value.url === ownerUrl)
      )
    ),
    ...(isObject(config.skills) ? { skills: config.skills } : {}),
  };
}

/** A TOML value of `v` (strings, numbers, booleans, arrays and tables), for Life's own `config.toml`. Pure. */
export function tomlOf(v: unknown): string {
  if (typeof v === "string") {
    return JSON.stringify(v);
  }
  if (typeof v === "number" || typeof v === "boolean") {
    return String(v);
  }
  if (Array.isArray(v)) {
    return `[${v.map(tomlOf).join(", ")}]`;
  }
  if (isObject(v)) {
    return `{ ${Object.entries(v)
      .map(([k, x]) => `${JSON.stringify(k)} = ${tomlOf(x)}`)
      .join(", ")} }`;
  }
  return '""';
}

/**
 * Life's `config.toml` for the home: his servers and skill switches; T3's own servers, Codex's subagents, his plugins,
 * apps and memories off. Pure. His
 * servers and skills are top-level keys, so they come before the first table header: after `[features]` they would be
 * its keys, and Codex refuses the whole file (then the guard's trust check, and every ask, fails).
 */
export function codexConfigOf(tools: ReturnType<typeof readOwnerCodexTools>) {
  return [
    "# Written by Life for its embedded T3 Codex: replaced at each launch.",
    ...Object.entries(tools.servers).map(
      ([name, server]) =>
        `mcp_servers.${JSON.stringify(name)} = ${tomlOf(server)}`
    ),
    ...T3_OWN_SERVERS.map(
      (name) =>
        `mcp_servers.${JSON.stringify(name)} = ${tomlOf(T3_OWN_SERVER_OFF)}`
    ),
    ...(tools.skills ? [`skills = ${tomlOf(tools.skills)}`] : []),
    // The agents' mark in every shell Codex runs, whatever its inherit policy (the instance's environment holds it too).
    `shell_environment_policy.set.${UNDER_AGENT_ENV} = "1"`,
    "",
    "[features]",
    "apps = false",
    "memories = false",
    "plugins = false",
    "",
    // Codex's own subagents (`spawn_agent`, `followup_task`, `wait_agent`: its collaboration tools) stay off too: the
    // model catalog turns them on whatever the `multi_agent` features say, and this alone removes them.
    "[agents]",
    "enabled = false",
    "",
  ].join("\n");
}

/**
 * The home's `AGENTS.md`: his own instructions (his `AGENTS.md`) alone, the one thing every agent on the instance shares.
 * Never an agent's brief: Codex reads this file again as each turn loads its thread, so a brief written here by one turn
 * reached another agent's running thread (`plan/2026-12-18-finish-t3.md` §1). Each agent's own instructions go to its
 * thread alone, through the embedded T3's host channel (`T3Client.setInstructions`). Pure.
 */
export const codexInstructionsOf = (his: string | undefined) =>
  his?.trim() ? `# Personal Codex instructions\n\n${his.trim()}\n` : "";

/**
 * Links `at` to his `target` once (an existing `at` stays; no `target`, nothing). Windows makes a symlink only in
 * Developer Mode, so there a folder is a junction and a file a hard link: like the Mac's symlink until the runtime
 * replaces the file (Codex saves `auth.json` by rename).
 */
export const linkOnce = (target: string, at: string, windows = WINDOWS) => {
  if (!existsSync(target)) {
    return;
  }
  try {
    lstatSync(at);
    return;
  } catch {
    // Not linked yet.
  }
  if (!windows) {
    symlinkSync(target, at);
  } else if (statSync(target).isDirectory()) {
    symlinkSync(target, at, "junction");
  } else {
    linkSync(target, at);
  }
};

/**
 * Prepares `home` from his Codex home `source` (`~/.codex`): his login linked, Life's config written; and on his own
 * Life (`isHis`) his skills linked and his servers kept. A second Life's agents get his login alone (`SECURITY.md`).
 */
export function writeCodexHome(
  home: string,
  source = join(HOME, ".codex"),
  isHis = true
) {
  mkdirSync(home, { mode: 0o700, recursive: true });
  linkOnce(join(source, "auth.json"), join(home, "auth.json"));
  if (isHis) {
    mkdirSync(join(source, "skills"), { recursive: true });
    linkOnce(join(source, "skills"), join(home, "skills"));
  }
  writePrivate(
    join(home, "config.toml"),
    codexConfigOf(isHis ? readOwnerCodexTools(source) : { servers: {} })
  );
  let his: string | undefined;
  try {
    his = isHis ? readFileSync(join(source, "AGENTS.md"), "utf8") : undefined;
  } catch {
    his = undefined;
  }
  writePrivate(join(home, "AGENTS.md"), codexInstructionsOf(his));
}

/** Where Codex's `hooks/list` keys the hooks of the session's flags (`-c hooks=...`). */
const SESSION_FLAGS = "/<session-flags>/";
/** Codex's `hooks/list` answer, as far as Life reads it. */
const HOOKS_LIST = z.object({
  result: z
    .object({
      data: z
        .array(
          z.object({
            hooks: z
              .array(
                z.object({
                  currentHash: z.string().optional(),
                  key: z.string().optional(),
                })
              )
              .optional(),
          })
        )
        .optional(),
    })
    .optional(),
});
const GUARD_KEY = `${SESSION_FLAGS}config.toml:pre_tool_use:0:0`;

/** The `-c hooks` TOML entry running `hook` on `event`. Pure. */
const codexHookOf = (
  event: string,
  hook: { command: string; matcher: string; onFailure?: string }
) =>
  `${event}=[{matcher=${JSON.stringify(hook.matcher)},hooks=[{type="command",command=${JSON.stringify(hook.command)}${hook.onFailure ? `,onFailure=${JSON.stringify(hook.onFailure)}` : ""}}]}]`;

/** Life's hooks as Codex's `hooks` value: the send guard before every call, its act line and notice after, and their trust. Pure. */
export const codexHooksToml = (
  trust?: Record<string, { trusted_hash: string }>
) =>
  `{${codexHookOf("PreToolUse", SEND_GUARD_HOOK)},${codexHookOf("PostToolUse", SEND_GUARD_HOOK)}${trust ? `,state=${tomlOf(trust)}` : ""}}`;

/**
 * The trust Codex needs to run Life's hooks (`hooks.state`): the hashes `binary` gives them under `home`, asked of its
 * app server (`hooks/list`). Throws when it gives none for the guard: no agent runs unguarded.
 */
export async function readCodexHooksTrust(binary: string, home: string) {
  const line = await firstLine(
    [binary, "app-server", "-c", `hooks=${codexHooksToml()}`],
    [
      {
        id: 1,
        method: "initialize",
        params: { clientInfo: { name: "life", version: "0" } },
      },
      { method: "initialized" },
      { id: 2, method: "hooks/list", params: { cwds: [home] } },
    ]
      .map((m) => `${JSON.stringify(m)}\n`)
      .join(""),
    (l) => l.includes('"id":2'),
    {
      env: {
        CODEX_HOME: home,
        HOME,
        PATH: process.env.PATH ?? "/usr/bin:/bin",
      },
      timeout: 30_000,
    }
  );
  const list = HOOKS_LIST.safeParse(JSON.parse(line ?? "{}"));
  const hashes = Object.fromEntries(
    (list.success ? (list.data.result?.data ?? []) : [])
      .flatMap((d) => d.hooks ?? [])
      .flatMap((h) =>
        h.key !== undefined &&
        h.currentHash !== undefined &&
        h.key.startsWith(SESSION_FLAGS)
          ? [[h.key, { trusted_hash: h.currentHash }]]
          : []
      )
  );
  if (!hashes[GUARD_KEY]) {
    throw new Error(
      "Codex gave no hash for Life's send guard: no agent starts unguarded"
    );
  }
  return hashes;
}

/** Codex's launch arguments carrying Life's hooks and their trust (T3's `launchArgs`, tokenized like a shell's: single quotes keep it whole). Pure. */
export const codexHookArgsOf = (
  trust: Record<string, { trusted_hash: string }>
) => `-c 'hooks=${codexHooksToml(trust)}'`;
