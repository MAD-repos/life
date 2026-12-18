import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SEND_GUARD_HOOK } from "../send-guard";
import {
  CLAUDE_INSTANCE,
  claudeInstanceOf,
  claudeLaunchArgsOf,
  claudeRulesFileOf,
  writeClaudeRules,
} from "./t3-claude-home";

// Life's Claude Code instance on the embedded T3: what it reads of his Claude setup (nothing but the login folder he
// chose), the guard's hooks, and where its rules go. Made-up folders.

/** The tokens T3 splits launch arguments into (`tokenizeCliArgs` at the pin), for single quotes and spaces only. */
const tokensOf = (args: string) =>
  [...args.matchAll(/'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2]);

const HOME =
  "/Users/someone/Library/Application Support/Life/state/agent-service/t3/claude";

test("main-session-runs-his-hooks: Life's Claude session reads none of his Claude settings or MCP servers, and runs the send guard before and after every call", () => {
  const tokens = tokensOf(claudeLaunchArgsOf(HOME));
  // No user, project or local settings file: none of his hooks, plugins or permissions.
  expect(tokens).toContain("--setting-sources=");
  // Only the servers T3 hands the session (Life's tool bridges): never his own `life` entry with his key.
  expect(tokens).toContain("--strict-mcp-config");
  expect(tokens).toContain("--disable-slash-commands");
  const settings = JSON.parse(tokens[tokens.indexOf("--settings") + 1] ?? "");
  const guard = [
    {
      hooks: [{ command: SEND_GUARD_HOOK.command, type: "command" }],
      matcher: ".*",
    },
  ];
  expect(settings).toEqual({
    disableAllHooks: false,
    hooks: { PostToolUse: guard, PreToolUse: guard },
    // T3's own orchestration server: no thread, delegation or schedule Life never authorized.
    permissions: { deny: ["mcp__t3-code", "mcp__t3-code-direct"] },
  });
  // The rules file stays one token, spaces and all.
  expect(tokens[tokens.indexOf("--append-system-prompt-file") + 1]).toBe(
    claudeRulesFileOf(HOME)
  );
});

test("a folder with a single quote is refused rather than split", () => {
  expect(() => claudeLaunchArgsOf("/tmp/it's")).toThrow("single quote");
});

test("the instance runs on the login folder he chose, else Claude Code's default login", () => {
  const of = (loginDir?: string) =>
    claudeInstanceOf({
      binary: "/usr/local/bin/claude",
      env: { HOME: "/Users/someone", LIFE_BUN: "/bun" },
      launchArgs: "--strict-mcp-config",
      loginDir,
    });
  expect(of("/Users/someone/.claude-work")).toEqual({
    config: {
      binaryPath: "/usr/local/bin/claude",
      homePath: "/Users/someone/.claude-work",
      launchArgs: "--strict-mcp-config",
    },
    driver: CLAUDE_INSTANCE,
    enabled: true,
    environment: [
      { name: "HOME", sensitive: false, value: "/Users/someone" },
      { name: "LIFE_BUN", sensitive: false, value: "/bun" },
      { name: "CLAUDE_CODE_AUTO_CONNECT_IDE", sensitive: false, value: "0" },
      { name: "ENABLE_CLAUDEAI_MCP_SERVERS", sensitive: false, value: "false" },
    ],
  });
  // Never a CLAUDE_CONFIG_DIR of its own: macOS keys Claude Code's sign-in by that folder, so the default stays unset.
  expect(of().config.homePath).toBe("");
});

test("his claude.ai account's connectors stay off, whatever the environment it was given says", () => {
  const environment = claudeInstanceOf({
    binary: "/usr/local/bin/claude",
    env: { ENABLE_CLAUDEAI_MCP_SERVERS: "true" },
    launchArgs: "",
    loginDir: undefined,
  }).environment;
  expect(
    environment.filter((e) => e.name === "ENABLE_CLAUDEAI_MCP_SERVERS")
  ).toEqual([
    { name: "ENABLE_CLAUDEAI_MCP_SERVERS", sensitive: false, value: "false" },
  ]);
});

test("the rules are written private, in Life's folder", () => {
  const home = join(mkdtempSync(join(tmpdir(), "life-claude-")), "claude");
  writeClaudeRules(home, "  Answer briefly.  ");
  expect(readFileSync(claudeRulesFileOf(home), "utf8")).toBe(
    "Answer briefly.\n"
  );
  // Readable by its owner alone: no bit for the group or others.
  expect(statSync(claudeRulesFileOf(home)).mode.toString(8).slice(-2)).toBe(
    "00"
  );
});
