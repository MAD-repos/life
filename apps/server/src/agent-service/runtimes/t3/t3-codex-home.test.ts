import { expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UNDER_AGENT_ENV } from "../../../core/write-allowlists";
import {
  codexConfigOf,
  codexHookArgsOf,
  codexInstructionsOf,
  linkOnce,
  readOwnerCodexTools,
  T3_OWN_SERVER_OFF,
  T3_OWN_SERVERS,
  writeCodexHome,
} from "./t3-codex-home";
import { codexInstanceOf } from "./t3-runtime";

// The Codex home of a full ask: a made-up owner's Codex home in a temporary folder. His servers and skills pass, Life's
// names and his own Life entry never do; his login is linked, never copied; his plugins, apps and memories stay off.

const ownerHome = () => {
  const dir = mkdtempSync(join(tmpdir(), "life-codex-home-"));
  const source = join(dir, "owner");
  mkdirSync(join(source, "skills"), { recursive: true });
  writeFileSync(join(source, "auth.json"), '{"made":"up"}');
  writeFileSync(
    join(source, "config.toml"),
    [
      "[mcp_servers.github]",
      'command = "gh-mcp"',
      "[mcp_servers.life]",
      'url = "http://127.0.0.1:1/mcp"',
      "[mcp_servers.life_copy]",
      'url = "http://127.0.0.1:1/mcp"',
      "[mcp_servers.agent_service]",
      'command = "fake"',
      "[mcp_servers.LIFE_CONNECTOR]",
      'command = "fake"',
      "[mcp_servers.t3-code]",
      'url = "http://127.0.0.1:2/mcp"',
      "[mcp_servers.docs]",
      'url = "https://mcp.example.test/mcp"',
      "startup_timeout_sec = 20",
      "[mcp_servers.docs.http_headers]",
      'X-Team = "made-up"',
      '[mcp_servers."notes.v2"]',
      'command = "notes"',
      'args = ["--stdio"]',
      '[mcp_servers."notes.v2".env]',
      'NOTES_HOME = "/tmp/made-up-notes"',
      "[skills]",
      'disabled = ["x"]',
    ].join("\n")
  );
  return { dir, source };
};

test("his MCP servers and skill switches pass; Life's names and his Life entry, by name or address, never do", () => {
  const { source } = ownerHome();
  const tools = readOwnerCodexTools(source);
  expect(Object.keys(tools.servers)).toEqual(["github", "docs", "notes.v2"]);
  expect(tools.skills).toEqual({ disabled: ["x"] });
  const config = codexConfigOf(tools);
  expect(config).toContain('mcp_servers."github" = { "command" = "gh-mcp" }');
  expect(config).toContain("plugins = false");
  expect(config).toContain("memories = false");
  expect(config).toContain("apps = false");
  expect(readOwnerCodexTools(join(source, "missing"))).toEqual({ servers: {} });
});

// Regression case: codex-config-servers-under-features. His servers came after `[features]`, so TOML read them as
// `features.mcp_servers`: Codex refused the whole file, gave the guard no hash, and every ask with any server of his failed.
test("codex-config-servers-under-features: his servers and skills read as top-level keys, the features as booleans", () => {
  const { source } = ownerHome();
  const parsed = Bun.TOML.parse(codexConfigOf(readOwnerCodexTools(source)));
  expect(parsed).toEqual({
    agents: { enabled: false },
    features: { apps: false, memories: false, plugins: false },
    mcp_servers: {
      docs: {
        http_headers: { "X-Team": "made-up" },
        startup_timeout_sec: 20,
        url: "https://mcp.example.test/mcp",
      },
      github: { command: "gh-mcp" },
      "notes.v2": {
        args: ["--stdio"],
        command: "notes",
        env: { NOTES_HOME: "/tmp/made-up-notes" },
      },
      "t3-code": T3_OWN_SERVER_OFF,
      "t3-code-direct": T3_OWN_SERVER_OFF,
    },
    shell_environment_policy: { set: { [UNDER_AGENT_ENV]: "1" } },
    skills: { disabled: ["x"] },
  });
});

// Regression case: t3-orchestration-tools-listed. T3 gives every session it runs its own servers (`t3-code`; Codex's
// direct-only `t3-code-direct` with `delegate_task` and `t3_thread_wait`), and Codex its own subagents: a Life agent
// could start, steer and read threads outside Life. Life's home switches them all off, for the main session and
// workers alike, and a server of his under T3's names never turns them back on.
test("t3-orchestration-tools-listed: T3's own servers and Codex's subagents are off in the home every turn loads", () => {
  const { dir, source } = ownerHome();
  const home = join(dir, "home");
  writeCodexHome(home, source);
  // Each keeps a transport: Codex refuses the whole file for a server with none (then every turn fails).
  const off = Object.fromEntries(
    T3_OWN_SERVERS.map((name) => [name, T3_OWN_SERVER_OFF])
  );
  expect(
    Bun.TOML.parse(readFileSync(join(home, "config.toml"), "utf8"))
  ).toMatchObject({
    agents: { enabled: false },
    mcp_servers: off,
  });
  // A second Life's home (none of his servers) is held the same way.
  expect(Bun.TOML.parse(codexConfigOf({ servers: {} }))).toMatchObject({
    agents: { enabled: false },
    mcp_servers: off,
  });
});

test("the home links his login and skills, never copies them", () => {
  const { dir, source } = ownerHome();
  const home = join(dir, "home");
  writeCodexHome(home, source);
  expect(lstatSync(join(home, "auth.json")).isSymbolicLink()).toBe(true);
  expect(lstatSync(join(home, "skills")).isSymbolicLink()).toBe(true);
  expect(readFileSync(join(home, "config.toml"), "utf8")).toContain("github");
  // Again, as at each launch: nothing doubles.
  writeCodexHome(home, source);
  expect(lstatSync(join(home, "auth.json")).isSymbolicLink()).toBe(true);
});

// Regression case: windows-links-without-developer-mode (a symlink there throws EPERM and blocked every agent).
test("on Windows a folder links as a junction and a file as a hard link, once", () => {
  const dir = mkdtempSync(join(tmpdir(), "life-link-"));
  mkdirSync(join(dir, "skills"));
  writeFileSync(join(dir, "auth.json"), "{}");
  linkOnce(join(dir, "skills"), join(dir, "linked-skills"), true);
  linkOnce(join(dir, "auth.json"), join(dir, "linked-auth.json"), true);
  linkOnce(join(dir, "missing"), join(dir, "linked-missing"), true);
  writeFileSync(join(dir, "skills", "new.md"), "x");
  expect(existsSync(join(dir, "linked-skills", "new.md"))).toBe(true);
  const auth = lstatSync(join(dir, "linked-auth.json"));
  expect(auth.isSymbolicLink()).toBe(false);
  expect(auth.ino).toBe(lstatSync(join(dir, "auth.json")).ino);
  expect(existsSync(join(dir, "linked-missing"))).toBe(false);
  // Again, as at each launch: an existing link stays.
  linkOnce(join(dir, "auth.json"), join(dir, "linked-auth.json"), true);
  expect(lstatSync(join(dir, "linked-auth.json")).ino).toBe(auth.ino);
});

test("instructions-per-thread: the shared home's AGENTS.md holds his own instructions alone, never an agent's brief", () => {
  expect(codexInstructionsOf("Mine.")).toBe(
    "# Personal Codex instructions\n\nMine.\n"
  );
  expect(codexInstructionsOf(undefined)).toBe("");
  expect(codexInstructionsOf("  ")).toBe("");
  const source = mkdtempSync(join(tmpdir(), "life-codex-src-"));
  writeFileSync(join(source, "AGENTS.md"), "Mine.\n");
  const home = join(mkdtempSync(join(tmpdir(), "life-codex-")), "codex");
  writeCodexHome(home, source, true);
  expect(readFileSync(join(home, "AGENTS.md"), "utf8")).toBe(
    "# Personal Codex instructions\n\nMine.\n"
  );
  // A second Life's home carries none of his instructions.
  writeCodexHome(home, source, false);
  expect(readFileSync(join(home, "AGENTS.md"), "utf8")).toBe("");
});

test("the hooks travel as one launch argument, single-quoted, with their trust", () => {
  const args = codexHookArgsOf({ guard: { trusted_hash: "h" } });
  expect(args.slice(0, 4)).toBe("-c '");
  // Both hooks: before each tool call and after it.
  expect(
    ["Pre", "Post"].map((when) => args.includes(`${when}ToolUse=`))
  ).toStrictEqual([true, true]);
  expect(args).toContain('"trusted_hash" = "h"');
  expect(args.endsWith("}'")).toBe(true);
  expect(args.slice(4, -1)).not.toContain("'");
});

test("a second Life's home holds his login alone: none of his skills, servers or instructions", () => {
  const { dir, source } = ownerHome();
  const home = join(dir, "second");
  writeCodexHome(home, source, false);
  expect(lstatSync(join(home, "auth.json")).isSymbolicLink()).toBe(true);
  expect(existsSync(join(home, "skills"))).toBe(false);
  expect(readFileSync(join(home, "config.toml"), "utf8")).not.toContain(
    "github"
  );
});

test("under-agent-mark-codex: every tool Codex runs carries the agents' mark, in its environment and its shell policy", () => {
  const environment = codexInstanceOf({
    binary: "/usr/local/bin/codex",
    env: { [UNDER_AGENT_ENV]: "" },
    home: "/tmp/codex",
    hookArgs: "",
  }).environment;
  expect(environment.filter((e) => e.name === UNDER_AGENT_ENV)).toEqual([
    { name: UNDER_AGENT_ENV, sensitive: false, value: "1" },
  ]);
  expect(Bun.TOML.parse(codexConfigOf({ servers: {} }))).toMatchObject({
    shell_environment_policy: { set: { [UNDER_AGENT_ENV]: "1" } },
  });
});
