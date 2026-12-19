import { mkdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { AGENT_SERVICE_ID } from "../../../core/life-names";
import { HOME, WINDOWS } from "../../../core/platform";
import { writePrivate } from "../../../core/secret";
import { isObject } from "../../../core/settings";
import { UNDER_AGENT } from "../../../core/write-allowlists";
import { READS_SERVER } from "../contract";
import { SEND_GUARD_HOOK, windowsGuardArgsOf } from "../send-guard";
import { linkOnce, T3_OWN_SERVERS } from "./t3-codex-home";

// Life's Claude Code instance on the embedded T3 (T3's `claudeAgent` driver, `ClaudeSettings` at the pin): his Claude
// Code on the login folder he chose (`agentService.claudeLogin`, T3's `homePath`, its `CLAUDE_CONFIG_DIR`; none, Claude
// Code's default login), reading none of his Claude settings files, so none of his hooks, plugins, permissions,
// `apiKeyHelper` or endpoint (`--setting-sources=`, the old main session's rule since 6 Dec 2026: his plugins' hooks cost
// ~18 s a fresh session and rewrote Life's results). On his own Life it carries, as Life's Codex does (the owner's
// ruling of 18 Dec 2026, "Yes, like Codex"; `t3-codex-home.ts`): his instruction file (his `CLAUDE.md`, its `@` imports
// read in, `--append-system-prompt-file`; never an agent's brief), his skills (his `skills` folder, linked
// into a plugin folder of Life's own holding nothing else, `--plugin-dir`, so they show as `personal:<skill>`), and his
// user-scope MCP servers (his `.claude.json`'s `mcpServers`, not a settings file: written to a private file of Life's,
// `--mcp-config`, never a server named as one of Life's or T3's, nor his personal `life` entry or one at its address;
// `--strict-mcp-config` keeps every other MCP server out). A second Life's agents get none of them and no slash command
// (`--disable-slash-commands`); his own words may run his skills and Claude Code's built-in commands, as in his own
// sessions. Life's send guard runs as its `PreToolUse` and `PostToolUse` command hooks, in the flag settings T3 hands
// the Claude Agent SDK (`--settings`, above every file source; `disableAllHooks` held false), on every tool, his
// servers' too. The same settings deny T3's own servers (`t3-code` and `t3-code-direct`, `T3_OWN_SERVERS`, which T3
// gives every session it runs, no switch at the pin; the send guard refuses their tools too): through it an agent could
// launch threads, delegate, schedule or change T3's servers, work Life never authorized (a deny rule holds under
// bypassed permissions). Its environment turns off the connectors of his claude.ai account
// (`ENABLE_CLAUDEAI_MCP_SERVERS`, found outside every settings file) and the IDE it would join
// (`CLAUDE_CODE_AUTO_CONNECT_IDE`). T3's adapter still reads his settings files each turn for tool search and whether
// bypassed permissions are allowed (SECURITY.md, "Agents", says what such a session can see).

/** T3's provider instance id for Life's Claude Code (its default instance's, kept off by `T3_SETTINGS_LIFE_HOLDS` until Life turns it on). */
export const CLAUDE_INSTANCE = "claudeAgent";

/** Claude Code's flag settings: Life's hooks (the send guard before every call, its act line and notice after) and T3's own server denied. Pure. */
export const claudeFlagSettingsOf = () => {
  const guard = [
    {
      hooks: [
        // On Windows, powershell.exe started directly: no shell between to misread it or lose its exit code.
        WINDOWS
          ? {
              args: windowsGuardArgsOf(),
              command: "powershell.exe",
              onFailure: "block",
              type: "command",
            }
          : { command: SEND_GUARD_HOOK.command, type: "command" },
      ],
      matcher: SEND_GUARD_HOOK.matcher,
    },
  ];
  return {
    disableAllHooks: false,
    hooks: { PostToolUse: guard, PreToolUse: guard },
    permissions: { deny: T3_OWN_SERVERS.map((server) => `mcp__${server}`) },
  };
};

/** What Life's Claude sessions run with beside their tools' environment: none of his claude.ai connectors, no IDE. */
export const CLAUDE_HELD_ENV: Readonly<Record<string, string>> = {
  CLAUDE_CODE_AUTO_CONNECT_IDE: "0",
  ENABLE_CLAUDEAI_MCP_SERVERS: "false",
};

/** Single-quoted for T3's launch-argument tokenizer (`tokenizeCliArgs` at the pin); a value holding a single quote is refused. Pure. */
const quoted = (value: string) => {
  if (value.includes("'")) {
    throw new Error(`a launch argument can't hold a single quote: ${value}`);
  }
  return `'${value}'`;
};

/** Life's rules file in its Claude folder `home`: his own instructions alone (`claudeInstructionsOf`). */
export const claudeRulesFileOf = (home: string) => join(home, "rules.md");
/** Life's plugin folder in `home` holding his skills, and nothing else. */
const personalPluginOf = (home: string) => join(home, "personal");
/** Life's file in `home` naming his MCP servers. */
const personalServersOf = (home: string) => join(home, "mcp.json");

/**
 * Claude Code's launch arguments on T3 for Life's Claude folder `home`: the flags valued first, the bare ones last; on
 * his own Life (`isHis`) his skills' plugin and his servers' file, and slash commands left on for his skills. Pure.
 */
export const claudeLaunchArgsOf = (home: string, isHis = false) =>
  [
    "--setting-sources=",
    `--append-system-prompt-file ${quoted(claudeRulesFileOf(home))}`,
    `--settings ${quoted(JSON.stringify(claudeFlagSettingsOf()))}`,
    ...(isHis
      ? [
          `--plugin-dir ${quoted(personalPluginOf(home))}`,
          `--mcp-config ${quoted(personalServersOf(home))}`,
        ]
      : []),
    "--strict-mcp-config",
    ...(isHis ? [] : ["--disable-slash-commands"]),
  ].join(" ");

/** His Claude folder: the login folder he chose, else Claude Code's default (`~/.claude`). */
const claudeUserDirOf = (loginDir: string | undefined) =>
  loginDir ?? join(HOME, ".claude");

/** The names Life's and T3's own servers take in a session, never his. */
const RESERVED = new Set<string>([
  "life",
  AGENT_SERVICE_ID,
  READS_SERVER,
  ...T3_OWN_SERVERS,
]);

/** His user-scope MCP servers from his Claude state file (`.claude.json` beside his login, or in his home for the default login); none when unreadable. */
export function readOwnerClaudeServers(
  loginDir: string | undefined
): Record<string, unknown> {
  let state: unknown;
  try {
    state = JSON.parse(
      readFileSync(
        loginDir === undefined
          ? join(HOME, ".claude.json")
          : join(loginDir, ".claude.json"),
        "utf8"
      )
    );
  } catch {
    // Missing is normal; an error message may quote a secret, so none is kept.
    return {};
  }
  const servers =
    isObject(state) && isObject(state.mcpServers) ? state.mcpServers : {};
  const ownerUrl = isObject(servers.life) ? servers.life.url : undefined;
  return Object.fromEntries(
    Object.entries(servers).filter(
      ([name, value]) =>
        !RESERVED.has(name.toLowerCase()) &&
        isObject(value) &&
        (typeof value.command === "string" || typeof value.url === "string") &&
        !(ownerUrl !== undefined && value.url === ownerUrl)
    )
  );
}

/**
 * Prepares Life's Claude folder `home`: its rules file (his instructions on his own Life, else empty); on his own Life
 * (`isHis`) his skills linked into Life's plugin folder and his servers written to Life's file; a second Life's agents
 * get none of them (`SECURITY.md`).
 */
export function writeClaudeHome(
  home: string,
  loginDir: string | undefined,
  isHis = true
) {
  mkdirSync(home, { mode: 0o700, recursive: true });
  writePrivate(
    claudeRulesFileOf(home),
    claudeInstructionsOf(
      isHis ? readOwnerClaudeInstructions(loginDir) : undefined
    )
  );
  if (!isHis) {
    return;
  }
  const plugin = personalPluginOf(home);
  mkdirSync(join(plugin, ".claude-plugin"), { recursive: true });
  writePrivate(
    join(plugin, ".claude-plugin", "plugin.json"),
    `${JSON.stringify({ name: "personal" })}\n`
  );
  linkOnce(join(claudeUserDirOf(loginDir), "skills"), join(plugin, "skills"));
  writePrivate(
    personalServersOf(home),
    `${JSON.stringify({ mcpServers: readOwnerClaudeServers(loginDir) })}\n`
  );
}

/** How deep `@` imports are read in, as Claude Code reads them. */
const IMPORT_DEPTH = 5;
/** A whole-line `@` import of an absolute, home or relative path (`@/a/b.md`, `@~/a.md`, `@./a.md`). */
const IMPORT_LINE = /^@((?:~|\.{1,2})?\/\S+)$/u;

/** `text` of `file` with its whole-line `@` imports read in (`depth` more levels, each file once); an unreadable one stays as written. */
function readImports(
  text: string,
  file: string,
  depth: number,
  seen: Set<string>
): string {
  return text
    .split("\n")
    .map((line) => {
      const path = IMPORT_LINE.exec(line.trim())?.[1];
      if (path === undefined || depth === 0) {
        return line;
      }
      const target = path.startsWith("~/")
        ? join(HOME, path.slice(2))
        : isAbsolute(path)
          ? path
          : join(dirname(file), path);
      if (seen.has(target)) {
        return "";
      }
      try {
        const read = readFileSync(target, "utf8").replace(/\n$/u, "");
        return readImports(read, target, depth - 1, new Set([...seen, target]));
      } catch {
        return line;
      }
    })
    .join("\n");
}

/** His Claude instruction file (`CLAUDE.md` in his Claude folder), its imports read in; none when missing. */
export function readOwnerClaudeInstructions(
  loginDir: string | undefined
): string | undefined {
  const file = join(claudeUserDirOf(loginDir), "CLAUDE.md");
  try {
    return readImports(
      readFileSync(file, "utf8"),
      file,
      IMPORT_DEPTH,
      new Set([file])
    );
  } catch {
    return undefined;
  }
}

/**
 * Life's rules file (`--append-system-prompt-file`): his own instructions alone, the one thing every agent on the
 * instance shares, read again as each session loads. Never an agent's brief: each agent's own instructions go to its
 * thread alone through the embedded T3's host channel (`T3Client.setInstructions`), which T3 puts before this file's
 * text (`plan/2026-12-18-finish-t3.md` §1). Pure.
 */
export const claudeInstructionsOf = (his: string | undefined) =>
  his?.trim() ? `# Personal Claude instructions\n\n${his.trim()}\n` : "";

/** T3's Claude instance (`ProviderInstanceConfig`): his Claude Code, its login folder, Life's launch arguments, and the environment its tools and hooks run in, the agents' mark always (`UNDER_AGENT`). Pure. */
export function claudeInstanceOf(o: {
  binary: string;
  env: Record<string, string>;
  launchArgs: string;
  loginDir: string | undefined;
}) {
  return {
    config: {
      binaryPath: o.binary,
      homePath: o.loginDir ?? "",
      launchArgs: o.launchArgs,
    },
    driver: CLAUDE_INSTANCE,
    enabled: true,
    environment: Object.entries({
      ...o.env,
      ...CLAUDE_HELD_ENV,
      ...UNDER_AGENT,
    }).map(([name, value]) => ({
      name,
      sensitive: false,
      value,
    })),
  };
}
