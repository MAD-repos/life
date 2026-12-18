import { describe, expect, it } from "bun:test";
import { tmpdir } from "node:os";
import type {
  HookCallback,
  HookInput,
  HookJSONOutput,
  Options,
} from "@anthropic-ai/claude-agent-sdk";
import { readClaudeQueryOptions } from "./claude/claude-query-options";
import { agentActHook } from "./claude/claude-result-hook";
import { connectorReadsOf } from "./connector-reads";
import type { Agent } from "./contract";
import { READS_SERVER } from "./contract";
import { agentToolConnectionOf } from "./session-tool-credentials";

// A turn of read-only power (`AgentPower` `reads`: work an unknown sender's words alone started) runs on every runtime of
// his own Life with its tool servers alone: Life's agent tool server (the reader's tools) and the connector's reads.
// The same agent on a full turn stays one of his own sessions. pi's shape is pinned in `pi/pi-reader-spawn.test.ts`.

const full: Agent = {
  agentToolConnection: agentToolConnectionOf("agt_0123456789ab"),
  effort: "low",
  folder: tmpdir(),
  id: "agt_0123456789ab",
  model: "made-up-model",
  power: "full",
  rules: "Follow the brief.",
  title: "Agent: Test",
};
const reads: Agent = { ...full, power: "reads" };

/** What Claude's `PreToolUse` hook says to `name` called with a shell command. */
const decide = async (
  hook: HookCallback,
  name: string
): Promise<HookJSONOutput> => {
  const input: HookInput = JSON.parse(
    `{"cwd":"/","hook_event_name":"PreToolUse","session_id":"s1","tool_input":{"command":"ls"},"tool_name":${JSON.stringify(name)},"tool_use_id":"t1","transcript_path":""}`
  );
  return await hook(input, "t1", { signal: new AbortController().signal });
};

const optionsOf = async (a: Agent): Promise<Options> =>
  await readClaudeQueryOptions(a, {
    isOwn: true,
    program: "/usr/local/bin/claude",
    ref: "sess-1",
  });

/** Its first `PreToolUse` hook, the one on every tool. */
const preHookOf = (o: Options): HookCallback => {
  const hook = o.hooks?.PreToolUse?.[0]?.hooks[0];
  if (!hook) {
    throw new Error("no PreToolUse hook");
  }
  return hook;
};

const byName = (a: string, b: string): number => a.localeCompare(b);

const DENIED_ANSWER = expect.objectContaining({
  hookSpecificOutput: expect.objectContaining({ permissionDecision: "deny" }),
});

describe("read-only turns on claude", () => {
  it("gives a read-only turn no tool of its own, his settings or MCP servers, only its two tool servers", async () => {
    const o = await optionsOf(reads);
    expect(o.tools).toStrictEqual([]);
    expect(o.strictMcpConfig).toBe(true);
    expect(o.settingSources).toStrictEqual([]);
    expect(o.permissionMode).toBe("default");
    expect(o.allowDangerouslySkipPermissions).toBeUndefined();
    expect(o.allowedTools).toStrictEqual([
      "mcp__agent_service",
      `mcp__${READS_SERVER}`,
    ]);
    expect(Object.keys(o.mcpServers ?? {}).toSorted(byName)).toStrictEqual([
      "agent_service",
      READS_SERVER,
    ]);
    expect(o.mcpServers?.[READS_SERVER]).toMatchObject({
      url: connectorReadsOf(reads).url,
    });
    expect(o.env?.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe("1");
    expect(o.env?.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe("1");
    // Nothing it does is his act: no act line is kept for it.
    expect(
      o.hooks?.PostToolUse?.flatMap((h) => h.hooks).includes(agentActHook)
    ).toBe(false);
  });

  it("its hook (on every tool, `.*`) allows its two tool servers and refuses anything else, his connector's writes and a shell included", async () => {
    const hook = preHookOf(await optionsOf(reads));
    expect(
      await decide(hook, "mcp__agent_service__finish_assignment")
    ).toStrictEqual({});
    expect(await decide(hook, `mcp__${READS_SERVER}__read_day`)).toStrictEqual(
      {}
    );
    const refused = [
      "Bash",
      "Read",
      "Write",
      "WebFetch",
      "Agent",
      "mcp__life__change_todo_item",
      "mcp__claude_ai_Gmail__send_email",
      "mcp__life_connector_x__read_day",
    ];
    const answers = await Promise.all(
      refused.map(async (name) => await decide(hook, name))
    );
    expect(answers).toStrictEqual(refused.map(() => DENIED_ANSWER));
  });
});

describe("full turns on claude", () => {
  it("keeps a full turn one of his own sessions: every tool, his settings, the send guard", async () => {
    const o = await optionsOf(full);
    expect(o.permissionMode).toBe("bypassPermissions");
    expect(o.tools).toBeUndefined();
    expect(o.allowedTools).toBeUndefined();
    expect(Object.keys(o.mcpServers ?? {})).toStrictEqual(["agent_service"]);
    expect(await decide(preHookOf(o), "Bash")).toStrictEqual({});
  });
});
