import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { clearRootSessions, linkRootSession } from "../../../core/agent-acts";
import { clock } from "../../../core/clock";
import { sha256Hex } from "../../../core/hash";
import { log } from "../../../core/log";
import { errorOf } from "../../../core/log-line";
import { LIFE_CODE_DIR, ROOT_SESSIONS } from "../../../core/paths";
import { RUNTIME_CAPABILITIES } from "../../../core/runtimes";
import { AGENT_TOOL_PORT } from "../../../host/connector/connector-http";
import { managedModelOf } from "../../../models/runtime-auth";
import { holdTurnSessionInStore } from "../../store/agent-session-writes";
import { isReadingThisLife } from "../connector-reads";
import type { Agent, Run, RunEnd, Runtime, Update, Usage } from "../contract";
import { PrePromptCancelled, SessionLive } from "../contract";
import { READS_THREAD } from "../send-guard";
import { agentEnvOf, guardToolHooksOf } from "../send-guard-env";
import { TURN_CREDENTIAL_PREFIX } from "../session-tool-credentials";
import {
  CALLS_PAST_STOP,
  inTurnSpendingStop,
  runningUsdOf,
} from "../spending-in-turn";
import { readT3Refusal } from "./t3-catalog";
import type { T3Client, T3Endpoint } from "./t3-client";
import { REAL_T3_CLIENT_DEPS, T3CallFailed, t3ClientOf } from "./t3-client";
import { delegatedTasksOf } from "./t3-delegated-tasks";
import { runFollowerOf } from "./t3-run-events";
import type { T3LifeSettings, T3Server } from "./t3-server";
import { REAL_T3_SERVER_DEPS, startT3Server } from "./t3-server";
import {
  armT3Tools,
  disarmT3Tools,
  readT3With,
  t3BridgeSecret,
  t3ThreadRecordOf,
} from "./t3-tool-claims";
import type { T3ToolDoor } from "./t3-tool-wire";
import { T3_CLAIM_PATH, T3_TOOL_ENV } from "./t3-tool-wire";
import type { T3Subagent } from "./t3-wire";
import { T3ProviderThread, t3RowsOf } from "./t3-wire";

// The `codex`, `claude` and `pi` runtimes: agents on the embedded T3 server (`plan/2026-12-18-finish-t3.md`), Life's
// one executor of an agent's turn. T3 runs the agent on its own provider instances (native homes: his instruction
// files, skills and MCP servers, as his own sessions see them; never his own hooks or plugins, T3 patch 0006); Life gives it its rules, its message and its
// tools, and holds what is Life's: the per-turn tool authority (`t3-tool-claims.ts`), the send guard (T3's tool hooks
// for every driver, `send-guard-env.ts`) and the in-turn spending stop (`spending-in-turn.ts`). A turn runs only on an
// instance T3 lists with every host hook (`readT3Refusal`). One server for all, started on the first need as this
// process's child (`t3-server.ts`); a session is one T3 thread (its `ref`), each turn one T3 run started by the message
// Life dispatched (its id names the run). After each run ends, the thread's provider session is unloaded
// (`provider-session.detach`) and the next turn waits for that: its load starts a fresh tool bridge, which can claim
// only the next turn's credential. A worker's turn (`start`, `send`) runs the same path as the main session's (`talk`),
// on its own thread.

/** The runtimes on the embedded T3, by Life's name. */
export type T3RuntimeName = "claude" | "codex" | "pi";

/** T3's provider instance each runtime runs on, and the model option its effort takes. */
const INSTANCE: Record<T3RuntimeName, { effort: string; id: string }> = {
  claude: { effort: "effort", id: "claudeAgent" },
  codex: { effort: "reasoningEffort", id: "codex" },
  pi: { effort: "thinking", id: "pi" },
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
  /** Forgets every child's root session: no task is followed before T3 starts. */
  clearRootSessions: () => void;
  /** Counts thread `child`'s acts under root session `root` while its task is followed; none: no longer. */
  linkRootSession: (child: string, root: string | undefined) => void;
  newId: () => string;
  /** What the server runs for Life (its tool bridges and the guard's hooks), prepared once per server start. */
  prepare: () => Promise<T3LifeSettings>;
  /** The in-turn spending stop of a turn under `agentToolConnection`. */
  spendingStop: typeof inTurnSpendingStop;
  start: (
    settings: T3LifeSettings
  ) => Promise<Pick<T3Server, "bootstrapSecret" | "exited" | "stop" | "url">>;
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

/** Why a side step failed, in a line. */
const whyOf = (error: unknown) => errorOf(error).error;

/** What every server start runs for Life: the tool bridges and the send guard as T3's tool hooks. */
export function prepareT3Settings(): Promise<T3LifeSettings> {
  if (SHIM === undefined) {
    throw new Error(
      "Life's T3 tool bridge is missing: no agent starts without its tools"
    );
  }
  return Promise.resolve({
    mcpServers: toolBridgesOf(
      SHIM,
      `http://127.0.0.1:${AGENT_TOOL_PORT}${T3_CLAIM_PATH}`
    ),
    toolHooks: guardToolHooksOf(),
  });
}

export const REAL_T3_RUNTIME_DEPS: T3RuntimeDeps = {
  clientOf: (endpoint) => t3ClientOf(endpoint, REAL_T3_CLIENT_DEPS),
  // Codex's managed model; Claude Code's own alias for its strongest; Pi's own default (T3's Pi takes only
  // `provider/model` or `default`).
  defaultModel: (runtime) =>
    runtime === "codex"
      ? managedModelOf()
      : runtime === "pi"
        ? "default"
        : "opus",
  newId: randomUUID,
  holdTurnSession: holdTurnSessionInStore,
  clearRootSessions: () => clearRootSessions(ROOT_SESSIONS),
  linkRootSession: (child, root) => linkRootSession(ROOT_SESSIONS, child, root),
  prepare: prepareT3Settings,
  spendingStop: inTurnSpendingStop,
  start: (settings) =>
    startT3Server(REAL_T3_SERVER_DEPS, { env: agentEnvOf(), settings }),
  // Priced by who the turn is spent with: Pi's models are OpenRouter's rows (`RUNTIME_CAPABILITIES`).
  usdOf: (runtime, model, usage) =>
    runningUsdOf(RUNTIME_CAPABILITIES[runtime].spentWith, model, usage),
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
  projects: Set<string>;
  server: Awaited<ReturnType<T3RuntimeDeps["start"]>>;
}

const linkOf = (threadId: string) => `t3-thread:${threadId}`;

/** What a read-only turn is told of its limit up front, by the tool servers it has; the guard enforces it. Pure. */
export const readsLimitOf = (servers: string[]) =>
  `On this turn you can call only the tools of ${servers.map((n) => `\`${n}\``).join(" and ")}; your provider's tool-schema lookup also runs; any other tool call is refused here.`;

/**
 * What a delegated task's usage costs: at the runtime whose T3 instance (else driver) ran it and the model it ran,
 * else at the dearest runtime's unpriced rate (never free).
 */
const taskUsdOf = (
  deps: Pick<T3RuntimeDeps, "usdOf">,
  task: T3Subagent,
  usage: Usage
) => {
  const runtimes = Object.keys(INSTANCE) as T3RuntimeName[];
  const runtime =
    runtimes.find((r) => INSTANCE[r].id === task.providerInstanceId) ??
    runtimes.find((r) => INSTANCE[r].id === task.driver);
  return runtime === undefined
    ? Math.max(...runtimes.map((r) => deps.usdOf(r, "unknown", usage)))
    : deps.usdOf(runtime, task.executedModel ?? task.model ?? "default", usage);
};

/** What holds for a task the agent delegates (`delegate_task`), the facts Life's code enforces. */
const DELEGATED_TASKS =
  "Tasks you delegate with `delegate_task` live within this turn: any still running when the turn ends is stopped, and a result arriving after that is not delivered to you.";

/**
 * A turn's own instructions: the agent's standing rules, then what holds on every request (`Agent.inForce`: Life's
 * voice, his standing instructions), then a read-only turn's limit (`readsLimitOf` its
 * tool servers, `toolBridgesOf`'s) or, on a full turn, what holds for its delegated tasks. All go at instruction priority,
 * never into the message as quoted text. Pure.
 */
export const instructionsOf = (
  agent: Pick<Agent, "inForce" | "power" | "rules">,
  servers: string[]
) =>
  [
    agent.rules?.trim(),
    agent.inForce?.trim(),
    agent.power === "reads" ? readsLimitOf(servers) : DELEGATED_TASKS,
  ]
    .filter((part): part is string => Boolean(part))
    .join("\n\n");

/** The last instructions revision this process gave T3: each turn's is later than any before, across restarts too. */
let lastRevision = 0;
const nextRevision = () => {
  lastRevision = Math.max(lastRevision + 1, clock().getTime());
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

/**
 * Why runtime `name` can't run a turn now, in T3's words (`readT3Refusal`: absent, not ready, signed out, short of a
 * host hook, or T3 not on Life's settings); undefined when it may. Before a turn (`isTurn`), a refused instance is
 * checked again once first: T3 lists none as ready before its first check. Never on a poll's read (`block`), which
 * would check every refused instance every poll. A catalog T3 can't give refuses too.
 */
async function unlistedWhy(
  client: T3Client,
  name: T3RuntimeName,
  isTurn: boolean
) {
  const id = INSTANCE[name].id;
  let why: string | undefined;
  try {
    why = await readT3Refusal(client, id);
    if (why !== undefined && isTurn) {
      await client.refreshProvider(id);
      why = await readT3Refusal(client, id);
    }
  } catch (error) {
    return `the embedded T3 server gave no provider catalog: ${whyOf(error)}`;
  }
  return why === undefined
    ? undefined
    : `${name} isn't ready on the embedded T3 (instance ${id}): ${why}`;
}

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
      // Pairs a crash left name no task Life follows now.
      deps.clearRootSessions();
      const server = await deps.start(await deps.prepare());
      const client = deps.clientOf({
        bootstrapSecret: server.bootstrapSecret,
        url: server.url,
      });
      const r: Running = {
        client,
        projects: new Set(),
        server,
      };
      // A thread T3 delegated under a live turn claims through it (`t3-tool-claims.ts`): its lineage, read here.
      readT3With({
        armedRun: (threadId) => active.get(threadId)?.runId(),
        thread: async (threadId) =>
          t3ThreadRecordOf(await client.projection(threadId)),
      });
      void server.exited.then((code) => {
        log("agent-service.runtime", {
          runtime: "t3",
          what: "t3.exited",
          why: String(code),
        });
        client.close();
        readT3With(undefined);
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
   * Unloads thread `threadId`'s Codex (`provider-session.detach`, one per provider session it was loaded in): T3 runs the
   * unload before any later command's load of the thread, so the next turn's load starts a fresh tool bridge. Never
   * throws: a thread left loaded keeps its old bridge, whose credential is revoked (it fails closed).
   */
  const unload = async (client: T3Client, threadId: string) => {
    try {
      const threads = t3RowsOf(
        T3ProviderThread,
        (await client.projection(threadId)).providerThreads
      );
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

  /**
   * Stops whatever tasks thread `threadId` delegated once its turn ended (T3's Stop, which reaches them; a no-op when none run):
   * a task lives within the turn that made it, so nothing works on, spends or wakes the thread without Life (the
   * owner's ruling of 19 Dec 2026). Never throws: a failure is logged; such a child holds no Life authority anyway.
   */
  const stopLeftTasks = async (client: T3Client, threadId: string) => {
    try {
      await client.dispatch({
        reason: "Life's turn ended",
        stopDelegatedTasks: true,
        threadId,
        type: "thread.stop",
      });
    } catch (error) {
      observed("stop left tasks")(error);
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
      if (ref && active.has(ref)) {
        throw new SessionLive(`session ${ref} runs a turn`);
      }
      const r = await up();
      const unlisted = await unlistedWhy(r.client, name, true);
      if (unlisted !== undefined) {
        throw new PrePromptCancelled(unlisted);
      }
      if (ref) {
        await unloading.get(ref);
      }
      if (signal?.aborted) {
        throw new PrePromptCancelled("cancelled");
      }
      // A thread resumes only at its own kind: a read-only turn's (`READS_THREAD`), which the send guard holds to Life's
      // tools alone (`readsRefusalOf`), never by a full turn; a new one of a read-only turn's is named so.
      const isReads = agent.power === "reads";
      const threadId =
        ref && !isNew && isReads === ref.startsWith(READS_THREAD)
          ? ref
          : `${isReads ? READS_THREAD : ""}${deps.newId()}`;
      if (active.has(threadId)) {
        throw new SessionLive(`session ${threadId} runs a turn`);
      }
      // The agent's own instructions reach its thread alone, never a file another thread reads (§1 of
      // `plan/2026-12-18-finish-t3.md`): through T3's host channel, set before the prompt goes; a turn whose
      // instructions T3 did not take never starts.
      try {
        await r.client.setInstructions({
          revision: nextRevision(),
          subject: agent.id,
          text: instructionsOf(agent, Object.keys(toolBridgesOf("", ""))),
          threadId,
        });
      } catch (error) {
        throw new PrePromptCancelled(
          `the embedded T3 server did not take the turn's instructions: ${whyOf(error)}`
        );
      }
      // Another turn may have taken the thread while the instructions were set.
      if (active.has(threadId)) {
        throw new SessionLive(`session ${threadId} runs a turn`);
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
        armT3Tools(threadId, agent.id, agent.agentToolConnection.key);
      }
      const model = agent.model ?? deps.defaultModel(name);
      const messageId = deps.newId();
      const text = message;
      const effort = agent.effort;
      const modelSelection = {
        instanceId: INSTANCE[name].id,
        model,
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
      /** What the turn's own run cost so far, and each task's it delegated (its child's run, at its own prices). */
      let ownUsd = 0;

      /** Hears the turn's whole cost (its tasks' with it): past the stop's line, the line goes in, once. */
      const spend = () => {
        spending
          .heard(ownUsd + tasks.usd())
          // Reports heard together share one answer: the line goes in once.
          .then((line) => {
            if (line !== undefined && stopLineAt === undefined && !isEnded) {
              stopLineAt = toolsStarted;
              return steerInto(threadId, line);
            }
            return false;
          })
          .catch(observed("spending line"));
      };
      const toolStarted = () => {
        toolsStarted += 1;
        if (
          stopLineAt !== undefined &&
          toolsStarted - stopLineAt > CALLS_PAST_STOP
        ) {
          stopRun(threadId).catch(observed("spending stop"));
        }
      };

      const tasks = delegatedTasksOf({
        client: r.client,
        heard: spend,
        linked: (child, isLinked) =>
          deps.linkRootSession(child, isLinked ? threadId : undefined),
        toolStarted,
        usdOf: (task, usage) => taskUsdOf(deps, task, usage),
      });

      const finish = (end: RunEnd) => {
        if (isEnded) {
          return;
        }
        isEnded = true;
        unfollow?.();
        tasks.close();
        active.delete(threadId);
        disarmT3Tools(threadId);
        begun.reject(
          new Error(end.why ?? "the run ended before its model answered")
        );
        // A child's act during the Stop, or after a failed one, still counts under this turn: unlinked once it settled.
        const done = stopLeftTasks(r.client, threadId)
          .then(() => {
            tasks.unlink();
            return unload(r.client, threadId);
          })
          .finally(() => {
            if (unloading.get(threadId) === done) {
              unloading.delete(threadId);
            }
          });
        unloading.set(threadId, done);
        // What its delegated tasks cost goes with the turn's own usage, recorded once at settlement.
        const delegatedUsd = tasks.usd();
        ended.resolve(
          delegatedUsd > 0
            ? {
                ...end,
                usage: {
                  ...(end.usage ?? {
                    contextFirst: null,
                    contextLast: null,
                    tokensCached: 0,
                    tokensIn: 0,
                    tokensOut: 0,
                  }),
                  delegatedUsd,
                },
              }
            : end
        );
      };

      const follower = runFollowerOf(messageId, {
        begun: () => begun.resolve(),
        ended: finish,
        toolStarted,
        update: (u: Update) => onUpdate(u),
        used: (usage) => {
          ownUsd = deps.usdOf(name, model, usage);
          spend();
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
        // Refused by T3: nothing was dispatched. Lost on the way: T3 may have taken it, so it is never sent again.
        if (error instanceof T3CallFailed && error.kind === "refused") {
          throw new PrePromptCancelled(
            `the embedded T3 server refused the turn: ${error.message}`
          );
        }
        throw error;
      }
      const ownTasks = tasks.follow(threadId, (id) => id === follower.runId);
      unfollow = r.client.follow(threadId, (item) => {
        follower.hear(item);
        ownTasks(item);
      });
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
        return await unlistedWhy((await up()).client, name, false);
      } catch (error) {
        return `the embedded T3 server can't start: ${errorOf(error).error}`;
      }
    },
    cancel: (ref) => stopRun(ref),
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
