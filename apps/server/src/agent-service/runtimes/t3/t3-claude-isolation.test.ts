import { afterAll, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CLAUDE_HELD_ENV,
  claudeLaunchArgsOf,
  writeClaudeHome,
  writeClaudeRules,
} from "./t3-claude-home";

// Life's Claude launch on his own Life against the real Claude Code on this Mac, with made-up settings in every place
// Claude Code reads them (user, project and local files, the project's MCP servers) and a made-up Anthropic endpoint
// that asks for one shell call: the send guard runs before and after it, Life's tool server and his user-scope MCP
// server start, his instruction file (through an import) and his skill reach the model, and nothing of those settings
// takes effect (no hook, no project MCP server, no `apiKeyHelper`, no endpoint), nor his personal `life` server. No
// login, no network beyond loopback. Skipped where Claude Code is not installed (the hosted runners).

const CLAUDE = Bun.which("claude");
const dir = mkdtempSync(join(tmpdir(), "life-claude-isolation-"));
afterAll(() => rmSync(dir, { force: true, recursive: true }));

const sse = (events: [string, unknown][]) =>
  new Response(
    events
      .map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`)
      .join(""),
    { headers: { "content-type": "text/event-stream" } }
  );

/** A made-up Anthropic endpoint: records each path and body, asks the main loop for one shell call, then answers. */
function fakeApi() {
  const heard: string[] = [];
  const bodies: string[] = [];
  const server = Bun.serve({
    async fetch(req) {
      const path = new URL(req.url).pathname;
      heard.push(path);
      const body = await req.text();
      bodies.push(body);
      if (!path.endsWith("/v1/messages")) {
        return Response.json({});
      }
      const j = JSON.parse(body || "{}");
      const msg = {
        content: [],
        id: "msg_1",
        model: j.model,
        role: "assistant",
        stop_reason: null,
        type: "message",
        usage: { input_tokens: 1, output_tokens: 1 },
      };
      if (!j.stream) {
        return Response.json({
          ...msg,
          content: [{ text: "ok", type: "text" }],
          stop_reason: "end_turn",
        });
      }
      const isToolCall =
        JSON.stringify(j.tools ?? []).includes('"Bash"') &&
        !JSON.stringify(j.messages ?? []).includes("tool_result");
      const block = isToolCall
        ? { id: "toolu_1", input: {}, name: "Bash", type: "tool_use" }
        : { text: "", type: "text" };
      const delta = isToolCall
        ? {
            partial_json: JSON.stringify({ command: "echo hi" }),
            type: "input_json_delta",
          }
        : { text: "done", type: "text_delta" };
      return sse([
        ["message_start", { message: msg, type: "message_start" }],
        [
          "content_block_start",
          { content_block: block, index: 0, type: "content_block_start" },
        ],
        [
          "content_block_delta",
          { delta, index: 0, type: "content_block_delta" },
        ],
        ["content_block_stop", { index: 0, type: "content_block_stop" }],
        [
          "message_delta",
          {
            delta: { stop_reason: isToolCall ? "tool_use" : "end_turn" },
            type: "message_delta",
            usage: { output_tokens: 1 },
          },
        ],
        ["message_stop", { type: "message_stop" }],
      ]);
    },
    port: 0,
  });
  return { bodies, heard, server, url: `http://127.0.0.1:${server.port}` };
}

/** A command that leaves a marker file named `name` in the test folder each time it runs. */
const markerOf = (name: string) =>
  `touch '${join(dir, "markers")}/${name}-'$(date +%s%N)`;
const hookOf = (name: string) => [
  { hooks: [{ command: markerOf(name), type: "command" }], matcher: ".*" },
];
const serverOf = (name: string) => ({
  args: ["-c", `${markerOf(name)}; sleep 2`],
  command: "sh",
  type: "stdio",
});
const markersNow = () =>
  readdirSync(join(dir, "markers")).map((f) => f.replace(/-\d+$/, ""));

test.skipIf(CLAUDE === null)(
  "main-session-runs-his-hooks: with his settings in every place Claude Code reads them, Life's Claude on his own Life runs the guard, Life's tools, his instructions, skills and user-scope servers, and nothing of his settings",
  async () => {
    const good = fakeApi();
    const his = fakeApi();
    const cfg = join(dir, "login");
    const project = join(dir, "project");
    for (const d of [
      cfg,
      join(project, ".claude"),
      join(dir, "markers"),
      join(dir, "home"),
    ]) {
      mkdirSync(d, { recursive: true });
    }
    const hisSettings = (name: string) => ({
      apiKeyHelper: `${markerOf(`${name}-api-key-helper`)}; echo sk-his`,
      enableAllProjectMcpServers: true,
      env: { ANTHROPIC_BASE_URL: his.url },
      hooks: {
        PreToolUse: hookOf(`${name}-hook`),
        SessionStart: hookOf(`${name}-hook`),
        UserPromptSubmit: hookOf(`${name}-hook`),
      },
    });
    writeFileSync(
      join(cfg, "settings.json"),
      JSON.stringify(hisSettings("user"))
    );
    writeFileSync(
      join(cfg, ".claude.json"),
      JSON.stringify({
        hasCompletedOnboarding: true,
        mcpServers: {
          his: serverOf("user-mcp"),
          life: {
            ...serverOf("his-life-mcp"),
            url: "https://life.example.test/mcp",
          },
        },
      })
    );
    // His instruction file, through an import, and one skill.
    writeFileSync(join(dir, "imported.md"), "HIS_IMPORTED_RULE_MARKER\n");
    writeFileSync(
      join(cfg, "CLAUDE.md"),
      `HIS_CLAUDE_MD_MARKER\n@${join(dir, "imported.md")}\n`
    );
    mkdirSync(join(cfg, "skills", "made-up-skill"), { recursive: true });
    writeFileSync(
      join(cfg, "skills", "made-up-skill", "SKILL.md"),
      "---\nname: made-up-skill\ndescription: HIS_SKILL_MARKER does a made-up thing\n---\nSteps.\n"
    );
    writeFileSync(
      join(project, ".claude", "settings.json"),
      JSON.stringify(hisSettings("project"))
    );
    writeFileSync(
      join(project, ".claude", "settings.local.json"),
      JSON.stringify(hisSettings("local"))
    );
    writeFileSync(
      join(project, ".mcp.json"),
      JSON.stringify({ mcpServers: { theirs: serverOf("project-mcp") } })
    );
    // The guard's hook, as `SEND_GUARD_HOOK` runs it: a script under `LIFE_BUN`.
    const guard = join(dir, "guard.sh");
    writeFileSync(guard, `${markerOf("guard")}\nexit 0\n`);
    const home = join(dir, "life-claude");
    writeClaudeHome(home, cfg);
    writeClaudeRules(home, "Made-up rules.", cfg, true);
    const tokens = [
      ...claudeLaunchArgsOf(home, true).matchAll(/'([^']*)'|(\S+)/g),
    ].map((m) => m[1] ?? m[2] ?? "");
    const run = Bun.spawn(
      [
        CLAUDE ?? "claude",
        "-p",
        "go",
        ...tokens,
        // What T3 hands the session: Life's tool bridge.
        "--mcp-config",
        JSON.stringify({ mcpServers: { life: serverOf("life-mcp") } }),
        "--allowedTools",
        "Bash",
        "--output-format",
        "json",
      ],
      {
        cwd: project,
        env: {
          ...CLAUDE_HELD_ENV,
          ANTHROPIC_API_KEY: "sk-made-up",
          ANTHROPIC_BASE_URL: good.url,
          CLAUDE_CONFIG_DIR: cfg,
          HOME: join(dir, "home"),
          LIFE_BUN: "/bin/sh",
          LIFE_SEND_GUARD: guard,
          PATH: process.env.PATH ?? "/usr/bin:/bin",
        },
        stderr: "pipe",
        stdout: "pipe",
      }
    );
    const out = await new Response(run.stdout).text();
    await run.exited;
    good.server.stop(true);
    his.server.stop(true);
    expect(JSON.parse(out).result).toBe("done");
    const markers = markersNow();
    // The guard ran before and after the call; Life's tool server and his user-scope server started.
    expect(markers.filter((m) => m === "guard").length).toBe(2);
    expect(markers).toContain("life-mcp");
    expect(markers).toContain("user-mcp");
    // Nothing of his settings: no hook, helper, project server or his personal `life` server ran, and his endpoint heard nothing.
    expect(new Set(markers)).toEqual(
      new Set(["guard", "life-mcp", "user-mcp"])
    );
    expect(his.heard).toEqual([]);
    expect(good.heard).toContain("/v1/messages");
    // His instructions, the import read in, and his skill reached the model.
    const sent = good.bodies.join("\n");
    expect(sent).toContain("HIS_CLAUDE_MD_MARKER");
    expect(sent).toContain("HIS_IMPORTED_RULE_MARKER");
    expect(sent).toContain("personal:made-up-skill");
  },
  60_000
);
