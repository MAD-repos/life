import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { unnotedSessionsOf } from "../../../agent-service-reads/agent-reads";
import { AgentAct } from "../../../core/agent-acts";
import { cliEnv } from "../../../core/cli-env";
import { clock } from "../../../core/clock";
import { sha256Hex } from "../../../core/hash";
import { log } from "../../../core/log";
import { errorOf } from "../../../core/log-line";
import { AGENT_ACTS, LIFE_CODE_DIR } from "../../../core/paths";
import { isOwnLife, WINDOWS } from "../../../core/platform";
import { UNDER_AGENT } from "../../../core/write-allowlists";
import { AGENT_TOOL_PORT } from "../../../host/connector/connector-http";
import {
  claudeInstalled,
  claudeProgram,
  managedModelOf,
  readClaudeLoginDir,
  resolveManagedCodex,
} from "../../../models/runtime-auth";
import { openAgentServiceStore } from "../../store/agent-service-writes";
import {
  holdTurnSession,
  recordNativeSessions,
} from "../../store/agent-session-writes";
import { isReadingThisLife } from "../connector-reads";
import type { Agent, Run, RunEnd, Runtime, Update } from "../contract";
import { PrePromptCancelled, SessionLive } from "../contract";
import { readGuardEnv } from "../send-guard-env";
import { TURN_CREDENTIAL_PREFIX } from "../session-tool-credentials";
import {
  CALLS_PAST_STOP,
  inTurnSpendingStop,
  runningUsdOf,
} from "../spending-in-turn";
import {
  CLAUDE_INSTANCE,
  claudeInstanceOf,
  claudeLaunchArgsOf,
  writeClaudeHome,
} from "./t3-claude-home";
import type { T3Client, T3Endpoint } from "./t3-client";
import { REAL_T3_CLIENT_DEPS, T3CallFailed, t3ClientOf } from "./t3-client";
import {
  codexHookArgsOf,
  readCodexHooksTrust,
  writeCodexHome,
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

// The `codex`, `claude` and `pi` runtimes: Codex, Claude Code and Pi through the embedded T3 server
// (`plan/2026-12-18-t3-cutover.md`), Life's one executor of an agent's turn. T3 runs the agent; Life gives it its
// rules, its message and its tools, and holds what is Life's: the per-turn tool authority (`t3-tool-claims.ts`), the
// send guard (each provider's own hooks: Codex's at launch, `t3-codex-home.ts`; Claude Code's in its flag settings,
// `t3-claude-home.ts`; Pi's extension, `t3-pi.ts`) and the in-turn spending stop (`spending-in-turn.ts`). One server for all, started on the
// first need as this process's child (`t3-server.ts`), each runtime one of its provider instances; a session is one T3
// thread (its `ref`), each turn one T3 run started by the message Life dispatched (its id names the run). After each run
// ends, the thread's provider session is unloaded (`provider-session.detach`) and the next turn waits for that: its load
// starts a fresh tool bridge, which can claim only the next turn's credential. A worker's turn (`start`, `send`) runs the
// same path as the main session's (`talk`), on its own thread.

/** The runtimes on the embedded T3, by Life's name. */
export type T3RuntimeName = "claude" | "codex" | "pi";

/** T3's provider instance each runtime runs on, and the model option its effort takes. */
const INSTANCE: Record<T3RuntimeName, { effort: string; id: string }> = {
  claude: { effort: "effort", id: CLAUDE_INSTANCE },
  codex: { effort: "reasoningEffort", id: "codex" },
  pi: { effort: "thinking", id: "pi" },
};

/** What a server start prepared: the settings it runs with, and why a runtime can't run there. */
export type T3Prepared = T3LifeSettings & {
  /** Why a runtime has no instance on this server (its program missing): its `block`. */
  blocked: Partial<Record<T3RuntimeName, string>>;
};

/** What the runtime touches outside itself; tests give fakes, so no unit test starts T3 or Codex. */
export interface T3RuntimeDeps {
  clientOf: (endpoint: T3Endpoint) => T3Client;
  /** The default model of `runtime` when the agent names none. */
  defaultModel: (runtime: T3RuntimeName) => string;
  /**
   * Puts agent `agentId`'s open turn on thread `threadId` before the prompt goes (`holdTurnSession`), so a launch whose
   * reply is lost still leaves the turn naming its thread. False when it has none open.
   */
  holdTurnSession: (agentId: string, threadId: string) => boolean;
  newId: () => string;
  /**
   * Notes `nativeIds`, the runtimes' own ids of thread `threadId` (Claude's session id, Codex's thread id), which their
   * hooks name an act by, so the action log finds its turn (`native_session`).
   */
  noteNativeSessions: (
    threadId: string,
    nativeIds: readonly string[]
  ) => { nativeId: string; session: string }[];
  /** What the server runs for Life (its provider instances and Life's tool bridges), prepared once per server start. */
  prepare: () => Promise<T3Prepared>;
  /** The in-turn spending stop of a turn under `agentToolConnection`. */
  spendingStop: typeof inTurnSpendingStop;
  start: (
    settings: T3LifeSettings
  ) => Promise<Pick<T3Server, "bootstrapSecret" | "exited" | "stop" | "url">>;
  /** The threads of turns with no native id noted, while an act finds no turn: a crash cut their note (`unnotedSessionsOf`). */
  unnotedSessions: () => string[];
  /** What a running turn cost so far at its model's list price. */
  usdOf: (
    runtime: T3RuntimeName,
    model: string,
    usage: Parameters<typeof runningUsdOf>[2]
  ) => number;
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
        // Sensitive: T3 keeps it from every client, the owner's own T3 app included.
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

/** T3's Codex instance (`ProviderInstanceConfig`): Life's Codex, its home, its hooks, and the environment its tools run in, the agents' mark always (`UNDER_AGENT`). Pure. */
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
    environment: Object.entries({ ...o.env, ...UNDER_AGENT }).map(
      ([name, value]) => ({
        name,
        sensitive: false,
        value,
      })
    ),
  };
}

/** Why a side of the preparation failed, as its runtime's block. */
const whyOf = (error: unknown) => errorOf(error).error;

/** Life's Codex instance: Life's managed Codex, its home under T3's base, the guard's trust and environment. */
async function prepareCodex(guardEnv: Record<string, string>) {
  const codex = await resolveManagedCodex();
  if (!codex.ok) {
    throw new Error(codex.message);
  }
  const home = join(EMBEDDED_T3_BASE, "codex");
  writeCodexHome(home, undefined, isOwnLife());
  const binary = codex.binary.stagedPath;
  const trust = await readCodexHooksTrust(binary, home);
  return {
    home,
    instance: codexInstanceOf({
      binary,
      // His own Mac's: a full ask's shell runs as he does (his home, his PATH), with the guard's hook beside it.
      env: { ...cliEnv(), ...guardEnv },
      home,
      hookArgs: codexHookArgsOf(trust),
    }),
  };
}

/** Life's Claude instance: his Claude Code, on the login folder he chose (`agentService.claudeLogin`), the guard as its hooks. */
function prepareClaude(guardEnv: Record<string, string>) {
  const binary = claudeProgram();
  if (!claudeInstalled(binary)) {
    throw new Error("Claude Code is not installed on this machine");
  }
  const home = join(EMBEDDED_T3_BASE, "claude");
  const loginDir = readClaudeLoginDir();
  writeClaudeHome(home, loginDir, isOwnLife());
  return {
    home,
    instance: claudeInstanceOf({
      binary,
      env: { ...cliEnv(), ...guardEnv },
      launchArgs: claudeLaunchArgsOf(home, isOwnLife()),
      loginDir,
    }),
  };
}

/** Life's Pi instance: its CLI, Life's extension (the guard and the tools) and the managed route's key. */
function preparePi() {
  const instance = piInstanceOf();
  if (instance === undefined) {
    throw new Error("Pi needs its CLI, Life extension and OpenRouter key");
  }
  return { instance };
}

/** The real preparation: each runtime's instance, one failing never keeping the other off; the tool bridges for both. */
export async function prepareT3Providers(
  windows = WINDOWS
): Promise<T3Prepared> {
  // Setup's memory login is independent. No Windows agent probes, logins or tools
  // until the packaged provider, its hooks and a full turn are verified together.
  if (windows) {
    const why = "Life’s agents aren’t available on Windows yet.";
    return {
      blocked: { claude: why, codex: why, pi: why },
      mcpServers: {},
      providerInstances: {},
    };
  }
  if (SHIM === undefined) {
    throw new Error(
      "Life's T3 tool bridge is missing: no agent starts without its tools"
    );
  }
  const guardEnv = readGuardEnv();
  const prepared: T3Prepared = {
    blocked: {},
    mcpServers: toolBridgesOf(
      SHIM,
      `http://127.0.0.1:${AGENT_TOOL_PORT}${T3_CLAIM_PATH}`
    ),
    providerInstances: {},
  };
  const sides: [T3RuntimeName, () => Promise<{ instance: unknown }>][] = [
    ["codex", () => prepareCodex(guardEnv)],
    ["claude", () => Promise.resolve().then(() => prepareClaude(guardEnv))],
    ["pi", () => Promise.resolve().then(preparePi)],
  ];
  await Promise.all(
    sides.map(async ([runtime, prepare]) => {
      try {
        const side = await prepare();
        prepared.providerInstances[INSTANCE[runtime].id] = side.instance;
      } catch (error) {
        prepared.blocked[runtime] = whyOf(error);
      }
    })
  );
  return prepared;
}

/** Threads the crash sweep asks T3 about at once. */
const SWEEP_AT_ONCE = 4;

/** Whether T3 answered that it holds no such thread (its projection store's not-found, at the pinned T3). */
const isThreadMissing = (error: unknown) =>
  error instanceof T3CallFailed &&
  error.kind === "refused" &&
  error.message.includes("ProjectionStoreThreadNotFoundError");

/** The distinct sessions acts were recorded under in `file` (`AgentAct.session`); none when it is missing. */
const readActSessions = (file: string): string[] => {
  if (!existsSync(file)) {
    return [];
  }
  const sessions = new Set<string>();
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (line === "") {
      continue;
    }
    try {
      const act = AgentAct.safeParse(JSON.parse(line));
      if (act.success) {
        sessions.add(act.data.session);
      }
    } catch {
      // a torn line names no session
    }
  }
  return [...sessions];
};

export const REAL_T3_RUNTIME_DEPS: T3RuntimeDeps = {
  clientOf: (endpoint) => t3ClientOf(endpoint, REAL_T3_CLIENT_DEPS),
  // Claude Code's own alias for its strongest model, as T3's catalog takes it.
  defaultModel: (runtime) => (runtime === "codex" ? managedModelOf() : "opus"),
  newId: randomUUID,
  holdTurnSession: (agentId, threadId) => {
    const db = openAgentServiceStore();
    try {
      return holdTurnSession(db, agentId, threadId);
    } finally {
      db.close();
    }
  },
  noteNativeSessions: (threadId, nativeIds) => {
    const db = openAgentServiceStore();
    try {
      return recordNativeSessions(
        db,
        threadId,
        nativeIds,
        clock().toISOString()
      );
    } finally {
      db.close();
    }
  },
  prepare: prepareT3Providers,
  spendingStop: inTurnSpendingStop,
  unnotedSessions: () => {
    const db = openAgentServiceStore();
    try {
      return unnotedSessionsOf(db, readActSessions(AGENT_ACTS));
    } finally {
      db.close();
    }
  },
  start: (settings) => startT3Server(REAL_T3_SERVER_DEPS, { settings }),
  usdOf: (runtime, model, usage) => runningUsdOf(runtime, model, usage),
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
  prepared: T3Prepared;
  projects: Set<string>;
  server: Awaited<ReturnType<T3RuntimeDeps["start"]>>;
}

const linkOf = (threadId: string) => `t3-thread:${threadId}`;

/**
 * A turn's own instructions: the agent's standing rules, then what holds on every request (`Agent.inForce`: Life's
 * voice, his standing instructions). Both go at instruction priority, never into the message as quoted text. Pure.
 */
export const instructionsOf = (agent: Pick<Agent, "inForce" | "rules">) =>
  [agent.rules?.trim(), agent.inForce?.trim()]
    .filter((part): part is string => Boolean(part))
    .join("\n\n");

/** The last instructions revision this process gave T3: each turn's is later than any before, across restarts too. */
let lastRevision = 0;
const nextRevision = () => {
  lastRevision = Math.max(lastRevision + 1, Date.now());
  return lastRevision;
};

/** A thread's or project's title in the owner's T3 app, tagged as Life's ("Life · …"); a title already tagged, or Life's own name, kept. */
export const lifeTitleOf = (title: string) => {
  const t = title.trim();
  return t === "Life" || t.startsWith("Life · ") ? t : `Life · ${t}`;
};
const projectIdOf = (folder: string) =>
  `life-${sha256Hex(folder).slice(0, 16)}`;

/**
 * The scopes of the owner's own T3 app on the embedded server: T3's full-access level (`mcpClientScopes("full-access")`
 * at the pin), so it reads, starts, steers, stops and renames every thread, Life's own full-access ones included (the
 * owner's rulings of 18 Dec 2026). Its `settings:write` can change a setting Life holds until Life next launches T3
 * (`writeT3Settings` writes `T3_SETTINGS_LIFE_HOLDS` again at each launch). Never `providers:manage` or `access:write`:
 * no provider instance changed and no more access minted; never a terminal or T3's file tools.
 */
export const T3_OWNER_PAIRING_SCOPES = [
  "orchestration:read",
  "orchestration:operate",
  "settings:write",
  "source-control:write",
];

/** Logs a side step's failure that the run carries on without (a stop, a steer, an unload). */
const observed = (what: string) => (error: unknown) => {
  log("agent-service.runtime", {
    runtime: "t3",
    step: what,
    what: "t3.side_step_failed",
    ...errorOf(error),
  });
};

/** The embedded T3 server's runtimes, sharing its one server, its threads and their unloads; and the one-use pairing credential for his own T3 app (`T3_OWNER_PAIRING_SCOPES`). */
export function t3RuntimesOf(deps: T3RuntimeDeps = REAL_T3_RUNTIME_DEPS): {
  runtime: (name: T3RuntimeName) => Runtime;
  ownerPairingCredential: () => Promise<{
    credential: string;
    expiresAt: string;
    url: string;
  }>;
} {
  let running: Promise<Running> | undefined;
  const active = new Map<string, Active>();
  /** Each thread's unload after its last run: the next turn on it waits for it. */
  const unloading = new Map<string, Promise<void>>();
  /** The title Life last gave each thread in this process: a turn renames its thread only when its title differs. */
  const titles = new Map<string, string>();

  /**
   * Gives thread `threadId` `title` (T3's own rename, `thread.metadata.update`, as T3's app sends it), unless Life gave
   * it that title already. Never awaited by a turn and never throws: a failed rename is logged and tried again next turn.
   */
  const retitle = (client: T3Client, threadId: string, title: string) => {
    if (titles.get(threadId) === title) {
      return;
    }
    titles.set(threadId, title);
    client
      .dispatch({ threadId, title, type: "thread.metadata.update" })
      .catch((error: unknown) => {
        if (titles.get(threadId) === title) {
          titles.delete(threadId);
        }
        log("agent-service.runtime", {
          runtime: "t3",
          thread: threadId,
          what: "t3.rename_failed",
          ...errorOf(error),
        });
      });
  };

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
        prepared,
        projects: new Set(),
        server,
      };
      void server.exited.then((code) => {
        log("agent-service.runtime", {
          runtime: "t3",
          what: "t3.exited",
          why: String(code),
        });
        client.close();
        running = undefined;
        for (const a of active.values()) {
          a.cut({ ok: false, why: `the embedded T3 server ended (${code})` });
        }
      });
      // A run a crash cut before its native id was noted: noted now, from T3's own record of its thread.
      const unnoted = deps.unnotedSessions();
      Promise.all(
        Array.from(
          { length: Math.min(SWEEP_AT_ONCE, unnoted.length) },
          async () => {
            for (
              let t = unnoted.shift();
              t !== undefined;
              t = unnoted.shift()
            ) {
              await noteNative(client, t, true).catch(
                observed("native note again")
              );
            }
          }
        )
      ).catch(observed("native sweep"));
      return r;
    })();
    running.catch(() => {
      running = undefined;
    });
    return running;
  };

  /**
   * Thread `threadId`'s provider threads, their native ids noted (`noteNativeSessions`): an act's hook names that id,
   * never T3's. A failed note is logged and never fails the run: its acts then stay unmatched in the action log.
   */
  const noteNative = async (
    client: T3Client,
    threadId: string,
    isSweep = false
  ) => {
    // The crash sweep also notes the thread as its own id once T3 answered for it (or said it holds none), so it is asked once.
    let threads: T3ProviderThread[] = [];
    try {
      threads = t3RowsOf(
        T3ProviderThread,
        (await client.projection(threadId)).providerThreads
      );
    } catch (error) {
      // Only T3's own word that it holds no such thread settles it; any other failure leaves it for the next sweep.
      if (!(isSweep && isThreadMissing(error))) {
        throw error;
      }
    }
    const nativeIds = [
      ...new Set([
        ...threads.flatMap((t) =>
          t.nativeThreadRef?.nativeId ? [t.nativeThreadRef.nativeId] : []
        ),
        ...(isSweep ? [threadId] : []),
      ]),
    ];
    if (nativeIds.length > 0) {
      try {
        for (const held of deps.noteNativeSessions(threadId, nativeIds)) {
          log("agent-service.runtime", {
            held: held.session,
            native: held.nativeId,
            runtime: "t3",
            thread: threadId,
            what: "t3.native_held_elsewhere",
          });
        }
      } catch (error) {
        log("agent-service.runtime", {
          runtime: "t3",
          thread: threadId,
          what: "t3.native_note_failed",
          ...errorOf(error),
        });
      }
    }
    return threads;
  };

  /**
   * Unloads thread `threadId`'s Codex (`provider-session.detach`, one per provider session it was loaded in): T3 runs the
   * unload before any later command's load of the thread, so the next turn's load starts a fresh tool bridge. Never
   * throws: a thread left loaded keeps its old bridge, whose credential is revoked (it fails closed).
   */
  const unload = async (client: T3Client, threadId: string) => {
    try {
      const threads = await noteNative(client, threadId);
      const sessions = new Set(
        threads.flatMap((t) =>
          t.providerSessionId ? [t.providerSessionId] : []
        )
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
        runtime: "t3",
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

  const talkOn =
    (name: T3RuntimeName): Runtime["talk"] =>
    async (agent, ref, message, onUpdate, signal, isNew) => {
      // Each instance runs full turns (his skills, instructions and servers): a read-only turn has no place on them yet.
      // A proven refusal before the prompt: its claim rolls back and its work waits, never closed for it.
      if (agent.power === "reads") {
        throw new PrePromptCancelled(
          "a read-only turn does not run on the embedded T3 yet"
        );
      }
      if (ref && active.has(ref)) {
        throw new SessionLive(`session ${ref} runs a turn`);
      }
      const isPi = name === "pi";
      if (
        isPi &&
        !agent.agentToolConnection.key.startsWith(TURN_CREDENTIAL_PREFIX)
      ) {
        throw new Error("Pi needs a managed turn");
      }
      const r = await up();
      if (r.prepared.providerInstances[INSTANCE[name].id] === undefined) {
        throw new PrePromptCancelled(
          r.prepared.blocked[name] ??
            `${name} has no instance on the embedded T3`
        );
      }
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
      // The agent's own instructions reach its thread alone, never a file another thread reads (§1 of
      // `plan/2026-12-18-finish-t3.md`): Pi's in the turn's grant its extension claims once, Codex's and Claude Code's
      // through T3's host channel, set before the prompt goes; a turn whose instructions T3 did not take never starts.
      const instructions = instructionsOf(agent);
      const pi = isPi ? piTurnOf(instructions) : undefined;
      const bill = isPi ? piBillOf(threadId) : undefined;
      if (!isPi) {
        try {
          await r.client.setInstructions({
            revision: nextRevision(),
            subject: agent.id,
            text: instructions,
            threadId,
          });
        } catch (error) {
          bill?.();
          throw new PrePromptCancelled(
            `the embedded T3 server did not take the turn's instructions: ${whyOf(error)}`
          );
        }
      }
      // A managed turn's revocable credential alone reaches Life's tools; a permanent key arms nothing.
      const isManaged = agent.agentToolConnection.key.startsWith(
        TURN_CREDENTIAL_PREFIX
      );
      if (isManaged) {
        // The turn names its thread before T3 is handed the prompt: a launch whose reply is lost still leaves its acts a turn.
        let isHeld = false;
        try {
          isHeld = deps.holdTurnSession(agent.id, threadId);
        } catch (error) {
          throw new PrePromptCancelled(
            `the turn's thread was not recorded: ${whyOf(error)}`
          );
        }
        if (!isHeld) {
          throw new PrePromptCancelled("no open turn to name its thread");
        }
        armT3Tools(
          threadId,
          agent.id,
          agent.agentToolConnection.key,
          pi?.grant
        );
      }
      const model = pi ? pi.model : (agent.model ?? deps.defaultModel(name));
      const messageId = deps.newId();
      const text = message;
      const effort = isPi ? (agent.effort ?? "low") : agent.effort;
      const modelSelection = {
        instanceId: INSTANCE[name].id,
        model: isPi ? `life/${model}` : model,
        options: effort ? [{ id: INSTANCE[name].effort, value: effort }] : [],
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
        // Pi's provider charge, as its extension reported it.
        const billedUsd = bill?.();
        ended.resolve(
          end.usage && bill
            ? { ...end, usage: { ...end.usage, billedUsd } }
            : end
        );
      };

      const follower = runFollowerOf(messageId, {
        begun: () => {
          begun.resolve();
          // Noted as the model answers too, so a run cut by a crash before its unload keeps its acts' turn.
          noteNative(r.client, threadId).catch(observed("native note"));
        },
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
                : deps.usdOf(name, model, usage)
            )
            // Reports heard together share one answer: the line goes in once.
            .then((line) => {
              if (line !== undefined && stopLineAt === undefined && !isEnded) {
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

      const title = lifeTitleOf(agent.title);
      try {
        if (threadId === ref) {
          retitle(r.client, threadId, title);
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
              lifeTitleOf(basename(agent.folder) || "Life"),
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
            title,
            workspaceStrategy: { type: "root" },
          });
          titles.set(threadId, title);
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

  const runtime = (name: T3RuntimeName): Runtime => ({
    block: async () => {
      try {
        const r = await up();
        return r.prepared.blocked[name];
      } catch (error) {
        return `the embedded T3 server can't start: ${errorOf(error).error}`;
      }
    },
    cancel: (ref) => stopRun(ref),
    // T3's own delete (`thread.delete`): it cancels the thread's work, detaches its provider sessions, cascades to its
    // live side chats and delegated children, and purges its conversation (deferred while a live fork still shows it).
    // Never starts the server for it: with T3 down nothing serves the thread, and the next sweep tries again.
    discard: async (ref) => {
      if (active.has(ref) || running === undefined) {
        return false;
      }
      const r = await running;
      await unloading.get(ref);
      if (active.has(ref)) {
        return false;
      }
      try {
        if ((await r.client.projection(ref)).thread?.deletedAt) {
          return true;
        }
      } catch (error) {
        if (isThreadMissing(error)) {
          return true;
        }
        throw error;
      }
      await r.client.dispatch({ threadId: ref, type: "thread.delete" });
      return true;
    },
    keep: async () => {
      await up();
    },
    // A worker's turn is a talk no one follows live: a new thread for its first, its own thread after.
    send: (agent, ref, message) =>
      talkOn(name)(agent, ref, message, () => undefined),
    start: (agent, brief) =>
      talkOn(name)(agent, null, brief, () => undefined, undefined, true),
    state: async (ref) => {
      if (active.has(ref)) {
        return "running";
      }
      const r = await up();
      try {
        // A deleted thread keeps a tombstone T3 still answers for: never resumed.
        return (await r.client.projection(ref)).thread?.deletedAt
          ? "gone"
          : "idle";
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
    talk: talkOn(name),
  });

  return {
    runtime,
    ownerPairingCredential: async () => {
      const r = await up();
      const c = await r.client.pairingCredential(
        T3_OWNER_PAIRING_SCOPES,
        "Life (owner)"
      );
      return { ...c, url: r.server.url };
    },
  };
}

/** One runtime of a fresh set over `deps` (tests: one runtime alone). */
export const t3RuntimeOf = (
  deps: T3RuntimeDeps = REAL_T3_RUNTIME_DEPS,
  name: T3RuntimeName = "codex"
) => t3RuntimesOf(deps).runtime(name);

/** This process's embedded T3 runtimes (`RUNTIMES`), their server started on the first need. */
export const T3_RUNTIMES = t3RuntimesOf();
