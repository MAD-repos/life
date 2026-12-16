import { spawn } from "node:child_process";
import { cliEnv } from "../../core/cli-env";
import { MIN } from "../../core/clock";
import { log } from "../../core/log";
import type { Agent, Run, RunEnd, Runtime, Update, Usage } from "./contract";
import { PrePromptCancelled, SessionLive } from "./contract";
import type { SessionState } from "./host-sessions";
import type { providerPause } from "./provider-pause";

// The one runtime (`contract.ts`): runs and warm sessions over a connection that one program process holds on one
// session (`Connection`), opened by the runtime's own protocol (`Open`: Claude Agent SDK in `claude-sdk-runtime.ts`,
// Codex app-server in `codex-app-runtime.ts`, pi's RPC in `pi-runtime.ts`). Each agent's process is kept open across its
// runs (an agent service turn's `send` and `start`, the main session's `talk`), so its next turn pays no start, and closed after
// `KEEP_WARM_MS` without one (3 Dec 2026, after Nod's warm runtimes). A kept session idle reads idle; the moment another
// process holds it (his app opened it) Life's is closed and it reads running, so his app never shares it. Nothing is
// written to disk: `kept` holds the processes this one drives, and an agent service restart ends a running turn (its process dies
// with its pipe), which the agent service's retry covers. This file names no runtime and no protocol.

/** Everything from the spawn to the prompt being sent must finish within this, else the process is killed and the launch fails. */
export const LAUNCH_WITHIN_MS = 30_000;
/** How long a kept session stays open without a prompt (the study's presence, 21 Nov 2026). */
export const KEEP_WARM_MS = 5 * MIN;
/** A closed run's process has this long to exit before it is killed. */
export const EXIT_WITHIN_MS = 5000;

/** A way to kill an adapter while `open` runs: a kill asked before its spawn kills it at its spawn. */
export interface Opening {
  isKilled: boolean;
  kill: () => void;
}
export const openingOf = (): Opening => {
  const o: Opening = {
    isKilled: false,
    kill: () => {
      o.isKilled = true;
    },
  };
  return o;
};

/** A session kept open across prompts, reserved in `kept` before it opens (`ready`). */
interface Kept {
  /** Its agent, while its session is new: listed in his app (`listInApp`) once Life's process lets it go. ponytail: in memory, so a restart before that close drops this one listing. */
  agentToList?: Agent;
  c?: Connection;
  /** Whether a managed main ask slot can rotate its per-turn grant in place once ready. */
  canRotate: boolean;
  configuration: string;
  /** The connection pins this key for both tools and spending checks. */
  credentialKey: string;
  id: string;
  /** It answers him (`talk`, `keep`): opened at an ask's effort; an agent service turn's is not. */
  isAsk: boolean;
  /** Life's own compaction run on it (`compact`), never one that answers: closed once it ends. */
  isCompact: boolean;
  isPrompting: boolean;
  opening: Opening;
  ready: Promise<Connection>;
  ref?: string;
  /** Map key in `kept`: `agentId` alone, or `agentId\0subjectKey` when concurrent subjects share one profile. */
  slotKey: string;
  timer?: Timer;
}

/** One adapter process on one session (`open`): a prompt at a time on it, until `close`. */
export interface Connection {
  /** A retired process must be allowed to expire even while its replacement is warm. */
  canStayWarm?: () => boolean;
  close: () => Promise<void>;
  /** Compacts the session through its runtime's own compaction, on a process opened for it (`Open`'s `isCompact`): resolves once compacted, with what it spent, rejects when it did not. */
  compact?: () => Promise<Usage | undefined>;
  /** Settles when the adapter's process is gone. */
  exited: Promise<unknown>;
  /** Sets what holds on every request of the session (`Agent.inForce`), set before each prompt. */
  inForce?: (text: string) => void;
  /** The runtime puts `inForce` on every request itself (pi); else it leads each message. */
  isInForceOnEveryRequest?: boolean;
  /** Sends `message` as one run on the session; `onUpdate` hears what its model says and does. */
  prompt: (message: string, onUpdate?: (u: Update) => void) => Run;
  ref: string;
  /** Switch both tool and spending authority, only between managed asks under the slot reservation. */
  rotateGrant?: (next: Agent) => Promise<boolean>;
  /** Gives the running prompt `text` as his words mid-run (`Runtime.steer`): true once the runtime took it. */
  steer: (text: string) => Promise<boolean>;
  /** Cancels the running prompt and waits for its end, its process killed after `EXIT_WITHIN_MS`; never prompted, nothing. */
  stop: () => Promise<void>;
}

/**
 * A runtime's process for agent `a`'s session (none: a server of every agent's, Codex's), in its folder: a stop while it
 * opens kills it (the open fails); `exited` settles when it is gone (with the error of a spawn that failed); `close` ends its input and kills it past
 * `EXIT_WITHIN_MS`; `stopping` waits for a stopped run's end and kills it past `EXIT_WITHIN_MS`.
 */
export function spawnFor(
  a: { folder: string; id?: string },
  command: string[],
  env: Record<string, string>,
  opening: Opening
) {
  const child = spawn(command[0] ?? "", command.slice(1), {
    cwd: a.folder,
    // `LIFE_AGENT_SERVICE_AGENT`: the resource sample sums the runtime and every tool it runs under its agent (`agentPidsOf`).
    env: {
      ...cliEnv(),
      ...env,
      ...(a.id ? { LIFE_AGENT_SERVICE_AGENT: a.id } : {}),
    },
    // Its stderr goes to the agent service's own process log (~/Library/Logs), never the event log: it quotes the agent.
    stdio: ["pipe", "pipe", "inherit"],
  });
  opening.kill = () => {
    opening.isKilled = true;
    child.kill("SIGKILL");
  };
  if (opening.isKilled) {
    child.kill("SIGKILL");
  }
  // A pipe closed under a write is the run's end, never a crash.
  child.stdin.on("error", () => undefined);
  // Bun fires `error` and never `exit` for a spawn that fails (a missing folder): settles with that error.
  const exited = new Promise<Error | undefined>((resolve) => {
    child.once("exit", () => resolve(undefined));
    child.once("error", resolve);
  });
  const close = async () => {
    child.stdin.end();
    await Promise.race([exited, Bun.sleep(EXIT_WITHIN_MS)]);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await exited;
    }
  };
  const stopping = async (ended: Promise<unknown> | undefined) => {
    const kill = setTimeout(() => child.kill("SIGKILL"), EXIT_WITHIN_MS);
    await ended?.finally(() => clearTimeout(kill));
  };
  return { child, close, exited, stopping };
}

/** Races `ready` (plus any extra fatal promises) against a `ms` launch deadline, running `onFail` before rethrowing. */
export async function withinLaunch(
  ready: Promise<unknown>,
  label: string,
  ms: number,
  onFail: () => Promise<void> | void,
  extra: Promise<never>[] = []
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} did not answer within ${ms / 1000} s`)),
      ms
    );
  });
  try {
    await Promise.race([ready, late, ...extra]);
  } catch (error) {
    await onFail();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** How a runtime's turn slot settled (not a stored turn's `TurnOutcome`). */
export interface TurnSlotOutcome {
  end: RunEnd;
  /** It failed on its model provider (`isProviderFailure`): a background turn's opens the pause. */
  isProviderError: boolean;
  logged: Record<string, unknown>;
}

export interface ActiveTurnBase {
  isCancelled: boolean;
  onBegun: () => void;
  onUpdate?: (u: Update) => void;
  resolve: (r: TurnSlotOutcome) => void;
  /** The model step under way (`Run.step`), set by the runtime as each model message starts. */
  step?: string;
}

/** Shared active-turn state (`current`, `ended`, `cancel`) and `{ begun, ended }` + `providerPause` lifecycle for a native runtime connection. */
export function turnSlot<T extends ActiveTurnBase>(
  a: Agent,
  isAsk: boolean | undefined,
  pause: ReturnType<typeof providerPause>
) {
  let current: T | undefined;
  let ended: Promise<RunEnd> | undefined;
  return {
    begin<E extends object>(
      onUpdate: ((u: Update) => void) | undefined,
      extra: E
    ): Required<Run> & { turn: T } {
      let beginOk: () => void = () => undefined;
      let beginFail: (e: Error) => void = () => undefined;
      const begun = new Promise<void>((ok, fail) => {
        beginOk = ok;
        beginFail = fail;
      });
      begun.catch(() => undefined);
      let resolveTurn: (r: TurnSlotOutcome) => void = () => undefined;
      const done = new Promise<TurnSlotOutcome>((resolve) => {
        resolveTurn = resolve;
      });
      const turnEnded = done.then(({ end, isProviderError, logged }) => {
        if (end.ok) {
          pause.heard(a.model, "ok");
        } else if (isProviderError && !isAsk) {
          pause.heard(a.model, "provider");
        }
        beginFail(new Error(end.why ?? "it ended before the turn began"));
        if (!end.ok) {
          log("agent-service.runtime", {
            agent: a.id,
            ...logged,
            ok: false,
            what: "turn",
          });
        }
        return end;
      });
      const turn = {
        ...extra,
        isCancelled: false,
        onBegun: beginOk,
        onUpdate,
        resolve: (r: TurnSlotOutcome) => {
          if (current === turn) {
            current = undefined;
          }
          resolveTurn(
            turn.isCancelled
              ? {
                  end: { ok: false, usage: r.end.usage, why: "cancelled" },
                  isProviderError: false,
                  logged: { error: "cancelled" },
                }
              : r
          );
        },
      } as unknown as T;
      current = turn;
      ended = turnEnded;
      return { begun, ended: turnEnded, step: () => turn.step, turn };
    },
    cancel() {
      if (current) {
        current.isCancelled = true;
      }
    },
    get current() {
      return current;
    },
    get ended() {
      return ended;
    },
  };
}

/** What the one runtime reads of a runtime's host row: whether it can run, a session's state when no run of the agent service holds it, its link, its open on his Mac, its listing in his app. */
export interface SessionRow {
  block: () => Promise<string | undefined>;
  /** Whether its sessions compact on Life's ask (`Connection.compact`); else the runtime has no `compact`. */
  canCompact?: boolean;
  /** Whether a managed main ask connection rotates per-turn grants in place (`Connection.rotateGrant`). */
  canRotateMainGrant?: boolean;
  continueOnMac?: Runtime["continueOnMac"];
  link: (ref: string) => string;
  listInApp?: (a: Agent, ref: string) => Promise<void>;
  readExchanges: Runtime["readExchanges"];
  readSessionState: (ref: string) => Promise<SessionState>;
  readSpentSince?: Runtime["readSpentSince"];
}

/**
 * Opens a process on session `resume` (none: a new one) for agent `a`; `opening.kill` kills it while it opens. `isAsk`:
 * it answers the owner (`talk`), so it thinks at an ask's effort when the agent names none, and re-renders standing
 * instructions fresh on every open. `isCompact`: it runs only Life's own compaction (`Connection.compact`).
 */
export type Open = (
  a: Agent,
  resume: string | undefined,
  opening: Opening,
  isAsk?: boolean,
  isCompact?: boolean
) => Promise<Connection>;

/** `message` as the session is sent it: on a runtime that adds `Agent.inForce` to every request itself, as it is; else after it. */
function promptOf(c: Connection, a: Agent, message: string) {
  c.inForce?.(a.inForce ?? "");
  return a.inForce && !c.isInForceOnEveryRequest
    ? `${a.inForce}\n\n${message}`
    : message;
}

/** Logs an ask's timings (`agent-service.runtime`, `what: "ask"`): to its first step, its first words and its whole answer, in ms; nothing waits on them. */
function timedAsk(
  agent: string,
  onUpdate: (u: Update) => void,
  prepareMs: number
) {
  const at = performance.now();
  const ms = () => Math.round(performance.now() - at);
  let firstStepMs: number | undefined;
  let firstWordsMs: number | undefined;
  return {
    ended: (ok: boolean) =>
      log("agent-service.runtime", {
        agent,
        firstStepMs,
        firstWordsMs,
        ok,
        prepareMs,
        what: "ask",
        wholeMs: ms(),
      }),
    onUpdate: (u: Update) => {
      if (u.kind === "working") {
        firstStepMs ??= ms();
      }
      if (u.kind === "words") {
        firstWordsMs ??= ms();
      }
      onUpdate(u);
    },
  };
}

export function sessionRuntime(
  row: SessionRow,
  open: Open,
  keepWarm = KEEP_WARM_MS,
  prewarm?: () => Promise<unknown>
): Runtime {
  /** The sessions kept open across prompts, by agent, each closed after `keepWarm` without a prompt. */
  const kept = new Map<string, Kept>();
  /** The kept session on `ref`. */
  const keptOn = (ref: string) => [...kept.values()].find((k) => k.ref === ref);

  /** Forgets kept session `k`, if it is still the one kept: its timer and its place in `kept`. */
  const forget = (k: Kept) => {
    clearTimeout(k.timer);
    if (kept.get(k.slotKey) === k) {
      kept.delete(k.slotKey);
    }
  };

  /** Closes kept session `k`: forgotten first, its prompt stopped, its process closed (killed while it opens). */
  const closeKept = async (k: Kept) => {
    forget(k);
    if (!k.c) {
      k.opening.kill();
      await k.ready.catch(() => undefined);
      return;
    }
    await k.c.stop();
    await k.c.close();
  };

  /** Closes kept session `k` once it has had no prompt for `keepWarm`. */
  const keepFor = (k: Kept) => {
    clearTimeout(k.timer);
    k.timer = setTimeout(() => {
      if (!k.isPrompting) {
        closeKept(k).catch(() => undefined);
      }
    }, keepWarm);
  };

  /** Awaits `ready`, aborting early if `signal` fires (closing `made` when this call opened it). */
  async function awaitReady(
    ready: Promise<Connection>,
    signal?: AbortSignal,
    owned?: Kept
  ) {
    if (!signal) {
      await ready;
      return;
    }
    if (signal.aborted) {
      if (owned) {
        await closeKept(owned);
      }
      throw new PrePromptCancelled("cancelled");
    }
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new PrePromptCancelled("cancelled"));
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      await Promise.race([ready, aborted]);
    } catch (error) {
      if (error instanceof PrePromptCancelled && owned) {
        await closeKept(owned);
      }
      throw error;
    } finally {
      if (onAbort) {
        signal.removeEventListener("abort", onAbort);
      }
    }
  }

  const configurationOf = (a: Agent): string =>
    JSON.stringify([
      a.model,
      a.effort,
      a.folder,
      a.rules,
      a.isMainSession,
      a.routeSpeed,
      a.agentToolConnection.url,
    ]);
  const slotKeyOf = (a: Agent) =>
    a.subjectKey ? `${a.id}\0${a.subjectKey}` : a.id;

  // Reserve before awaiting an open. Another claim must never replace a prompt still preparing.
  const preparing = new Set<string>();

  const reserve = (
    a: Agent,
    ref: string | null,
    options: Parameters<typeof keptOf>[2]
  ): Disposable & { ready: Promise<Kept> } => {
    const key = slotKeyOf(a);
    if (preparing.has(key) || kept.get(key)?.isPrompting === true) {
      throw new SessionLive("session is answering");
    }
    preparing.add(key);
    return {
      ready: keptOf(a, ref, options),
      [Symbol.dispose](): void {
        preparing.delete(key);
      },
    };
  };

  function isReusableWarm(
    k: Kept,
    a: Agent,
    ref: string | null,
    isAsk: boolean,
    isCompact: boolean,
    isNew: boolean
  ): boolean {
    if (isNew) {
      return false;
    }
    return (
      (ref === null || k.ref === ref) &&
      k.isAsk === isAsk &&
      k.isCompact === isCompact &&
      k.configuration === configurationOf(a) &&
      (k.c === undefined || k.c.canStayWarm?.() !== false) &&
      (k.credentialKey === a.agentToolConnection.key ||
        (isAsk &&
          !isCompact &&
          a.hasTurnGrant !== undefined &&
          (k.canRotate || k.c?.rotateGrant !== undefined)))
    );
  }

  const rethrowUnsafeRotation = async (
    k: Kept,
    a: Agent,
    error: unknown,
    signal?: AbortSignal
  ): Promise<void> => {
    if (error instanceof PrePromptCancelled || error instanceof SessionLive) {
      if (kept.get(k.slotKey) === k) {
        await closeKept(k);
      }
      throw error;
    }
    if (signal?.aborted === true || a.hasTurnGrant?.() === false) {
      await closeKept(k);
      throw new PrePromptCancelled("cancelled");
    }
  };

  const hasRotated = async (
    k: Kept,
    a: Agent,
    signal?: AbortSignal
  ): Promise<boolean> => {
    clearTimeout(k.timer);
    try {
      if (
        k.ref !== undefined &&
        (await row.readSessionState(k.ref)) === "running"
      ) {
        throw new SessionLive("session is running");
      }
      const { c } = k;
      if (!c?.rotateGrant || kept.get(k.slotKey) !== k) {
        return false;
      }
      const ready = c.rotateGrant(a).then((ok) => {
        if (!ok) {
          throw new Error("Cannot refresh this session");
        }
        return c;
      });
      await awaitReady(ready, signal, k);
      if (
        k.ref !== undefined &&
        (await row.readSessionState(k.ref)) === "running"
      ) {
        throw new SessionLive("session is running");
      }
      if (kept.get(k.slotKey) !== k || a.hasTurnGrant?.() !== true) {
        throw new PrePromptCancelled("turn credential unavailable");
      }
      k.credentialKey = a.agentToolConnection.key;
      return true;
    } catch (error) {
      await rethrowUnsafeRotation(k, a, error, signal);
      return false;
    }
  };

  /**
   * Agent `a`'s kept session on `ref` (null: the one kept, or with `isNew` a new one), opened when none fits. It is
   * reserved in `kept` in the same synchronous step as the checks, so a `send`, a `keep` or a `talk` racing it waits on it
   * or is refused; a session another process runs is refused. A kept session on another ref, or opened at another effort,
   * model, or unrotatable turn credential, is closed first, unless it is answering.
   */
  async function keptOf(
    a: Agent,
    ref: string | null,
    {
      isAsk,
      isCompact = false,
      isNew = false,
      signal,
    }: {
      isAsk: boolean;
      isCompact?: boolean;
      isNew?: boolean;
      signal?: AbortSignal;
    }
  ) {
    if (signal?.aborted === true) {
      throw new PrePromptCancelled("cancelled");
    }
    const slotKey = slotKeyOf(a);
    const k = kept.get(slotKey);
    const credKey = a.agentToolConnection.key;
    if (k !== undefined && isReusableWarm(k, a, ref, isAsk, isCompact, isNew)) {
      await awaitReady(k.ready, signal);
      if (k.credentialKey === credKey || (await hasRotated(k, a, signal))) {
        return k;
      }
    }
    if (k?.isPrompting === true) {
      throw new SessionLive(`session ${k.ref} is answering`);
    }
    // Another slot's kept session on it: never two processes on one session.
    if (ref !== null && keptOn(ref) !== undefined && keptOn(ref) !== k) {
      throw new SessionLive(`session ${ref} is running`);
    }
    const made = {
      // Only a session this call makes is new; one resumed was listed when it was.
      agentToList: ref === null ? a : undefined,
      canRotate: Boolean(
        isAsk && !isCompact && a.isMainSession && row.canRotateMainGrant
      ),
      credentialKey: credKey,
      id: a.id,
      isAsk,
      isCompact,
      isPrompting: false,
      configuration: configurationOf(a),
      opening: openingOf(),
      ref: ref ?? undefined,
      slotKey,
    } as Kept;
    // The one before it is let go first: its process gone before another opens.
    const closing = k ? closeKept(k).catch(() => undefined) : undefined;
    kept.set(slotKey, made);
    made.ready = (async () => {
      await closing;
      if (ref && (await row.readSessionState(ref)) === "running") {
        throw new SessionLive(`session ${ref} is running`);
      }
      const c = await open(a, ref ?? undefined, made.opening, isAsk, isCompact);
      Object.assign(made, { c, ref: c.ref });
      if (kept.get(slotKey) !== made) {
        await c.close();
        throw new SessionLive(`session ${c.ref} was closed while it opened`);
      }
      // A process gone (closed, crashed, killed) is no longer kept: the next run opens another. A new session is listed
      // in his app then, once no process of Life's runs it (a resumed one is listed already).
      c.exited.then(async () => {
        forget(made);
        if (made.agentToList) {
          await row.listInApp?.(made.agentToList, c.ref);
        }
      });
      return c;
    })();
    made.ready.catch(() => forget(made));
    await awaitReady(made.ready, signal, made);
    return made;
  }

  /** Prompts kept session `k` with `message` as one run: it stays kept, its `keepWarm` counted from the run's end. */
  function promptOn(
    k: Kept,
    a: Agent,
    message: string,
    onUpdate?: (u: Update) => void,
    onEnded?: (ok: boolean) => void
  ) {
    const { c } = k;
    // A stop between its open and here closed it: refused as a session not taken.
    if (!c || k.isPrompting || kept.get(k.slotKey) !== k) {
      throw new SessionLive(`session ${k.ref} is answering or closed`);
    }
    k.isPrompting = true;
    clearTimeout(k.timer);
    const run = c.prompt(promptOf(c, a, message), onUpdate);
    const ended = run.ended.then(async (end) => {
      onEnded?.(end.ok);
      k.isPrompting = false;
      if (kept.get(k.slotKey) === k) {
        await settleIdle(k);
      }
      return end;
    });
    return {
      begun: run.begun,
      ended,
      link: row.link(c.ref),
      ref: c.ref,
      step: run.step,
    };
  }

  const settleIdle = (k: Kept): Promise<void> | undefined => {
    if (k.isPrompting) {
      return undefined;
    }
    if (k.c?.canStayWarm?.() === false) {
      return closeKept(k);
    }
    keepFor(k);
    return undefined;
  };

  const renewWarmAsk = async (
    slotKey: string,
    existing: Kept
  ): Promise<void> => {
    try {
      await existing.ready;
    } catch {
      return;
    }
    if (kept.get(slotKey) === existing) {
      await settleIdle(existing);
    }
  };

  /** The kept session on `ref` while its talk runs; never a compaction run (`isCompact`), which takes no words. */
  const answeringOn = (ref: string) =>
    [...kept.values()].find(
      (k) => k.ref === ref && k.isPrompting && !k.isCompact && k.c
    );

  const runtime: Runtime = {
    block: row.block,
    warmMain:
      prewarm &&
      (async (ref?: string): Promise<void> => {
        const k = ref ? keptOn(ref) : undefined;
        if (
          k?.isAsk &&
          !k.isCompact &&
          !k.isPrompting &&
          k.c &&
          k.c.canStayWarm?.() !== false &&
          !preparing.has(k.slotKey)
        ) {
          keepFor(k);
        }
        await prewarm();
      }),
    async cancel(ref) {
      await answeringOn(ref)?.c?.stop();
    },
    compact: row.canCompact
      ? async (a, ref) => {
          using reservation = reserve(a, ref, { isAsk: true, isCompact: true });
          const k = await reservation.ready;
          try {
            if (!k.c?.compact || k.isPrompting || kept.get(k.slotKey) !== k) {
              throw new SessionLive(`session ${k.ref} is answering or closed`);
            }
            k.isPrompting = true;
            clearTimeout(k.timer);
            return await k.c.compact();
          } finally {
            await closeKept(k);
          }
        }
      : undefined,
    continueOnMac:
      row.continueOnMac &&
      (async (a, ref) => {
        // His app takes the session: Life's warm process lets it go first.
        const k = keptOn(ref);
        if (k) {
          await closeKept(k);
        }
        const pending = await row.continueOnMac?.(a, ref);
        return pending ?? undefined;
      }),
    async keep(a, ref) {
      const slotKey = slotKeyOf(a);
      const existing = kept.get(slotKey);
      if (preparing.has(slotKey) || existing?.isPrompting === true) {
        return;
      }
      if (
        existing?.canRotate === true &&
        existing.ref === ref &&
        existing.isAsk &&
        !existing.isCompact &&
        existing.configuration === configurationOf(a) &&
        (existing.c === undefined || existing.c.canStayWarm?.() !== false)
      ) {
        await renewWarmAsk(slotKey, existing);
        return;
      }
      await settleIdle(await keptOf(a, ref, { isAsk: true }));
    },
    readExchanges: row.readExchanges,
    readSpentSince: row.readSpentSince,
    async send(a, ref, message) {
      // A turn running beside his would branch the conversation: one kept idle reads idle unless another process holds it.
      if ((await runtime.state(ref)) === "running") {
        throw new SessionLive(`session ${ref} is running`);
      }
      using reservation = reserve(a, ref, { isAsk: false });
      return promptOn(await reservation.ready, a, message);
    },
    async start(a, brief) {
      // A new session is listed in his app once Life's process lets it go (`closeKept`).
      using reservation = reserve(a, null, { isAsk: false, isNew: true });
      return promptOn(await reservation.ready, a, brief);
    },
    async state(ref) {
      const k = keptOn(ref);
      if (!k) {
        return row.readSessionState(ref);
      }
      if (k.isPrompting || !k.c) {
        return "running";
      }
      // Idle in Life's process: free, unless another holds it too (his app opened it), and then Life's lets it go.
      if ((await row.readSessionState(ref)) !== "running") {
        return "idle";
      }
      if (!k.isPrompting) {
        await closeKept(k);
      }
      return "running";
    },
    steer: async (ref, text) =>
      (await answeringOn(ref)?.c?.steer(text)) ?? false,
    async stop(ref) {
      const k = keptOn(ref);
      if (k) {
        await closeKept(k);
      }
    },
    async talk(a, ref, message, onUpdate, signal, isNew) {
      const start = performance.now();
      using reservation = reserve(a, ref, { isAsk: true, isNew, signal });
      const k = await reservation.ready;
      if (signal?.aborted === true || a.hasTurnGrant?.() === false) {
        await closeKept(k);
        throw new PrePromptCancelled("cancelled");
      }
      const timed = timedAsk(
        a.id,
        onUpdate,
        Math.round(performance.now() - start)
      );
      return promptOn(k, a, message, timed.onUpdate, timed.ended);
    },
  };
  return runtime;
}
