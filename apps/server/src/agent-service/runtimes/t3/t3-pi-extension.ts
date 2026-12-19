import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

// Loaded by Pi, not Life. The only provider with a key is registered last, after the guard and bridges.
// Without this extension the selected life/<model> does not exist.
interface Server {
  name: string;
  transport: {
    type: string;
    command: string;
    args: string[];
    env: { name: string; value: string }[];
  };
}
interface Pi {
  on: (
    name: string,
    handler: (event: {
      content: readonly unknown[];
      toolName: string;
      input: unknown;
      message: {
        role: string;
        usage?: { cost?: { totalFromProvider?: boolean; total: number } };
      };
      systemPromptOptions: { sections: Record<string, string> };
    }) => unknown
  ) => void;
  registerMcpServer: (name: string, config: object) => void;
  registerProvider: (name: string, config: object) => void;
}
// biome-ignore lint/style/noDefaultExport: Pi loads a default extension factory.
export default async function install(
  pi: Pi,
  env: NodeJS.ProcessEnv = process.env
) {
  pi.on("project_trust", () => ({ trusted: "no" }));
  // T3 probes the installed CLI without a session. No provider, key or tools for discovery.
  if (env.T3CODE_THREAD_ID === undefined && env.LIFE_PI_SERVERS === undefined) {
    return;
  }
  const servers: Server[] = JSON.parse(env.LIFE_PI_SERVERS ?? "[]");
  const agent = servers.find((s) => s.name === "agent_service");
  delete env.LIFE_PI_SERVERS;
  const thread = env.T3CODE_THREAD_ID;
  const home = env.PI_CODING_AGENT_DIR;
  if (!(agent !== undefined && thread !== undefined && home !== undefined)) {
    throw new Error("Missing Life Pi session");
  }
  const config = Object.fromEntries(
    agent.transport.env.map((v) => [v.name, v.value])
  );
  if (config.LIFE_T3_TOOLS_CLAIM === undefined) {
    throw new Error("Missing claim URL");
  }
  const result = await fetch(config.LIFE_T3_TOOLS_CLAIM, {
    method: "POST",
    body: JSON.stringify({
      door: "pi",
      thread,
      secret: config.LIFE_T3_TOOLS_SECRET,
    }),
    headers: { "content-type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!result.ok) {
    throw new Error("Life refused the Pi turn");
  }
  const grant: unknown = await result.json();
  if (
    typeof grant !== "object" ||
    grant === null ||
    !("provider" in grant) ||
    !("rules" in grant) ||
    typeof grant.rules !== "string"
  ) {
    throw new Error("Missing Pi turn");
  }
  const { provider, rules } = grant;
  if (
    typeof provider !== "object" ||
    provider === null ||
    !("apiKey" in provider) ||
    typeof provider.apiKey !== "string" ||
    provider.apiKey === ""
  ) {
    throw new Error("Missing Pi key");
  }
  const turn = join(home, "turn-" + encodeURIComponent(thread));

  pi.on("before_agent_start", (event) => {
    event.systemPromptOptions.sections.life = rules;
  });
  const runGuard = (
    event: { toolName: string; input: unknown },
    phase: "PreToolUse" | "PostToolUse"
  ) => {
    const tool = event.toolName;
    if (!(env.LIFE_BUN && env.LIFE_SEND_GUARD)) {
      return null;
    }
    return spawnSync(env.LIFE_BUN, [env.LIFE_SEND_GUARD], {
      encoding: "utf8",
      env: { ...env, BUN_BE_BUN: "1" },
      timeout: 10_000,
      input: JSON.stringify({
        hook_event_name: phase,
        session_id: thread,
        tool_input: event.input,
        tool_name: tool === "bash" || tool === "powershell" ? "Bash" : tool,
      }),
    });
  };
  pi.on("tool_call", (event) => {
    const guard = runGuard(event, "PreToolUse");
    return guard?.status === 0
      ? undefined
      : {
          block: true,
          reason: guard?.stderr?.trim() || "Life's send guard failed",
        };
  });
  // Pi skips tool_result for blocked calls. Only an executed tool belongs in the action log.
  pi.on("tool_result", (event) => {
    const guard = runGuard(event, "PostToolUse");
    let notice: unknown;
    try {
      notice =
        guard?.status === 0 && guard.stdout
          ? JSON.parse(guard.stdout).hookSpecificOutput?.additionalContext
          : undefined;
    } catch {
      // The tool already ran. A malformed hook reply must never cause a retry.
    }
    return typeof notice === "string"
      ? { content: [...event.content, { type: "text", text: notice }] }
      : undefined;
  });
  let billed: number | null = 0;
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") {
      return;
    }
    const cost = message.usage?.cost;
    billed =
      cost?.totalFromProvider === true && billed !== null
        ? billed + cost.total
        : null;
    writeFileSync(turn + ".usd", JSON.stringify(billed), { mode: 0o600 });
  });
  for (const { name, transport } of servers) {
    if (transport.type !== "stdio") {
      throw new Error("Expected a Life stdio bridge");
    }
    pi.registerMcpServer(name, {
      command: transport.command,
      args: transport.args,
      env: {
        ...Object.fromEntries(transport.env.map((v) => [v.name, v.value])),
        T3CODE_THREAD_ID: thread,
      },
      exposure: "direct",
    });
  }
  pi.registerProvider("life", provider);
}
