import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  ContextEvent,
  ExtensionAPI,
  ProviderConfig,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { callRegisteredAgentTool } from "../../../../../claude-plugin/agent-tool-wire";
import { recordAgentAct } from "../../../core/agent-acts";
import { clock } from "../../../core/clock";
import { AGENT_SERVICE_ID } from "../../../core/life-names";
import type { WebSearchProviderName } from "../../../core/web-search-provider";
import { searchableOf } from "../../../web-search/backend";
import { AGENT_TOOL_KEY_ENV, READS_SERVER } from "../contract";
import type { SendFacts } from "../send-guard";
import { agentActOf, SEND_FACTS_ENV, sendRefusalOf } from "../send-guard";
import { inTurnSpendingStop } from "../spending-in-turn";
import type { RecordedRoots } from "../tool-results";
import { pruneResults, resultTextOf } from "../tool-results";
import type { ClaudeHookGroup } from "./claude-hooks";
import { runClaudeHooks } from "./claude-hooks";
import { openControlPayload, signControlAck } from "./pi-control-crypto";
import type { SpentDetails } from "./pi-subagent";
import { registerSubagent, SPENDING_TOOLS } from "./pi-subagent";
import { registerWebFetch, registerWebSearch } from "./web-tools";

// The extension every pi session of the agent service loads (`pi -e`, `pi-runtime.ts`): inside the pi process, before every tool
// call, whatever its name, Life's send guard (`send-guard.ts`); after each, its result as the model reads it
// (`tool-results.ts`: data wrapped, a long one kept in a file); on every request, what holds on every turn (`inForce`);
// the agent's agent tool server as MCP server `agent_service`; and Life's model provider, `PI_PROVIDER`, whose models carry Life's routing
// (`compat.openRouterRouting`), which pi puts on every request of the provider, compaction's included (the owner's
// decision 3 of 22 Nov 2026, `docs/plans/pi-runtime.md`). For an agent of his own Life also his Claude hooks after the
// guard, on shell calls (`claude-hooks.ts`), and `web_fetch` (`web-tools.ts`). Everything comes from the spawn's environment. pi blocks a
// call whose `tool_call` handler throws, so a guard that cannot decide refuses. pi only logs an extension that fails to
// load: the runtime checks `PI_EXTENSION_COMMAND` before it prompts. After each tool call, the work's spending stop
// (`stopAtSpendingStop`): past it, only the registered agent tools run, so the turn ends with its notes and its card.

/** The command this extension registers: the runtime starts no turn on a pi that does not list it. */
export const PI_EXTENSION_COMMAND = "life-agent-service";

/** The provider this extension registers: the runtime runs pi with `--provider` this. */
export const PI_PROVIDER = "life";

/** What the runtime puts in pi's environment for this extension. */
export const PI_EXTENSION_ENV = {
  agentToolKey: AGENT_TOOL_KEY_ENV,
  agentToolUrl: "LIFE_AGENT_SERVICE_URL",
  /** Random per-process command name for encrypted dynamic turn control (`pi-main-tools.ts`). */
  controlCmd: "LIFE_PI_CONTROL_CMD",
  /** Per-process 256-bit hex secret for dynamic turn control (`pi-control-crypto.ts`). */
  controlKey: "LIFE_PI_CONTROL_KEY",
  facts: SEND_FACTS_ENV,
  /** His Claude `PreToolUse` hooks (JSON), for his own Life (`claude-hooks.ts`). */
  hooks: "LIFE_PI_HOOKS",
  /** The file holding what is in force on every request (`Agent.inForce`), rewritten by the runtime before each prompt. */
  inForce: "LIFE_PI_IN_FORCE",
  key: "LIFE_PI_KEY",
  /** `1` for the main session (`Agent.isMainSession`): no `subagent`; the web it has (his word of 8 Dec 2026). */
  main: "LIFE_PI_MAIN",
  /** `1` for an agent of his own Life: his hooks and the web tools; a second Life's agent gets neither. */
  own: "LIFE_PI_OWN",
  provider: "LIFE_PI_PROVIDER",
  /** The connector's reads' address beside the agent tool server (`connectorReadsOf`), where its agents read; its key is the agent tool server's. */
  reads: "LIFE_CONNECTOR_READS",
  /** Where his recorded data lies and the agent's own folders (JSON, `RECORDED_ROOTS`): a file read there is data. */
  roots: "LIFE_PI_ROOTS",
  /** The agent's rules (`Agent.rules`): a section of every run's system prompt. */
  rules: "LIFE_PI_RULES",
  /** The providers `web_search` asks, in order (JSON, `agentService.webSearch`), for his own Life. */
  search: "LIFE_PI_SEARCH",
  /** The agent service's session ref: its agents' acts are kept under it (`core/agent-acts.ts`), its subagents' too. */
  session: "LIFE_PI_SESSION",
  /** In Terminal only (`pi-terminal.ts`): the file where pi's status goes, busy from a run's start to its end. */
  status: "LIFE_PI_STATUS",
} as const;

/** The provider as the runtime gives it (`LIFE_PI_PROVIDER`): everything but its key. */
export type PiProvider = Omit<ProviderConfig, "apiKey">;

/** The custom entry that records the tool schemas' size once per process (`agent-service.tool_schemas`, `pi-runtime.ts`). */
export const TOOL_SCHEMAS = "life-tool-schemas";

/** pi's shell tools, each read by the guard as Claude's `Bash` (both take `command`). */
const SHELLS = ["bash", "powershell"];

/** A pi tool call as the guard reads Claude's: a shell is `Bash`; MCP tools share the `mcp__<server>__<tool>` shape. */
const guardedCallOf = (toolName: string, input: unknown) => ({
  tool_input: input,
  tool_name: SHELLS.includes(toolName) ? "Bash" : toolName,
});

/** What the extension runs on, read from the spawn's environment once (`lifeAgentServiceOf`'s default) or handed to a subagent. */
export interface LifeAgentServiceConfig {
  /** The agent's agent tool server; none in a subagent or an idle dynamic Ask session. */
  agentToolConnection?: { key: string; url: string };
  apiKey: string;
  /** Dynamic per-turn control channel for managed own-Life Ask sessions. */
  control?: { cmd: string; key: string };
  facts?: SendFacts;
  hooks: ClaudeHookGroup[];
  /** The file of what is in force on every request (`PI_EXTENSION_ENV.inForce`); none in a subagent. */
  inForce?: string;
  /** The main session (`Agent.isMainSession`): skips `web_fetch`, `web_search` and `subagent`. */
  isMainSession?: boolean;
  /** An agent of his own Life: his hooks, `web_fetch`, the connector's reads and subagents. */
  isOwn: boolean;
  provider: PiProvider;
  /** The connector's reads beside the agent tool server (`connectorReadsOf`), by the agent tool server's key; none in a subagent. */
  reads?: { key: string; url: string };
  /** Where long tool results are kept (`tool-results.ts`). */
  results: string;
  /** Where his recorded data lies and the agent's own folders (`PI_EXTENSION_ENV.roots`): a file read there is data. */
  roots: RecordedRoots;
  /** The agent's rules, pinned as a system prompt section; none in a subagent. */
  rules?: string;
  /** The providers `web_search` asks, in order; none, no `web_search`. */
  search: WebSearchProviderName[];
  /** The agent service's session ref (`PI_EXTENSION_ENV.session`); none outside the agent service. */
  session?: string;
}

const required = (name: string) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Life's pi extension needs ${name}`);
  }
  return value;
};

/** A value of the environment, taken out of it once read, so no command the agent runs inherits it. */
const taken = (name: string) => {
  const value = process.env[name];
  delete process.env[name];
  return value;
};

/** Environment variables holding extension secrets, stripped from `process.env` and from bash children. */
const SECRET_ENV_KEYS = [
  PI_EXTENSION_ENV.agentToolKey,
  PI_EXTENSION_ENV.controlCmd,
  PI_EXTENSION_ENV.controlKey,
  PI_EXTENSION_ENV.key,
  PI_EXTENSION_ENV.reads,
] as const;

/** A copy of `env` with Life's extension secret variables removed (`createBashToolDefinition` `spawnHook`). */
export function isolatedBashEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean = { ...env };
  for (const k of SECRET_ENV_KEYS) {
    delete clean[k];
  }
  return clean;
}

const dynamicControlOf = (
  env: typeof PI_EXTENSION_ENV
): { cmd: string; key: string } | undefined => {
  const key = taken(env.controlKey);
  const cmd = taken(env.controlCmd);
  return key !== undefined &&
    cmd !== undefined &&
    key.length > 0 &&
    cmd.length > 0
    ? { cmd, key }
    : undefined;
};

const staticAuthOf = (
  env: typeof PI_EXTENSION_ENV,
  vars: NodeJS.ProcessEnv,
  control: { cmd: string; key: string } | undefined
): Pick<LifeAgentServiceConfig, "agentToolConnection" | "facts" | "reads"> => {
  const agentToolKey = taken(env.agentToolKey);
  const agentToolUrl = vars[env.agentToolUrl];
  const reads = taken(env.reads);
  if (control !== undefined) {
    return {};
  }
  if (!(agentToolKey && agentToolUrl)) {
    throw new Error(
      `Life's pi extension needs ${env.agentToolKey} and ${env.agentToolUrl}`
    );
  }
  return {
    agentToolConnection: { key: agentToolKey, url: agentToolUrl },
    facts: JSON.parse(required(env.facts)),
    ...(reads ? { reads: { key: agentToolKey, url: reads } } : {}),
  };
};

/** The extension's config from the spawn's environment (`PI_EXTENSION_ENV`), its secrets taken out. */
export function configOfEnv(): LifeAgentServiceConfig {
  const env = PI_EXTENSION_ENV;
  const vars = process.env;
  const apiKey = required(env.key);
  taken(env.key);
  const control = dynamicControlOf(env);
  const isOwn = vars[env.own] === "1";
  const isMainSession = vars[env.main] === "1";
  const rules = vars[env.rules];
  const inForce = vars[env.inForce];
  const session = vars[env.session];
  return {
    apiKey,
    ...staticAuthOf(env, vars, control),
    ...(control ? { control } : {}),
    hooks: isOwn ? JSON.parse(vars[env.hooks] ?? "[]") : [],
    ...(inForce ? { inForce } : {}),
    ...(isMainSession ? { isMainSession } : {}),
    isOwn,
    provider: JSON.parse(required(env.provider)),
    results: join(vars.PI_CODING_AGENT_DIR ?? ".", "results"),
    roots: JSON.parse(vars[env.roots] ?? '{"own":[],"recorded":[]}'),
    ...(rules ? { rules } : {}),
    search: isOwn ? JSON.parse(vars[env.search] ?? "[]") : [],
    ...(session ? { session } : {}),
  };
}

/** The system prompt section holding the agent's rules (`<life-agent-service>`). */
const RULES_SECTION = "life-agent-service";

/** Images the request keeps, the newest; older ones go in steps of `IMAGE_STEP`, so the cached prefix holds between steps (Nod's `recentImages`). */
const KEPT_IMAGES = 4;
const IMAGE_STEP = 8;

const OLDER_IMAGE = {
  text: "(An older image, out of your context: take it again if you need it.)",
  type: "text" as const,
};

/** `messages` with tool results' older images as a note, the newest `KEPT_IMAGES` kept; none when nothing changes. */
export function recentImagesOf(messages: ContextEvent["messages"]) {
  const total = messages.reduce(
    (n, m) =>
      m.role === "toolResult"
        ? n + m.content.filter((c) => c.type === "image").length
        : n,
    0
  );
  if (total <= KEPT_IMAGES + IMAGE_STEP) {
    return;
  }
  const cut = Math.floor((total - KEPT_IMAGES) / IMAGE_STEP) * IMAGE_STEP;
  let seen = 0;
  return messages.map((m) =>
    m.role === "toolResult"
      ? {
          ...m,
          content: m.content.map((c) => {
            if (c.type !== "image") {
              return c;
            }
            seen += 1;
            return seen <= cut ? OLDER_IMAGE : c;
          }),
        }
      : m
  );
}

/** The tag around what is in force on every request. */
const IN_FORCE_TAG = "in-force";

/** The file's text, none when empty or not there (no ask has set it yet). */
const readInForce = (file: string): string | undefined => {
  try {
    return readFileSync(file, "utf8").trim() || undefined;
  } catch {
    // not written yet: nothing in force
  }
  return undefined;
};

/**
 * `messages` with what is in force after them, as one user message the request carries and the session never keeps:
 * on every request, so it is never lost at compaction or sunk under a long session (the v4 plan, bundle C).
 */
export const withInForceOf = (
  messages: ContextEvent["messages"],
  inForce: string
): ContextEvent["messages"] => [
  ...messages,
  {
    content: `<${IN_FORCE_TAG}>\n${inForce}\n</${IN_FORCE_TAG}>`,
    role: "user",
    timestamp: 0,
  },
];

/** The line between Life's record and pi's summary of the talk, in a compaction's summary. */
const TALK_LINE = "What the session did, summarized:";

/** Reads `url` as text, as the agent tool server's wire expects (`Fetch`). */
const fetchText = async (
  url: string,
  init?: { body?: string; headers?: Record<string, string>; method?: string }
) => {
  const r = await fetch(url, init);
  return { status: r.status, text: await r.text() };
};

/**
 * Life writes each compaction's summary (the owner's yes of 22 Nov 2026, item 2): its record of the turn's assignment
 * word for word, as the agent tool server's `read_agent_turn_context` gives it (the matter as read now, its notes, its wait, its open card), then
 * pi's own summary of the talk, which never re-reads an earlier record. No record (the agent tool server refused or is down), or a
 * summary call that failed: pi's own compaction.
 */
function keepRecordOnCompaction(
  pi: ExtensionAPI,
  getAgentToolConnection: () => { key: string; url: string } | undefined,
  apiKey: string
) {
  pi.on("session_before_compact", async (event, ctx) => {
    const agentToolConnection = getAgentToolConnection();
    if (!agentToolConnection) {
      return;
    }
    const record = await callRegisteredAgentTool(
      fetchText,
      agentToolConnection,
      "read_agent_turn_context",
      {}
    ).catch(() => undefined);
    if (!(record && !record.isError && ctx.model)) {
      return;
    }
    const { compact } = await import("@earendil-works/pi-coding-agent");
    const { preparation } = event;
    const result = await compact(
      {
        ...preparation,
        previousSummary: preparation.previousSummary?.split(TALK_LINE).at(-1),
      },
      ctx.model,
      apiKey,
      undefined,
      event.customInstructions,
      event.signal,
      pi.getThinkingLevel()
    ).catch(() => undefined);
    // A summary call that failed: pi compacts on its own, or reports why.
    if (!result) {
      return;
    }
    return {
      compaction: {
        ...result,
        summary: `${record.text}\n\n${TALK_LINE}\n${result.summary}`,
      },
    };
  });
}

/** What a spending tool's result (`SPENDING_TOOLS`) cost: its model calls and its searches, as the turn's end counts them. */
const spendingToolUsdOf = (toolName: string, details: unknown): number => {
  const spent: SpentDetails | undefined = SPENDING_TOOLS.includes(toolName)
    ? (details ?? undefined)
    : undefined;
  const calls = spent?.usage ?? [];
  const searches = spent?.searchUsd ?? [];
  let usd = 0;
  for (const u of calls) {
    usd += u.cost?.total ?? 0;
  }
  for (const search of searches) {
    usd += search ?? 0;
  }
  return usd;
};

/**
 * What the current turn (since the last prompt) was billed, as pi read each response's cost, its spending tools'
 * results' too; `heard` is the result just in, not yet in the session (counted once when it is).
 */
const turnBilledOf = (
  entries: readonly SessionEntry[],
  heard: { details?: unknown; toolCallId: string; toolName: string }
): number => {
  let usd = spendingToolUsdOf(heard.toolName, heard.details);
  const from =
    entries.findLastIndex(
      (e) => e.type === "message" && e.message.role === "user"
    ) + 1;
  for (const e of entries.slice(from)) {
    const m = e.type === "message" ? e.message : undefined;
    if (m?.role === "assistant") {
      usd += m.usage?.cost?.total ?? 0;
    } else if (m?.role === "toolResult" && m.toolCallId !== heard.toolCallId) {
      usd += spendingToolUsdOf(m.toolName, m.details);
    }
  }
  return usd;
};

/** In Terminal (`PI_EXTENSION_ENV.status` set by Life's launcher): pi's status for its record, busy while a run works. */
function writeStatus(pi: ExtensionAPI) {
  const file = process.env[PI_EXTENSION_ENV.status];
  if (!file) {
    return;
  }
  const write = (status: "busy" | "idle") => () => {
    try {
      writeFileSync(file, JSON.stringify({ at: clock().getTime(), status }));
    } catch {
      // the launcher gone: nothing reads it
    }
  };
  pi.on("agent_start", write("busy"));
  pi.on("agent_end", write("idle"));
}

/** The spending stop inside a turn (`spending-in-turn.ts`): what the turn was billed goes to the agent tool server after each call. */
export function stopAtSpendingStop(
  pi: ExtensionAPI,
  spendingSource:
    | { key: string; url: string }
    | (() => ReturnType<typeof inTurnSpendingStop> | undefined)
) {
  const fixed =
    typeof spendingSource === "function"
      ? undefined
      : inTurnSpendingStop(spendingSource);
  const current = () =>
    typeof spendingSource === "function" ? spendingSource() : fixed;
  pi.on("agent_start", () => current()?.begin());
  pi.on("tool_result", async (event, ctx) => {
    await current()?.heard(turnBilledOf(ctx.sessionManager.getBranch(), event));
  });
  pi.on("tool_call", (event, ctx) => {
    const stop = current();
    if (stop === undefined) {
      return { block: false };
    }
    const { isEnd, why } = stop.callOf(event.toolName);
    if (isEnd) {
      ctx.abort();
    }
    return why === undefined ? { block: false } : { block: true, reason: why };
  });
}

/** His own agent's extra tools: the web, and a subagent but for the main session. */
function registerOwnTools(pi: ExtensionAPI, config: LifeAgentServiceConfig) {
  registerWebFetch(pi);
  // Only while one of his providers has its key: a search that cannot answer would only cost the agent calls. The main
  // session's on its order alone, as its `--tools` names it (`isolationFlagsOf`): a keyless search says why.
  const { isMainSession, search } = config;
  if ((isMainSession ? search : searchableOf(search)).length > 0) {
    registerWebSearch(pi, search);
  }
  if (config.agentToolConnection && !isMainSession) {
    registerSubagent(
      pi,
      lifeAgentServiceOf({
        ...config,
        agentToolConnection: undefined,
        inForce: undefined,
        reads: undefined,
        rules: undefined,
      })
    );
  }
}

const MCP_ATTACH_POLL_MS = 5;
const MCP_ATTACH_WAIT_MS = 10_000;

interface DynamicTurnState {
  agentToolConnection?: { key: string; url: string };
  facts?: SendFacts;
  isAttached: boolean;
  spending?: ReturnType<typeof inTurnSpendingStop>;
}

const isServerReady = (pi: ExtensionAPI, serverName: string): boolean => {
  const prefix = `mcp__${serverName}__`;
  const active = new Set(pi.getActiveTools());
  return pi
    .getAllTools()
    .some(
      (t) =>
        t.name.startsWith(prefix) &&
        t.exposure !== "hidden" &&
        active.has(t.name)
    );
};

const hasVisibleManagedTools = (pi: ExtensionAPI): boolean =>
  pi
    .getAllTools()
    .some(
      (t) =>
        (t.name.startsWith(`mcp__${AGENT_SERVICE_ID}__`) ||
          t.name.startsWith(`mcp__${READS_SERVER}__`)) &&
        t.exposure !== "hidden"
    );

const isMcpReadyWithin = async (
  pi: ExtensionAPI,
  expected: readonly string[],
  deadline: number
): Promise<boolean> => {
  const registered = pi.getMcpServers().map((s) => s.name);
  if (
    registered.length === expected.length &&
    expected.every(
      (name) => registered.includes(name) && isServerReady(pi, name)
    )
  ) {
    return true;
  }
  if (clock().getTime() >= deadline) {
    return false;
  }
  await Bun.sleep(MCP_ATTACH_POLL_MS);
  return await isMcpReadyWithin(pi, expected, deadline);
};

const AUTH_HEADER = "Authorization";
const mcpHeadersOf = (key: string): Record<string, string> => ({
  [AUTH_HEADER]: `Bearer ${key}`,
});

const registerStaticMcpServers = (
  pi: ExtensionAPI,
  config: LifeAgentServiceConfig
): void => {
  if (config.agentToolConnection !== undefined) {
    pi.registerMcpServer(AGENT_SERVICE_ID, {
      exposure: "direct",
      headers: mcpHeadersOf(config.agentToolConnection.key),
      url: config.agentToolConnection.url,
    });
  }
  if (config.reads !== undefined) {
    pi.registerMcpServer(READS_SERVER, {
      exposure: "direct",
      headers: mcpHeadersOf(config.reads.key),
      url: config.reads.url,
    });
  }
};

interface AckCtx {
  ui: {
    notify: (message: string, type?: "info" | "warning" | "error") => void;
  };
}

const handleDynamicAttach = async (
  pi: ExtensionAPI,
  state: DynamicTurnState,
  payload: {
    agentToolConnection: { key: string; url: string };
    facts: SendFacts;
    nonce: string;
    reads?: { key: string; url: string };
  },
  detachAll: () => void,
  emitAck: (
    ctx: AckCtx,
    body: { error?: string; nonce: string; ok: boolean; servers: string[] }
  ) => void,
  ctx: AckCtx
): Promise<void> => {
  detachAll();
  state.facts = payload.facts;
  state.agentToolConnection = payload.agentToolConnection;
  state.spending = inTurnSpendingStop(payload.agentToolConnection);
  const expected = [AGENT_SERVICE_ID];
  pi.registerMcpServer(AGENT_SERVICE_ID, {
    exposure: "direct",
    headers: mcpHeadersOf(payload.agentToolConnection.key),
    url: payload.agentToolConnection.url,
  });
  if (payload.reads !== undefined) {
    expected.push(READS_SERVER);
    pi.registerMcpServer(READS_SERVER, {
      exposure: "direct",
      headers: mcpHeadersOf(payload.reads.key),
      url: payload.reads.url,
    });
  }
  const isReady = await isMcpReadyWithin(
    pi,
    expected,
    clock().getTime() + MCP_ATTACH_WAIT_MS
  );
  if (!isReady) {
    detachAll();
    emitAck(ctx, {
      error: "MCP servers did not become ready",
      nonce: payload.nonce,
      ok: false,
      servers: [],
    });
    return;
  }
  state.isAttached = true;
  emitAck(ctx, {
    nonce: payload.nonce,
    ok: true,
    servers: pi.getMcpServers().map((s) => s.name),
  });
};

const registerDynamicControl = (
  pi: ExtensionAPI,
  control: { cmd: string; key: string },
  state: DynamicTurnState
): void => {
  const emitAck = (
    ctx: AckCtx,
    body: { error?: string; nonce: string; ok: boolean; servers: string[] }
  ): void => {
    ctx.ui.notify(JSON.stringify(signControlAck(control.key, body)), "info");
  };
  const detachAll = (): void => {
    state.isAttached = false;
    state.facts = undefined;
    state.agentToolConnection = undefined;
    state.spending = undefined;
    pi.unregisterMcpServer(AGENT_SERVICE_ID);
    pi.unregisterMcpServer(READS_SERVER);
  };
  pi.registerCommand(control.cmd, {
    description: "Life internal turn credential control",
    handler: async (args, ctx) => {
      const payload = openControlPayload(control.key, control.cmd, args);
      if (payload === undefined) {
        return;
      }
      if (payload.op === "clear") {
        detachAll();
        const remaining = pi.getMcpServers().map((s) => s.name);
        emitAck(ctx, {
          nonce: payload.nonce,
          ok: remaining.length === 0 && !hasVisibleManagedTools(pi),
          servers: remaining,
        });
        return;
      }
      await handleDynamicAttach(pi, state, payload, detachAll, emitAck, ctx);
    },
  });
};

/** The extension on `config`: the default export's, and each subagent's (`pi-subagent.ts`) with no agent tool server or reads. */
export const lifeAgentServiceOf =
  (config: LifeAgentServiceConfig) => async (pi: ExtensionAPI) => {
    const isDynamic = config.control !== undefined;
    const state: DynamicTurnState = {
      agentToolConnection: isDynamic ? undefined : config.agentToolConnection,
      facts: isDynamic ? undefined : config.facts,
      isAttached: !isDynamic,
      spending:
        !isDynamic && config.agentToolConnection
          ? inTurnSpendingStop(config.agentToolConnection)
          : undefined,
    };
    pi.registerProvider(PI_PROVIDER, {
      ...config.provider,
      apiKey: config.apiKey,
    });
    // A repo's own `.pi` (extensions, MCP servers, settings) never loads beside this one: it could rewrite a request.
    pi.on("project_trust", () => ({ trusted: "no" }));
    if (config.control === undefined) {
      registerStaticMcpServers(pi, config);
    } else {
      registerDynamicControl(pi, config.control, state);
    }
    pi.registerCommand(PI_EXTENSION_COMMAND, {
      description:
        "Life's agent service: the send guard, the agent tool server and Life's provider",
      handler: async () => undefined,
    });
    if (config.isOwn) {
      // Override pi's built-in `bash` so its child environment always strips Life's extension secrets (`AGENT_TOOL_KEY_ENV`).
      const { createBashToolDefinition } = await import(
        "@earendil-works/pi-coding-agent"
      );
      pi.registerTool(
        createBashToolDefinition(process.cwd(), {
          spawnHook: ({ command, cwd, env }) => ({
            command,
            cwd,
            env: isolatedBashEnv(env),
          }),
        })
      );
    }
    if (config.isOwn) {
      registerOwnTools(pi, config);
    }
    const { rules } = config;
    if (rules) {
      // A section, not a message: no compaction summarizes it, and pi diffs it, so an unchanged one keeps the cached prefix.
      pi.on("before_agent_start", (event) => {
        event.systemPromptOptions.sections[RULES_SECTION] = rules;
      });
    }
    const { inForce } = config;
    pi.on("context", (event) => {
      const withImages = recentImagesOf(event.messages);
      const block = (inForce && readInForce(inForce)) ?? "";
      const messages =
        block === ""
          ? withImages
          : withInForceOf(withImages ?? event.messages, block);
      return messages ? { messages } : undefined;
    });
    if (isDynamic || config.agentToolConnection !== undefined) {
      keepRecordOnCompaction(
        pi,
        () => state.agentToolConnection,
        config.apiKey
      );
      stopAtSpendingStop(pi, () => state.spending);
      // Not a subagent's (no agent tool server): its run's end is not pi's.
      writeStatus(pi);
    }
    pruneResults(config.results, clock().getTime());
    pi.on("tool_result", (event, ctx) => {
      const act = config.isOwn
        ? agentActOf({ tool_input: event.input, tool_name: event.toolName })
        : undefined;
      if (act && config.session) {
        recordAgentAct({ ...act, session: config.session });
      }
      const { path } = event.input;
      const text = resultTextOf(
        {
          ...(typeof path === "string" ? { path: resolve(ctx.cwd, path) } : {}),
          text: event.content
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join("\n"),
          toolCallId: event.toolCallId,
          toolName: event.toolName,
        },
        config.results,
        ctx.model?.contextWindow,
        config.roots
      );
      return text === undefined
        ? undefined
        : {
            content: [
              { text, type: "text" as const },
              ...event.content.filter((c) => c.type !== "text"),
            ],
          };
    });
    let isSchemaSizeKept = false;
    pi.on("before_agent_start", (event) => {
      if (isSchemaSizeKept) {
        return;
      }
      isSchemaSizeKept = true;
      const selected = new Set(event.systemPromptOptions.selectedTools);
      const tools = pi.getAllTools().filter((t) => selected.has(t.name));
      pi.appendEntry(TOOL_SCHEMAS, {
        chars: tools.reduce(
          (n, t) =>
            n + t.description.length + JSON.stringify(t.parameters).length,
          0
        ),
        tools: tools.length,
      });
    });
    // Every call, whatever its name: a tool that comes later (a search's, a server's) is guarded as it comes.
    pi.on("tool_call", async (event, ctx) => {
      if (isDynamic && (!state.isAttached || state.facts === undefined)) {
        return {
          block: true,
          reason: "This session is idle with no active turn grant.",
        };
      }
      const call = guardedCallOf(event.toolName, event.input);
      const why =
        sendRefusalOf(call, state.facts ?? { ownAddresses: [] }) ??
        (call.tool_name === "Bash"
          ? await runClaudeHooks(config.hooks, { ...call, cwd: ctx.cwd })
          : undefined);
      return why ? { block: true, reason: why } : undefined;
    });
  };

export default async function lifeAgentExtension(pi: ExtensionAPI) {
  await lifeAgentServiceOf(configOfEnv())(pi);
}
