import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { writePrivate } from "../../../core/secret";
import { SEND_GUARD_HOOK } from "../send-guard";
import { T3_OWN_SERVERS } from "./t3-codex-home";

// Life's Claude Code instance on the embedded T3 (T3's `claudeAgent` driver, `ClaudeSettings` at the pin): his Claude
// Code on the login folder he chose (`agentService.claudeLogin`, T3's `homePath`, its `CLAUDE_CONFIG_DIR`; none, Claude
// Code's default login), reading none of his Claude settings, so none of his hooks, plugins, permissions or
// instruction files (`--setting-sources=`, the old main session's rule since 6 Dec 2026: his plugins' hooks cost ~18 s a
// fresh session and rewrote Life's results), and none of his MCP servers (`--strict-mcp-config`: his personal `life`
// entry holds his own key). Life's send guard runs as its `PreToolUse` and `PostToolUse` command hooks, in the flag
// settings T3 hands the Claude Agent SDK (`--settings`, above every file source; `disableAllHooks` held false). The same
// settings deny T3's own servers (`t3-code` and `t3-code-direct`, `T3_OWN_SERVERS`, which T3 gives every session it
// runs, no switch at the pin; the send guard refuses their tools too):
// through it an agent could launch threads, delegate, schedule or change T3's servers, work Life never authorized
// (a deny rule holds under bypassed permissions). The
// agent's standing rules are appended to Claude Code's system prompt from a file Life writes before each turn's load
// (`--append-system-prompt-file`). His words never run a slash command (`--disable-slash-commands`). Its environment
// turns off the connectors of his claude.ai account (`ENABLE_CLAUDEAI_MCP_SERVERS`, found outside every settings file)
// and the IDE it would join (`CLAUDE_CODE_AUTO_CONNECT_IDE`).
// Not isolated at the pin: T3's capability probe of the instance (`probeClaudeCapabilities`, `ClaudeProvider.ts`) loads
// the login folder's user settings whatever the launch arguments say (hooks and MCP servers off there, its
// `apiKeyHelper` and `env` endpoint not), T3 reads that file's `env` for its status, and its adapter reads his settings
// files each turn for tool search and whether bypassed permissions are allowed; only a T3 change or a login
// folder of Life's own closes it (SECURITY.md, "Agents", says what such a session can see).

/** T3's provider instance id for Life's Claude Code (its default instance's, kept off by `T3_SETTINGS_LIFE_HOLDS` until Life turns it on). */
export const CLAUDE_INSTANCE = "claudeAgent";

/** Claude Code's flag settings: Life's hooks (the send guard before every call, its act line and notice after) and T3's own server denied. Pure. */
export const claudeFlagSettingsOf = () => {
  const guard = [
    {
      hooks: [{ command: SEND_GUARD_HOOK.command, type: "command" }],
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

/** Where the agent's standing rules are written in Life's Claude folder `home`. */
export const claudeRulesFileOf = (home: string) => join(home, "rules.md");

/** Claude Code's launch arguments on T3 for Life's Claude folder `home`: the flags valued first, the bare ones last. Pure. */
export const claudeLaunchArgsOf = (home: string) =>
  [
    "--setting-sources=",
    `--append-system-prompt-file ${quoted(claudeRulesFileOf(home))}`,
    `--settings ${quoted(JSON.stringify(claudeFlagSettingsOf()))}`,
    "--strict-mcp-config",
    "--disable-slash-commands",
  ].join(" ");

/** T3's Claude instance (`ProviderInstanceConfig`): his Claude Code, its login folder, Life's launch arguments, and the environment its tools and hooks run in. Pure. */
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
    environment: Object.entries({ ...o.env, ...CLAUDE_HELD_ENV }).map(
      ([name, value]) => ({
        name,
        sensitive: false,
        value,
      })
    ),
  };
}

/** Writes the agent's standing rules into Life's Claude folder `home`, read as each turn loads its thread. */
export function writeClaudeRules(home: string, rules: string) {
  mkdirSync(home, { mode: 0o700, recursive: true });
  writePrivate(claudeRulesFileOf(home), `${rules.trim()}\n`);
}
