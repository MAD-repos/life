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
import {
  codexConfigOf,
  codexHookArgsOf,
  codexInstructionsOf,
  readOwnerCodexTools,
  writeCodexHome,
} from "./t3-codex-home";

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
    },
    skills: { disabled: ["x"] },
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

test("the agent's rules come first, his own instructions after them", () => {
  expect(codexInstructionsOf("Rules.", "Mine.")).toBe(
    "Rules.\n\n---\n\n# Personal Codex instructions\n\nMine.\n"
  );
  expect(codexInstructionsOf("Rules.", undefined)).toBe("Rules.\n");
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
