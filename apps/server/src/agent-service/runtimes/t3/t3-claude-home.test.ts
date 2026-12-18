import { expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UNDER_AGENT_ENV } from "../../../core/write-allowlists";
import { SEND_GUARD_HOOK } from "../send-guard";
import {
  CLAUDE_INSTANCE,
  claudeInstanceOf,
  claudeLaunchArgsOf,
  claudeRulesFileOf,
  readOwnerClaudeInstructions,
  readOwnerClaudeServers,
  writeClaudeHome,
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
      { name: UNDER_AGENT_ENV, sensitive: false, value: "1" },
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

test("on his own Life it carries his skills' plugin and his servers' file, and leaves slash commands on for his skills", () => {
  const tokens = tokensOf(claudeLaunchArgsOf(HOME, true));
  expect(tokens).toContain("--setting-sources=");
  expect(tokens).toContain("--strict-mcp-config");
  expect(tokens).not.toContain("--disable-slash-commands");
  expect(tokens[tokens.indexOf("--plugin-dir") + 1]).toBe(
    join(HOME, "personal")
  );
  expect(tokens[tokens.indexOf("--mcp-config") + 1]).toBe(
    join(HOME, "mcp.json")
  );
  // A second Life's agents get none of his.
  const theirs = tokensOf(claudeLaunchArgsOf(HOME));
  expect(theirs).not.toContain("--plugin-dir");
  expect(theirs).not.toContain("--mcp-config");
});

test("his servers keep none named as Life's or T3's, nor his personal life entry or one at its address", () => {
  const login = mkdtempSync(join(tmpdir(), "life-claude-login-"));
  writeFileSync(
    join(login, ".claude.json"),
    JSON.stringify({
      mcpServers: {
        agent_service: { command: "x" },
        calendar: { args: ["serve"], command: "cal-mcp" },
        "life-copy": { url: "https://life.example.test/mcp" },
        life: { url: "https://life.example.test/mcp" },
        life_connector: { command: "x" },
        notes: {
          headers: { Authorization: "Bearer made-up" },
          url: "https://notes.example.test/mcp",
        },
        "t3-code": { url: "http://127.0.0.1:1" },
        broken: "not a server",
      },
      oauthAccount: { emailAddress: "someone@example.test" },
    })
  );
  expect(readOwnerClaudeServers(login)).toEqual({
    calendar: { args: ["serve"], command: "cal-mcp" },
    notes: {
      headers: { Authorization: "Bearer made-up" },
      url: "https://notes.example.test/mcp",
    },
  });
  expect(readOwnerClaudeServers(join(login, "missing"))).toEqual({});
});

test("Life's folder gets his skills linked into a plugin of its own and his servers in a private file", () => {
  const root = mkdtempSync(join(tmpdir(), "life-claude-home-"));
  const login = join(root, "login");
  mkdirSync(join(login, "skills", "alpha"), { recursive: true });
  writeFileSync(
    join(login, ".claude.json"),
    JSON.stringify({ mcpServers: { calendar: { command: "cal-mcp" } } })
  );
  const home = join(root, "claude");
  writeClaudeHome(home, login);
  expect(readlinkSync(join(home, "personal", "skills"))).toBe(
    join(login, "skills")
  );
  expect(
    JSON.parse(
      readFileSync(
        join(home, "personal", ".claude-plugin", "plugin.json"),
        "utf8"
      )
    )
  ).toEqual({ name: "personal" });
  expect(JSON.parse(readFileSync(join(home, "mcp.json"), "utf8"))).toEqual({
    mcpServers: { calendar: { command: "cal-mcp" } },
  });
  expect(statSync(join(home, "mcp.json")).mode.toString(8).slice(-2)).toBe(
    "00"
  );
  // A second Life: nothing of his.
  const theirs = join(root, "theirs");
  writeClaudeHome(theirs, login, false);
  expect(() => statSync(join(theirs, "mcp.json"))).toThrow();
});

test("his instruction file follows the agent's rules, its imports read in; a second Life's rules carry none of it", () => {
  const root = mkdtempSync(join(tmpdir(), "life-claude-md-"));
  const login = join(root, "login");
  mkdirSync(join(login, "more"), { recursive: true });
  writeFileSync(
    join(root, "shared.md"),
    "Shared rule.\n@./login/more/deeper.md\n"
  );
  writeFileSync(join(login, "more", "deeper.md"), "Deeper rule.\n");
  writeFileSync(
    join(login, "CLAUDE.md"),
    `Top rule.\n@${join(root, "shared.md")}\n@./missing.md\nMail @someone stays.\n`
  );
  expect(readOwnerClaudeInstructions(login)).toBe(
    "Top rule.\nShared rule.\nDeeper rule.\n@./missing.md\nMail @someone stays.\n"
  );
  const home = join(root, "claude");
  writeClaudeRules(home, "Answer briefly.", login, true);
  expect(readFileSync(claudeRulesFileOf(home), "utf8")).toBe(
    "Answer briefly.\n\n---\n\n# Personal Claude instructions\n\nTop rule.\nShared rule.\nDeeper rule.\n@./missing.md\nMail @someone stays.\n"
  );
  writeClaudeRules(home, "Answer briefly.", login, false);
  expect(readFileSync(claudeRulesFileOf(home), "utf8")).toBe(
    "Answer briefly.\n"
  );
});

test("under-agent-mark-claude: every tool Claude runs carries the agents' mark, so `bun life` refuses to write as him", () => {
  const environment = claudeInstanceOf({
    binary: "/usr/local/bin/claude",
    env: { [UNDER_AGENT_ENV]: "" },
    launchArgs: "",
    loginDir: undefined,
  }).environment;
  expect(environment.filter((e) => e.name === UNDER_AGENT_ENV)).toEqual([
    { name: UNDER_AGENT_ENV, sensitive: false, value: "1" },
  ]);
});
