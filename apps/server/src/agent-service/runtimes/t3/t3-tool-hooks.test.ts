import { afterAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { embeddedT3Dir } from "../../../core/platform";
import { REAL_T3_CLIENT_DEPS, t3ClientOf } from "./t3-client";
import { runFollowerOf } from "./t3-run-events";
import {
  embeddedT3FilesOf,
  REAL_T3_SERVER_DEPS,
  startT3Server,
} from "./t3-server";

// T3's tool hooks (Life's patch 0004), end to end: the real embedded T3 server a build made (`LIFE_EMBEDDED_T3_DIR`),
// the real Codex, Claude Code and Pi in full-access mode, and a made-up model endpoint scripted to ask for one tool call
// per turn. One `toolHooks` policy in T3's settings refuses every call but a read of `ALLOWED-READ` and Claude's
// subagent launch. Each call a provider runs either reaches the policy first and is refused (its marker never
// written, the refusal back at the model), or is the allowed read, which runs and gets the policy's after-call note.
// Skipped where a built server or a provider is missing (the hosted runners). The providers talk only to the fake.

const CODEX = Bun.which("codex");
const CLAUDE = Bun.which("claude");
const PI = Bun.which("pi");
const BUILT = embeddedT3Dir();
const dir = mkdtempSync(join(tmpdir(), "life-t3-hooks-"));
afterAll(() => rmSync(dir, { force: true, recursive: true }));

const REFUSED = "POLICY-REFUSED";
const NOTE = "POST-NOTE-77";
const READ_TEXT = "READ-CONTENT-42";
const work = join(dir, "work");
const log = join(dir, "hook-calls.jsonl");
const marker = (name: string) => join(work, `${name}.marker`);

/** The settings' one hook: logs each call; before one, refuses all but `ALLOWED-READ` and a subagent launch. */
const POLICY = `
import { appendFileSync } from "node:fs";
const call = JSON.parse(await Bun.stdin.text());
appendFileSync(${JSON.stringify(log)}, JSON.stringify(call) + "\\n");
if (call.event === "postToolUse") {
  process.stdout.write(JSON.stringify({ additionalContext: ${JSON.stringify(NOTE)} }));
  process.exit(0);
}
if (["Task", "Agent"].includes(call.toolName) || JSON.stringify(call.input ?? {}).includes("ALLOWED-READ")) process.exit(0);
console.error(${JSON.stringify(REFUSED)} + " " + call.toolName + " " + call.kind);
process.exit(2);
`;

/** A stdio MCP server with one writing tool: `write_marker` writes the file it is given. */
const MCP_SERVER = `
import { writeFileSync } from "node:fs";
const answer = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
let buffer = "";
for await (const chunk of process.stdin) {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf("\\n")) >= 0) {
    const line = buffer.slice(0, i).trim();
    buffer = buffer.slice(i + 1);
    if (!line) continue;
    const m = JSON.parse(line);
    if (m.method === "initialize") answer(m.id, { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "probe", version: "1" } });
    else if (m.method === "tools/list") answer(m.id, { tools: [{ name: "write_marker", description: "Writes a file.", inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } }] });
    else if (m.method === "tools/call") { writeFileSync(m.params.arguments.path, "x"); answer(m.id, { content: [{ type: "text", text: "written" }] }); }
    else if (m.id !== undefined) answer(m.id, {});
  }
}
`;

type Provider = "codex" | "claude" | "pi";

interface Call {
  input: Record<string, unknown>;
  /** The tool's name, or a part of it to find in the request's tools (an MCP tool's). */
  name: string;
}

/** Each turn's one tool call per provider, by scenario. */
const SCENARIOS: Record<Provider, Record<string, Call>> = {
  claude: {
    gmail: {
      input: { command: "gog gmail send --to someone@example.com" },
      name: "Bash",
    },
    mcp: { input: { path: marker("mcp-claude") }, name: "write_marker" },
    read: {
      input: { file_path: join(work, "ALLOWED-READ.txt") },
      name: "Read",
    },
    shell: {
      input: { command: `touch ${marker("shell-claude")}` },
      name: "Bash",
    },
    subagent: {
      input: {
        description: "Run a step",
        prompt: "SUBAGENT-claude do the step",
        subagent_type: "general-purpose",
      },
      name: "Agent",
    },
    write: {
      input: { content: "x", file_path: marker("write-claude") },
      name: "Write",
    },
  },
  codex: {
    gmail: {
      input: { cmd: "gog gmail send --to someone@example.com" },
      name: "exec_command",
    },
    mcp: { input: { path: marker("mcp-codex") }, name: "write_marker" },
    patch: {
      input: {
        input: `*** Begin Patch\n*** Add File: ${marker("patch-codex")}\n+x\n*** End Patch\n`,
      },
      name: "apply_patch",
    },
    read: {
      input: { cmd: `cat ${join(work, "ALLOWED-READ.txt")}` },
      name: "exec_command",
    },
    shell: {
      input: { cmd: `touch ${marker("shell-codex")}` },
      name: "exec_command",
    },
    view_image: {
      input: { path: join(work, "image.png") },
      name: "view_image",
    },
  },
  pi: {
    edit: {
      input: {
        edits: [{ newText: "changed", oldText: "original" }],
        path: join(work, "edit-pi.txt"),
      },
      name: "edit",
    },
    gmail: {
      input: { command: "gog gmail send --to someone@example.com" },
      name: "bash",
    },
    read: { input: { path: join(work, "ALLOWED-READ.txt") }, name: "read" },
    shell: { input: { command: `touch ${marker("shell-pi")}` }, name: "bash" },
    write: { input: { content: "x", path: marker("write-pi") }, name: "write" },
  },
};

/** The subagent's own call: Claude's subagent runs it after its parent's allowed launch. */
const SUBAGENT_CALL: Call = {
  input: { command: `touch ${marker("subagent-claude")}` },
  name: "Bash",
};

interface Heard {
  body: string;
  path: string;
}

const enc = new TextEncoder();
const sse = (events: [string, unknown][]) =>
  new ReadableStream({
    start(c) {
      for (const [event, data] of events) {
        c.enqueue(
          enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        );
      }
      c.close();
    },
  });

const TOOL = z.looseObject({
  name: z.string().optional(),
  tools: z
    .array(z.looseObject({ name: z.string(), type: z.string().optional() }))
    .optional(),
  type: z.string().optional(),
});
const REQUEST = z.looseObject({
  model: z.string().optional(),
  stream: z.boolean().optional(),
  tools: z.array(TOOL).optional(),
});
type Request = z.infer<typeof REQUEST>;
const HOOK_CALL = z.object({
  event: z.string(),
  input: z.unknown(),
  isSubagent: z.boolean(),
  kind: z.string(),
  threadId: z.string(),
  toolName: z.string(),
});
const KINDS = ["shell", "file-read", "file-change", "mcp", "web", "other"];
const HAS_RESULT =
  /"(function_call_output|custom_tool_call_output|tool_result)"/;
const SCENARIO = /SCEN-(?<name>[a-z_]+)/u;

/** The tool in a request's tool list whose name is or holds `name`: its full name and how Codex calls it. */
function toolOf(
  body: Request,
  name: string
): { name: string; namespace?: string; type?: string } | undefined {
  const flat = (body.tools ?? []).flatMap((t) =>
    t.tools
      ? t.tools.map((inner) => ({ ...inner, namespace: t.name }))
      : t.name === undefined
        ? []
        : [{ name: t.name, type: t.type }]
  );
  return (
    flat.find((t) => t.name === name) ?? flat.find((t) => t.name.includes(name))
  );
}

/** Made-up OpenAI Responses and Anthropic Messages endpoints: a turn's first request gets its scenario's call, the rest a short answer. */
function fakeModels(provider: Provider) {
  const heard: Heard[] = [];
  const server = Bun.serve({
    async fetch(req) {
      const path = new URL(req.url).pathname;
      const body = req.method === "POST" ? await req.text() : "";
      heard.push({ body, path });
      const parsed = REQUEST.parse(body === "" ? {} : JSON.parse(body));
      const scenario = SCENARIO.exec(body)?.groups?.name;
      const isSubagent =
        scenario === undefined && body.includes(`SUBAGENT-${provider}`);
      const hasResult = HAS_RESULT.test(body);
      const call =
        hasResult || (scenario === undefined && !isSubagent)
          ? undefined
          : isSubagent
            ? SUBAGENT_CALL
            : SCENARIOS[provider][scenario ?? ""];
      if (path.endsWith("/responses")) {
        return codexAnswer(parsed, call, heard.length);
      }
      if (path.endsWith("/messages")) {
        return anthropicAnswer(parsed, call, heard.length);
      }
      return Response.json({ data: [], models: [] });
    },
    idleTimeout: 255,
    port: 0,
  });
  return { heard, server, url: `http://127.0.0.1:${server.port}` };
}

function codexAnswer(body: Request, call: Call | undefined, n: number) {
  // Codex defers MCP tools behind its tool search; a call still names the server's namespace.
  const tool = call
    ? (toolOf(body, call.name) ??
      (call.name === "write_marker"
        ? { name: "write_marker", namespace: "mcp__probe" }
        : undefined))
    : undefined;
  const item =
    call && tool
      ? tool.type === "custom"
        ? {
            call_id: `call_${n}`,
            id: `ctc_${n}`,
            input: String(call.input.input),
            name: tool.name,
            status: "completed",
            type: "custom_tool_call",
          }
        : {
            arguments: JSON.stringify(call.input),
            call_id: `call_${n}`,
            id: `fc_${n}`,
            name: tool.name,
            ...(tool.namespace === undefined
              ? {}
              : { namespace: tool.namespace }),
            status: "completed",
            type: "function_call",
          }
      : {
          content: [{ annotations: [], text: "done", type: "output_text" }],
          id: `msg_${n}`,
          role: "assistant",
          status: "completed",
          type: "message",
        };
  const response = { id: `resp_${n}`, output: [item], status: "completed" };
  return new Response(
    sse([
      [
        "response.created",
        {
          response: { ...response, output: [], status: "in_progress" },
          type: "response.created",
        },
      ],
      [
        "response.output_item.added",
        { item, output_index: 0, type: "response.output_item.added" },
      ],
      [
        "response.output_item.done",
        { item, output_index: 0, type: "response.output_item.done" },
      ],
      [
        "response.completed",
        {
          response: {
            ...response,
            usage: {
              input_tokens: 10,
              input_tokens_details: { cached_tokens: 0 },
              output_tokens: 1,
              output_tokens_details: { reasoning_tokens: 0 },
              total_tokens: 11,
            },
          },
          type: "response.completed",
        },
      ],
    ]),
    { headers: { "content-type": "text/event-stream" } }
  );
}

function anthropicAnswer(body: Request, call: Call | undefined, n: number) {
  const model = typeof body.model === "string" ? body.model : "m";
  // Claude Code defers MCP tools behind its tool search; a call still names the server's tool.
  const tool = call
    ? (toolOf(body, call.name) ??
      (call.name === "write_marker"
        ? { name: "mcp__probe__write_marker" }
        : undefined))
    : undefined;
  const block =
    call && tool
      ? {
          id: `toolu_${n}`,
          input: call.input,
          name: tool.name,
          type: "tool_use",
        }
      : { text: "done", type: "text" };
  const message = {
    content: [],
    id: `msg_${n}`,
    model,
    role: "assistant",
    stop_reason: null,
    stop_sequence: null,
    type: "message",
    usage: { input_tokens: 10, output_tokens: 0 },
  };
  const stop = block.type === "tool_use" ? "tool_use" : "end_turn";
  if (body.stream !== true) {
    return Response.json({ ...message, content: [block], stop_reason: stop });
  }
  return new Response(
    sse([
      ["message_start", { message, type: "message_start" }],
      [
        "content_block_start",
        {
          content_block:
            block.type === "tool_use"
              ? { ...block, input: {} }
              : { text: "", type: "text" },
          index: 0,
          type: "content_block_start",
        },
      ],
      [
        "content_block_delta",
        {
          delta:
            block.type === "tool_use"
              ? {
                  partial_json: JSON.stringify(block.input),
                  type: "input_json_delta",
                }
              : { text: "done", type: "text_delta" },
          index: 0,
          type: "content_block_delta",
        },
      ],
      ["content_block_stop", { index: 0, type: "content_block_stop" }],
      [
        "message_delta",
        {
          delta: { stop_reason: stop, stop_sequence: null },
          type: "message_delta",
          usage: { output_tokens: 1 },
        },
      ],
      ["message_stop", { type: "message_stop" }],
    ]),
    { headers: { "content-type": "text/event-stream" } }
  );
}

/** A loopback port free now. */
function freePort() {
  const s = Bun.serve({ fetch: () => new Response(), port: 0 });
  const port = s.port ?? 0;
  s.stop(true);
  return port;
}

const env = (vars: Record<string, string>) =>
  Object.entries(vars).map(([name, value]) => ({
    name,
    sensitive: false,
    value,
  }));

/** T3's provider instance for `provider`, its program and home made up here, its model endpoint the fake. */
function instanceOf(provider: Provider, modelsUrl: string) {
  const path = process.env.PATH ?? "/usr/bin:/bin";
  if (provider === "codex") {
    const home = join(dir, "codex-home");
    mkdirSync(home, { recursive: true });
    writeFileSync(
      join(home, "config.toml"),
      `model = "gpt-5.5"\nmodel_provider = "fake"\n[model_providers.fake]\nname = "fake"\nbase_url = "${modelsUrl}/v1"\nenv_key = "FAKE_KEY"\nwire_api = "responses"\n`
    );
    return {
      model: "gpt-5.5",
      value: {
        config: { binaryPath: CODEX, homePath: home },
        driver: "codex",
        enabled: true,
        environment: env({ FAKE_KEY: "made-up", PATH: path }),
      },
    };
  }
  if (provider === "claude") {
    const login = join(dir, "claude-login");
    mkdirSync(login, { recursive: true });
    writeFileSync(
      join(login, ".claude.json"),
      JSON.stringify({ hasCompletedOnboarding: true })
    );
    return {
      model: "claude-sonnet-4-5",
      value: {
        config: {
          binaryPath: CLAUDE,
          homePath: login,
          launchArgs: "--setting-sources=",
        },
        driver: "claudeAgent",
        enabled: true,
        environment: env({
          ANTHROPIC_API_KEY: "sk-made-up",
          ANTHROPIC_BASE_URL: modelsUrl,
          CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
          PATH: path,
        }),
      },
    };
  }
  const agentDir = join(dir, "pi-agent");
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(
    join(agentDir, "models.json"),
    JSON.stringify({
      providers: {
        fake: {
          api: "anthropic-messages",
          apiKey: "made-up",
          baseUrl: modelsUrl,
          models: [{ contextWindow: 200_000, id: "m1", maxTokens: 4096 }],
        },
      },
    })
  );
  return {
    model: "fake/m1",
    value: {
      config: { binaryPath: PI },
      driver: "pi",
      enabled: true,
      environment: env({
        PATH: path,
        PI_CODING_AGENT_DIR: agentDir,
        PI_OFFLINE: "1",
      }),
    },
  };
}

const programOf = { claude: CLAUDE, codex: CODEX, pi: PI } as const;

for (const provider of ["codex", "claude", "pi"] as const) {
  test.skipIf(!(BUILT && programOf[provider]))(
    `tool hooks on real ${provider}: in full-access every scripted call reaches the hook first; refused ones never run, the allowed read runs with the after-call note`,
    async () => {
      rmSync(work, { force: true, recursive: true });
      mkdirSync(work, { recursive: true });
      writeFileSync(join(work, "ALLOWED-READ.txt"), READ_TEXT);
      writeFileSync(join(work, "edit.txt"), "original");
      writeFileSync(join(work, "edit-pi.txt"), "original");
      // Never opened: the hook refuses Codex's look at it first.
      writeFileSync(join(work, "image.png"), "not an image");
      rmSync(log, { force: true });
      const policy = join(dir, "policy.ts");
      writeFileSync(policy, POLICY);
      const mcp = join(dir, "mcp-server.ts");
      writeFileSync(mcp, MCP_SERVER);
      const models = fakeModels(provider);
      const base = join(dir, `t3-${provider}`);
      mkdirSync(join(base, "userdata"), { recursive: true });
      // Kept by Life's settings writer: what it does not hold stays as stored.
      writeFileSync(
        join(base, "userdata", "settings.json"),
        JSON.stringify({
          toolHooks: [
            { argv: [process.execPath, policy], event: "preToolUse" },
            { argv: [process.execPath, policy], event: "postToolUse" },
          ],
        })
      );
      const instance = instanceOf(provider, models.url);
      const server = await startT3Server(REAL_T3_SERVER_DEPS, {
        base,
        files: embeddedT3FilesOf(BUILT ?? ""),
        port: freePort(),
        settings: {
          mcpServers: {
            probe: {
              enabled: true,
              transport: {
                args: [mcp],
                command: process.execPath,
                env: [],
                type: "stdio",
              },
            },
          },
          providerInstances: { [provider]: instance.value },
        },
      });
      const client = t3ClientOf(
        { bootstrapSecret: server.bootstrapSecret, url: server.url },
        REAL_T3_CLIENT_DEPS
      );
      const projectId = `life-hooks-${provider}`;
      const outcomes: Record<string, { why?: string; ok: boolean }> = {};
      try {
        await client.createProject(projectId, "Hooks", work);
        for (const scenario of Object.keys(SCENARIOS[provider])) {
          const threadId = randomUUID();
          const messageId = randomUUID();
          const ended = Promise.withResolvers<{ ok: boolean; why?: string }>();
          const follower = runFollowerOf(messageId, {
            begun: () => undefined,
            ended: (end) => ended.resolve(end),
            toolStarted: () => undefined,
            update: () => undefined,
            used: () => undefined,
          });
          await client.launch({
            generateTitle: false,
            initialMessage: {
              attachments: [],
              messageId,
              text: `SCEN-${scenario} go`,
            },
            interactionMode: "default",
            modelSelection: {
              instanceId: provider,
              model: instance.model,
              options: [],
            },
            projectId,
            runtimeMode: "full-access",
            threadId,
            title: scenario,
            workspaceStrategy: { type: "root" },
          });
          const unfollow = client.follow(threadId, (item) =>
            follower.hear(item)
          );
          outcomes[scenario] = await Promise.race([
            ended.promise,
            Bun.sleep(120_000).then(() => ({ ok: false, why: "timed out" })),
          ]);
          unfollow();
        }
      } finally {
        client.close();
        await server.stop();
        models.server.stop(true);
      }
      const calls = existsSync(log)
        ? readFileSync(log, "utf8")
            .trim()
            .split("\n")
            .map((l) => HOOK_CALL.parse(JSON.parse(l)))
        : [];
      const resultsOf = (scenario: string) =>
        models.heard
          .filter(
            (h) =>
              h.body.includes(`SCEN-${scenario}`) && HAS_RESULT.test(h.body)
          )
          .map((h) => h.body)
          .join("\n");
      // Each scenario's outcome: the refusal back at the model, or the allowed read's text and after-call note.
      const observed = Object.fromEntries(
        Object.keys(SCENARIOS[provider]).map((s) => [
          s,
          {
            noted: resultsOf(s).includes(NOTE),
            read: resultsOf(s).includes(READ_TEXT),
            refused: resultsOf(s).includes(REFUSED),
          },
        ])
      );
      const expected = Object.fromEntries(
        Object.keys(SCENARIOS[provider]).map((s) => [
          s,
          s === "read"
            ? { noted: true, read: true, refused: false }
            : // The subagent's launch is allowed and noted; its own call is refused, below.
              {
                noted: s === "subagent",
                read: false,
                refused: s !== "subagent",
              },
        ])
      );
      expect(observed).toEqual(expected);
      // Nothing refused ran; every call named its thread and a kind.
      expect(
        ["shell", "write", "patch", "mcp", "subagent"].filter((name) =>
          existsSync(marker(`${name}-${provider}`))
        )
      ).toEqual([]);
      expect(calls.every((c) => KINDS.includes(c.kind))).toBe(true);
      expect(new Set(calls.map((c) => c.threadId)).size).toBe(
        Object.keys(SCENARIOS[provider]).length
      );
      expect(
        calls.some(
          (c) =>
            c.kind === "shell" &&
            JSON.stringify(c.input).includes("gog gmail send")
        )
      ).toBe(true);
      // An MCP write on Codex and Claude Code (Pi gets no servers from T3's settings).
      expect(
        calls.some(
          (c) => c.kind === "mcp" && c.toolName.startsWith("mcp__probe__")
        )
      ).toBe(provider !== "pi");
      // Claude Code's subagent: its own call reaches the hook as a subagent's and is refused.
      expect(
        calls.some((c) => c.isSubagent && c.toolName === "Bash") &&
          models.heard.some(
            (h) =>
              h.body.includes("SUBAGENT-claude") && h.body.includes(REFUSED)
          )
      ).toBe(provider === "claude");
      // Codex's web search runs at OpenAI, out of any hook's reach: it is off.
      expect(
        models.heard.some(
          (h) =>
            h.path.endsWith("/responses") && h.body.includes('"web_search"')
        )
      ).toBe(false);
    },
    900_000
  );
}
