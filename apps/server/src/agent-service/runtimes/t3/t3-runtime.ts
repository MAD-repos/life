import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { cliEnv } from "../../../core/cli-env";
import { sha256Hex } from "../../../core/hash";
import { log } from "../../../core/log";
import { errorOf } from "../../../core/log-line";
import { LIFE_CODE_DIR } from "../../../core/paths";
import { isOwnLife } from "../../../core/platform";
import { AGENT_TOOL_PORT } from "../../../host/connector/connector-http";
import {
  managedModelOf,
  resolveManagedCodex,
} from "../../../models/runtime-auth";
import { isReadingThisLife } from "../connector-reads";
import type { Run, RunEnd, Runtime, Update } from "../contract";
import { PrePromptCancelled, SessionLive } from "../contract";
import { readGuardEnv } from "../send-guard-env";
import { TURN_CREDENTIAL_PREFIX } from "../session-tool-credentials";
import {
  CALLS_PAST_STOP,
  inTurnSpendingStop,
  runningUsdOf,
} from "../spending-in-turn";
import type { T3Client, T3Endpoint } from "./t3-client";
import { REAL_T3_CLIENT_DEPS, T3CallFailed, t3ClientOf } from "./t3-client";
import {
  codexHookArgsOf,
  readCodexHooksTrust,
  writeCodexHome,
  writeCodexInstructions,
} from "./t3-codex-home";
import { piBillOf, piInstanceOf, piTurnOf } from "./t3-pi";
import { runFollowerOf } from "./t3-run-events";
import type { T3LifeSettings, T3Server } from "./t3-server";
import {
  EMBEDDED_T3_BASE,
  REAL_T3_SERVER_DEPS,
  startT3Server,
} from "./t3-server";
import { armT3Tools, disarmT3Tools, t3BridgeSecret } from "./t3-tool-claims";
import type { T3ToolDoor } from "./t3-tool-wire";
import { T3_CLAIM_PATH, T3_TOOL_ENV } from "./t3-tool-wire";
import { T3ProviderThread, t3RowsOf } from "./t3-wire";

// The Codex and Pi runtimes through the embedded T3 server (`plan/2026-12-18-t3-cutover.md`, step 1.3), Life's one
// executor of an agent's turn. T3 runs the agent; Life gives it its rules, its message and its tools, and holds what is
// Life's: the per-turn tool authority (`t3-tool-claims.ts`), the send guard (Codex hooks or Pi's extension)
// and the in-turn spending stop (`spending-in-turn.ts`). The server starts on the first need and is this process's
// child (`t3-server.ts`); a session is one T3 thread (its `ref`), each turn one T3 run started by the message Life
// dispatched (its id names the run). After each run ends, the thread's provider is unloaded (`provider-session.detach`)
// and the next turn waits for that: its load starts a fresh tool bridge, which can claim only the next turn's
// credential. A worker's turn (`start`, `send`) runs the same path as the main session's (`talk`), on its own thread.

/** What the runtime touches outside itself; tests give fakes, so no unit test starts T3 or Codex. */
export interface T3RuntimeDeps {
  clientOf: (endpoint: T3Endpoint) => T3Client;
  /** The default model when the agent names none. */
  defaultModel: () => string;
  newId: () => string;
  /** What the server runs for Life (its Codex instance and Life's tool bridges), prepared once per server start. */
  prepare: () => Promise<T3LifeSettings & { codexHome: string }>;
  /** The in-turn spending stop of a turn under `agentToolConnection`. */
  spendingStop: typeof inTurnSpendingStop;
  start: (
    settings: T3LifeSettings
  ) => Promise<Pick<T3Server, "bootstrapSecret" | "exited" | "stop" | "url">>;
  /** What a running turn cost so far at its model's list price. */
  usdOf: (model: string, usage: Parameters<typeof runningUsdOf>[2]) => number;
  /** Writes the agent's standing rules where Codex reads them as each turn loads its thread. */
  writeRules: (codexHome: string, rules: string) => void;
}

/** The bridge script: bundled under the app's resources (`scripts/packaging/helper.ts`), the source in a checkout. */
const SHIM = ["js", "ts"]
  .map((e) =>
    join(
      LIFE_CODE_DIR,
      "apps",
      "server",
      "src",
      "agent-service",
      "runtimes",
      "t3",
      `t3-tool-shim.${e}`
    )
  )
  .find(existsSync);

/** The two tool servers every session gets, by the names its tools take (`mcp__<name>__<tool>`), as T3's stdio MCP servers. Pure but for the bridge secret. */
export function toolBridgesOf(
  shim: string,
  claimUrl: string
): Record<string, unknown> {
  const bridge = (door: T3ToolDoor) => ({
    enabled: true,
    transport: {
      args: [shim],
      command: process.execPath,
      env: [
        { name: "BUN_BE_BUN", value: "1" },
        { name: T3_TOOL_ENV.claimUrl, value: claimUrl },
        { name: T3_TOOL_ENV.door, value: door },
        // Sensitive: T3 keeps it from every client, its read-only viewer included.
        { name: T3_TOOL_ENV.secret, sensitive: true, value: t3BridgeSecret() },
      ],
      type: "stdio",
    },
  });
  return {
    agent_service: bridge("mcp"),
    // The connector's reads only where the agent tool server serves them (a demo's made-up Life has none).
    ...(isReadingThisLife() ? { life_connector: bridge("reads") } : {}),
  };
}

/** T3's Codex instance (`ProviderInstanceConfig`): Life's Codex, its home, its hooks, and the environment its tools run in. Pure. */
export function codexInstanceOf(o: {
  binary: string;
  env: Record<string, string>;
  home: string;
  hookArgs: string;
}) {
  return {
    config: { binaryPath: o.binary, homePath: o.home, launchArgs: o.hookArgs },
    driver: "codex",
    enabled: true,
    environment: Object.entries(o.env).map(([name, value]) => ({
      name,
      sensitive: false,
      value,
    })),
  };
}

/** The real preparation: Life's managed Codex, its home under T3's base, the guard's trust and environment. */
async function prepareReal(): Promise<T3LifeSettings & { codexHome: string }> {
  const codex = await resolveManagedCodex();
  const pi = piInstanceOf();
  if (!(codex.ok || pi)) {
    throw new Error(codex.message);
  }
  if (SHIM === undefined) {
    throw new Error(
      "Life's T3 tool bridge is missing: no agent starts without its tools"
    );
  }
  const home = join(EMBEDDED_T3_BASE, "codex");
  const instances: Record<string, unknown> = pi ? { pi } : {};
  if (codex.ok) {
    writeCodexHome(home, undefined, isOwnLife());
    const binary = codex.binary.stagedPath;
    const trust = await readCodexHooksTrust(binary, home);
    instances.codex = codexInstanceOf({
      binary,
      // His own Mac's: a full ask's shell runs as he does (his home, his PATH), with the guard's hook beside it.
      env: { ...cliEnv(), ...readGuardEnv() },
      home,
      hookArgs: codexHookArgsOf(trust),
    });
  }
  return {
    codexHome: home,
    mcpServers: toolBridgesOf(
      SHIM,
      `http://127.0.0.1:${AGENT_TOOL_PORT}${T3_CLAIM_PATH}`
    ),
    providerInstances: instances,
  };
}

export const REAL_T3_RUNTIME_DEPS: T3RuntimeDeps = {
  clientOf: (endpoint) => t3ClientOf(endpoint, REAL_T3_CLIENT_DEPS),
  defaultModel: () => managedModelOf(),
  newId: randomUUID,
  prepare: prepareReal,
  spendingStop: inTurnSpendingStop,
  start: (settings) => startT3Server(REAL_T3_SERVER_DEPS, { settings }),
  usdOf: (model, usage) => runningUsdOf("codex", model, usage),
  writeRules: (home, rules) =>
    writeCodexInstructions(home, rules, undefined, isOwnLife()),
};

/** A turn under way on a thread. */
interface Active {
  agentId: string;
  /** Ends the run now, with `end`, whatever T3 says next (its server lost). */
  cut: (end: RunEnd) => void;
  /** T3's run id, once T3 named it. */
  runId: () => string | undefined;
}

/** The server this process runs, once started. */
interface Running {
  client: T3Client;
  codexHome: string;
  instances: Record<string, unknown>;
  projects: Set<string>;
  server: Awaited<ReturnType<T3RuntimeDeps["start"]>>;
}

const linkOf = (threadId: string) => `t3-thread:${threadId}`;
const projectIdOf = (folder: string) =>
  `life-${sha256Hex(folder).slice(0, 16)}`;

/** The scope of the owner's own T3 app on the embedded server: it reads every thread, and acts in none. */
export const T3_VIEWER_SCOPES = ["orchestration:read"];

/** Logs a side step's failure that the run carries on without (a stop, a steer, an unload). */
const observed = (what: string) => (error: unknown) => {
  log("agent-service.runtime", {
    runtime: "codex",
    step: what,
    what: "t3.side_step_failed",
    ...errorOf(error),
  });
};

/** The Codex and Pi runtimes over the embedded T3 server; and the one-use pairing credential for his own T3 app, read-only. */
export function t3RuntimeOf(
  deps: T3RuntimeDeps = REAL_T3_RUNTIME_DEPS
): Runtime & {
  pi: Runtime;
  viewerCredential: () => Promise<{
    credential: string;
    expiresAt: string;
    url: string;
  }>;
} {
  let running: Promise<Running> | undefined;
  const active = new Map<string, Active>();
  /** Each thread's unload after its last run: the next turn on it waits for it. */
  const unloading = new Map<string, Promise<void>>();

  const up = () => {
    running ??= (async () => {
      const prepared = await deps.prepare();
      const server = await deps.start(prepared);
      const client = deps.clientOf({
        bootstrapSecret: server.bootstrapSecret,
        url: server.url,
      });
      const r: Running = {
        client,
        codexHome: prepared.codexHome,
        instances: prepared.providerInstances,
        projects: new Set(),
        server,
      };
      void server.exited.then((code) => {
        log("agent-service.runtime", {
          runtime: "codex",
          what: "t3.exited",
          why: String(code),
        });
        client.close();
        running = undefined;
        for (const a of active.values()) {
          a.cut({ ok: false, why: `the embedded T3 server ended (${code})` });
        }
      });
      return r;
    })();
    running.catch(() => {
      running = undefined;
    });
    return running;
  };

  /**
   * Unloads thread `threadId`'s provider (`provider-session.detach`, one per provider session it was loaded in): T3 runs the
   * unload before any later command's load of the thread, so the next turn's load starts a fresh tool bridge. Never
   * throws: a thread left loaded keeps its old bridge, whose credential is revoked (it fails closed).
   */
  const unload = async (client: T3Client, threadId: string) => {
    try {
      const sessions = new Set(
        t3RowsOf(
          T3ProviderThread,
          (await client.projection(threadId)).providerThreads
        ).flatMap((t) => (t.providerSessionId ? [t.providerSessionId] : []))
      );
      await Promise.all(
        [...sessions].map((providerSessionId) =>
          client.dispatch({
            providerSessionId,
            reason: "Life's turn ended",
            threadId,
            type: "provider-session.detach",
          })
        )
      );
    } catch (error) {
      log("agent-service.runtime", {
        runtime: "codex",
        thread: threadId,
        what: "t3.unload_failed",
        ...errorOf(error),
      });
    }
  };

  const stopRun = async (threadId: string) => {
    if (!active.has(threadId)) {
      return;
    }
    const r = await up();
    await r.client.dispatch({
      reason: "Life stopped the turn",
      stopDelegatedTasks: true,
      threadId,
      type: "thread.stop",
    });
  };

  function unavailable(r: Running, instanceId: "pi" | "codex") {
    if (r.instances[instanceId] !== undefined) {
      return;
    }
    return instanceId === "pi"
      ? "Pi needs its CLI, Life extension and OpenRouter key"
      : "Managed Codex unavailable";
  }

  const talk = async (
    instanceId: "pi" | "codex",
    ...[agent, ref, message, onUpdate, signal, isNew]: Parameters<
      Runtime["talk"]
    >
  ) => {
    // Both providers run full turns (his skills, instructions and servers): a read-only turn has no place on them
    // yet. A proven refusal before the prompt: its claim rolls back and its work waits, never closed for it.
    if (agent.power === "reads") {
      throw new PrePromptCancelled(
        "a read-only turn does not run on the embedded T3 yet"
      );
    }
    if (ref && active.has(ref)) {
      throw new SessionLive(`session ${ref} runs a turn`);
    }
    const r = await up();
    if (ref) {
      await unloading.get(ref);
    }
    if (signal?.aborted) {
      throw new PrePromptCancelled("cancelled");
    }
    const threadId = ref && !isNew ? ref : deps.newId();
    if (active.has(threadId)) {
      throw new SessionLive(`session ${threadId} runs a turn`);
    }
    const isPi = instanceId === "pi";
    if (
      isPi &&
      !agent.agentToolConnection.key.startsWith(TURN_CREDENTIAL_PREFIX)
    ) {
      throw new Error("Pi needs a managed turn");
    }
    const why = unavailable(r, instanceId);
    if (why !== undefined) {
      throw new Error(why);
    }
    const pi = isPi ? piTurnOf(agent.rules ?? "") : undefined;
    const bill = isPi ? piBillOf(threadId) : undefined;
    if (!isPi) {
      deps.writeRules(r.codexHome, agent.rules ?? "");
    }
    // A managed turn's revocable credential alone reaches Life's tools; a permanent key arms nothing.
    const isManaged = agent.agentToolConnection.key.startsWith(
      TURN_CREDENTIAL_PREFIX
    );
    if (isManaged) {
      armT3Tools(threadId, agent.id, agent.agentToolConnection.key, pi?.grant);
    }
    const model = pi ? pi.model : (agent.model ?? deps.defaultModel());
    const messageId = deps.newId();
    const text = agent.inForce
      ? `${agent.inForce.trim()}\n\n${message}`
      : message;
    const modelSelection = {
      instanceId,
      model: isPi ? "life/" + model : model,
      options: isPi
        ? [{ id: "thinking", value: agent.effort ?? "low" }]
        : agent.effort
          ? [{ id: "reasoningEffort", value: agent.effort }]
          : [],
    };

    const begun = Promise.withResolvers<void>();
    const ended = Promise.withResolvers<RunEnd>();
    // A run that ends before its model answers rejects `begun`; its caller reads `ended` for why.
    begun.promise.catch(observed("begun"));
    const spending = deps.spendingStop(agent.agentToolConnection);
    let stopLineAt: number | undefined;
    let toolsStarted = 0;
    let isEnded = false;
    let unfollow: (() => void) | undefined;

    const finish = (end: RunEnd) => {
      if (isEnded) {
        return;
      }
      isEnded = true;
      unfollow?.();
      active.delete(threadId);
      disarmT3Tools(threadId);
      begun.reject(
        new Error(end.why ?? "the run ended before its model answered")
      );
      const done = unload(r.client, threadId).finally(() => {
        if (unloading.get(threadId) === done) {
          unloading.delete(threadId);
        }
      });
      unloading.set(threadId, done);
      const billedUsd = bill?.();
      ended.resolve(
        end.usage && bill
          ? {
              ...end,
              usage: {
                ...end.usage,
                tokensIn: Math.max(
                  0,
                  end.usage.tokensIn - end.usage.tokensCached
                ),
                billedUsd,
              },
            }
          : end
      );
    };

    const follower = runFollowerOf(messageId, {
      begun: () => begun.resolve(),
      ended: finish,
      toolStarted: () => {
        toolsStarted += 1;
        if (
          stopLineAt !== undefined &&
          toolsStarted - stopLineAt > CALLS_PAST_STOP
        ) {
          stopRun(threadId).catch(observed("spending stop"));
        }
      },
      update: (u: Update) => onUpdate(u),
      used: (usage) => {
        spending
          .heard(
            isPi
              ? runningUsdOf("openrouter", model, usage)
              : deps.usdOf(model, usage)
          )
          .then((line) =>
            line !== undefined && stopLineAt === undefined && !isEnded
              ? line
              : undefined
          )
          .then((line) => {
            if (line !== undefined) {
              stopLineAt = toolsStarted;
              return steerInto(threadId, line);
            }
            return false;
          })
          .catch(observed("spending line"));
      },
    });
    active.set(threadId, {
      agentId: agent.id,
      cut: finish,
      runId: () => follower.runId,
    });

    try {
      if (threadId === ref) {
        await r.client.dispatch({
          attachments: [],
          createdBy: "user",
          creationSource: "server",
          dispatchMode: { type: "start_immediately" },
          messageId,
          modelSelection,
          text,
          threadId,
          type: "message.dispatch",
        });
      } else {
        const projectId = projectIdOf(agent.folder);
        if (!r.projects.has(projectId)) {
          await r.client.createProject(
            projectId,
            basename(agent.folder) || "Life",
            agent.folder
          );
          r.projects.add(projectId);
        }
        await r.client.launch({
          generateTitle: false,
          initialMessage: { attachments: [], messageId, text },
          interactionMode: "default",
          modelSelection,
          projectId,
          runtimeMode: "full-access",
          threadId,
          title: agent.title,
          workspaceStrategy: { type: "root" },
        });
      }
    } catch (error) {
      active.delete(threadId);
      disarmT3Tools(threadId);
      isEnded = true;
      bill?.();
      // Refused by T3: nothing was dispatched. Lost on the way: T3 may have taken it, so it is never sent again.
      if (error instanceof T3CallFailed && error.kind === "refused") {
        throw new PrePromptCancelled(
          `the embedded T3 server refused the turn: ${error.message}`
        );
      }
      throw error;
    }
    unfollow = r.client.follow(threadId, (item) => follower.hear(item));
    if (signal) {
      const onAbort = () => stopRun(threadId).catch(observed("abort"));
      signal.addEventListener("abort", onAbort, { once: true });
      void ended.promise.finally(() =>
        signal.removeEventListener("abort", onAbort)
      );
    }
    const run: Run = { begun: begun.promise, ended: ended.promise };
    return { ...run, link: linkOf(threadId), ref: threadId };
  };

  /** Gives the run on `threadId` `text` now: true once T3 took it, false when none runs or T3 refused; throws when unsure. */
  const steerInto = async (threadId: string, text: string) => {
    const a = active.get(threadId);
    const runId = a?.runId();
    if (runId === undefined) {
      return false;
    }
    const r = await up();
    try {
      await r.client.dispatch({
        attachments: [],
        createdBy: "user",
        creationSource: "server",
        dispatchMode: { targetRunId: runId, type: "steer_active" },
        messageId: deps.newId(),
        text,
        threadId,
        type: "message.dispatch",
      });
      return true;
    } catch (error) {
      if (error instanceof T3CallFailed && error.kind === "refused") {
        return false;
      }
      throw error;
    }
  };

  const runtimeOf = (instanceId: "codex" | "pi"): Runtime => ({
    block: async () => {
      try {
        return unavailable(await up(), instanceId);
      } catch (error) {
        return `the embedded T3 server can't start: ${errorOf(error).error}`;
      }
    },
    cancel: (ref) => stopRun(ref),
    keep: async () => {
      await up();
    },
    readExchanges: () => Promise.resolve([]),
    // A worker's turn is a talk no one follows live: a new thread for its first, its own thread after.
    send: (agent, ref, message) =>
      talk(instanceId, agent, ref, message, () => undefined),
    start: (agent, brief) =>
      talk(instanceId, agent, null, brief, () => undefined, undefined, true),
    state: async (ref) => {
      if (active.has(ref)) {
        return "running";
      }
      const r = await up();
      try {
        await r.client.projection(ref);
        return "idle";
      } catch (error) {
        if (error instanceof T3CallFailed && error.kind === "refused") {
          return "gone";
        }
        throw error;
      }
    },
    steer: (ref, text) => steerInto(ref, text),
    stop: async (ref) => {
      await stopRun(ref).catch(observed("stop"));
      await unloading.get(ref);
    },
    talk: (...args) => talk(instanceId, ...args),
  });
  return {
    ...runtimeOf("codex"),
    pi: runtimeOf("pi"),
    viewerCredential: async () => {
      const r = await up();
      const c = await r.client.pairingCredential(
        T3_VIEWER_SCOPES,
        "Life (read-only)"
      );
      return { ...c, url: r.server.url };
    },
  };
}

/** This process's shared T3 backend (`RUNTIMES`), started on its first need. */
export const T3_RUNTIME = t3RuntimeOf();
