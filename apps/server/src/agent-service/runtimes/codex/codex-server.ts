import type { FSWatcher } from "node:fs";
import { watch } from "node:fs";
import { tmpdir } from "node:os";
import { clock, HOUR } from "../../../core/clock";
import { log } from "../../../core/log";
import type { CodexWarmLease } from "../../../models/runtime-auth";
import {
  CODEX_COMPONENT_ROOT,
  isCodexDrainRequested,
  takeCodexWarmUse,
} from "../../../models/runtime-auth";
import {
  EXIT_WITHIN_MS,
  openingOf,
  spawnFor,
  withinLaunch,
} from "../session-runtime";

// One `codex app-server` per config home, shared by its threads (3 Dec 2026, after Nod's one warm
// app-server): requests multiplexed by id, notifications routed by their thread, approvals answered by the runtime's
// own rule. A thread's connection ends with `thread/unsubscribe` (`release`), never the server's end. The server exits
// once no thread is subscribed for `keepWarm`; one older than `FRESH_FOR_MS` takes no new thread and exits once its own
// let go, so its hooks' trust and the guard's facts (read at its spawn) are read again within the hour.

/** How long a server takes new threads after its spawn. */
const FRESH_FOR_MS = HOUR;
/** Fallback poll for drain requests while a warm server is alive, if `fs.watch` misses or fails to arm. */
const DRAIN_POLL_MS = 1000;

/** Watches `componentRoot` for drain requests while a warm server is alive; returns its stop callback. */
const watchCodexDrain = (
  componentRoot: string,
  onDrain: () => void
): (() => void) => {
  const onSignal = (): void => {
    if (isCodexDrainRequested(componentRoot)) {
      onDrain();
    }
  };
  let watcher: FSWatcher | undefined;
  try {
    watcher = watch(componentRoot, onSignal);
    watcher.on("error", (): void => {
      watcher?.close();
      watcher = undefined;
    });
  } catch {
    watcher = undefined;
  }
  const poll = setInterval(onSignal, DRAIN_POLL_MS);
  poll.unref?.();
  return (): void => {
    watcher?.close();
    watcher = undefined;
    clearInterval(poll);
  };
};

/** What a thread hears of the server: its notifications, and the server's end. */
export interface ThreadEar {
  /** Whether this thread has active work (a running turn or compaction); defaults to true when omitted. */
  isBusy?: () => boolean;
  onExit: () => void;
  onNotice: (method: string, params: Record<string, unknown>) => void;
}

export interface CodexServer {
  canReload?: (ref: string) => boolean;
  /** Closes the server immediately and waits for its process to exit. */
  close: () => Promise<void>;
  mainHome?: string;
  /** Re-evaluates whether any subscribed thread still has active work. */
  refresh?: () => void;
  /** Stops hearing thread `id` and unsubscribes it. */
  release: (id: string) => void;
  request: (
    method: string,
    params?: Record<string, unknown>,
    budget?: number
  ) => Promise<Record<string, unknown>>;
  /** Hears thread `id`'s notifications until `release` or the server's end. */
  subscribe: (id: string, ear: ThreadEar) => void;
}

/** Codex answered a request with an error of its own: what it asked did not happen. */
export class CodexRefusal extends Error {}

interface RpcLine {
  error?: { code?: number; message?: string };
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
}

interface Server extends CodexServer {
  at: number;
  claimed?: boolean;
  ready: Promise<void>;
  renew: () => void;
  /** Takes no new thread, and ends once its own let go. */
  retire: () => void;
}

/**
 * The runtime's server, spawned by `spec` (its command and environment) when none takes threads; `answer` replies to
 * the server's own requests (an approval) by the runtime's rule.
 */
export function codexServerOf(
  spec: () => Promise<{
    command: string[];
    env: Record<string, string>;
    mainHome?: string;
    dispose?: () => Promise<void>;
  }>,
  answer: (
    method: string,
    params: Record<string, unknown> | undefined
  ) => object,
  keepWarm: number,
  launchWithin: number,
  componentRoot = CODEX_COMPONENT_ROOT
) {
  let current: Server | undefined;

  function spawnServer() {
    const pending = new Map<
      number,
      {
        reject: (e: Error) => void;
        resolve: (r: Record<string, unknown>) => void;
        deadline: Timer;
      }
    >();
    const threads = new Map<string, ThreadEar>();
    let nextId = 1;
    let timer: Timer | undefined;
    let idleCheck: Timer | undefined;
    let stopDrainWatch: () => void = (): void => undefined;
    let lease: CodexWarmLease | undefined;
    let write: (msg: object) => void = () => undefined;
    let close: () => Promise<void> = () => Promise.resolve();
    let isReady = false;
    let isRetired = false;
    /** Set once it starts closing: no request is written to it, and it is no longer `current`. */
    let isClosed = false;
    const detachThreads = (): void => {
      for (const ear of threads.values()) {
        ear.onExit();
      }
      threads.clear();
    };
    const stopNow = (): void => {
      isClosed = true;
      clearTimeout(timer);
      clearTimeout(idleCheck);
      idleCheck = undefined;
      stopDrainWatch();
      stopDrainWatch = (): void => undefined;
      if (current === s) {
        current = undefined;
      }
      detachThreads();
    };
    const closeNow = (): Promise<void> => {
      stopNow();
      return close().catch(() => undefined);
    };
    const hasActiveWork = (): boolean =>
      !isReady ||
      pending.size > 0 ||
      [...threads.values()].some((ear) => ear.isBusy?.() ?? true);
    const markBusy = (): void => {
      clearTimeout(idleCheck);
      idleCheck = undefined;
      lease?.setBusy(true);
    };
    const checkActivity = (): void => {
      if (isClosed) {
        return;
      }
      if (hasActiveWork()) {
        markBusy();
        return;
      }
      lease?.setBusy(false);
      if (isCodexDrainRequested(componentRoot)) {
        stopNow();
        timer = setTimeout(closeNow, 0);
      }
    };
    const scheduleIdleCheck = (): void => {
      if (isClosed) {
        return;
      }
      if (hasActiveWork()) {
        markBusy();
        return;
      }
      if (!idleCheck) {
        idleCheck = setTimeout((): void => {
          idleCheck = undefined;
          checkActivity();
        }, 0);
      }
    };

    const s: Server = {
      at: clock().getTime(),
      canReload: (ref: string): boolean =>
        s.claimed === true &&
        !isClosed &&
        !isRetired &&
        !hasActiveWork() &&
        threads.size === 1 &&
        threads.has(ref) &&
        clock().getTime() - s.at <= FRESH_FOR_MS &&
        !isCodexDrainRequested(componentRoot),
      close: closeNow,
      ready: Promise.resolve(),
      refresh: scheduleIdleCheck,
      renew: () => whenIdle(),
      release(id) {
        if (!threads.delete(id)) {
          return;
        }
        s.request("thread/unsubscribe", { threadId: id }).catch(
          () => undefined
        );
        whenIdle();
      },
      request: (method, params, budget = launchWithin) =>
        new Promise((resolve, reject) => {
          if (isClosed) {
            reject(new Error("codex app-server exited"));
            return;
          }
          // A request in flight keeps it warm: a slow `thread/start` on a loaded Mac once outlived `keepWarm` (#2203).
          clearTimeout(timer);
          markBusy();
          const id = nextId;
          nextId += 1;
          const within =
            method === "turn/interrupt" || method === "thread/unsubscribe"
              ? Math.min(EXIT_WITHIN_MS, budget)
              : budget;
          const deadline = setTimeout(() => {
            s.retire();
            replied(id, {
              error: {
                message: `codex app-server ${method} did not answer within ${within} ms`,
              },
            });
          }, within);
          pending.set(id, { deadline, reject, resolve });
          write({ id, method, ...(params ? { params } : {}) });
        }),
      retire() {
        isRetired = true;
        if (current === s) {
          current = undefined;
        }
        whenIdle();
      },
      subscribe(id, ear) {
        clearTimeout(timer);
        threads.set(id, ear);
        if (ear.isBusy?.() ?? true) {
          markBusy();
        } else {
          scheduleIdleCheck();
        }
      },
    };

    /** With no thread left and no request waiting: a retired server ends now, the current one after `keepWarm`. */
    const whenIdle = () => {
      scheduleIdleCheck();
      if (isClosed || threads.size > 0 || pending.size > 0) {
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(closeNow, isRetired ? 0 : keepWarm);
    };

    /** The server's reply to request `id`. */
    const replied = (id: number, msg: RpcLine) => {
      const wait = pending.get(id);
      if (!wait) {
        return;
      }
      clearTimeout(wait.deadline);
      pending.delete(id);
      whenIdle();
      if (msg.error) {
        const why = msg.error.message ?? `RPC error ${msg.error.code}`;
        // Only Codex's own reply has a code: a request cut or timed out here may have gone through.
        wait.reject(
          msg.error.code === undefined ? new Error(why) : new CodexRefusal(why)
        );
      } else {
        wait.resolve(msg.result ?? {});
      }
    };

    const heard = (line: string) => {
      let msg: RpcLine;
      try {
        msg = JSON.parse(line) as RpcLine;
      } catch {
        return;
      }
      if (msg.id !== undefined && msg.method) {
        write({ id: msg.id, ...answer(msg.method, msg.params) });
      } else if (typeof msg.id === "number") {
        replied(msg.id, msg);
      } else if (msg.method) {
        const p = msg.params ?? {};
        threads
          .get(String(p.threadId ?? p.conversationId))
          ?.onNotice(msg.method, p);
        scheduleIdleCheck();
      }
    };

    const handleExit = (why: string): void => {
      isClosed = true;
      clearTimeout(timer);
      clearTimeout(idleCheck);
      idleCheck = undefined;
      stopDrainWatch();
      stopDrainWatch = (): void => undefined;
      if (current === s) {
        current = undefined;
      }
      for (const id of pending.keys()) {
        replied(id, { error: { message: `codex app-server exited (${why})` } });
      }
      detachThreads();
    };

    s.ready = (async () => {
      const {
        child: p,
        lease: warmLease,
        mainHome,
      } = await startWithLease(spec, componentRoot);
      lease = warmLease;
      s.mainHome = mainHome;
      /** Why it ended: the spawn's error, else its exit code and signal. */
      const whyOf = (e: Error | undefined) =>
        e?.message ?? `code ${p.child.exitCode}, signal ${p.child.signalCode}`;
      const notStarted = p.exited.then((e) => {
        throw new Error(`codex app-server exited as it started (${whyOf(e)})`);
      });
      notStarted.catch(() => undefined);
      write = (msg) => {
        if (!p.child.stdin.destroyed) {
          p.child.stdin.write(`${JSON.stringify(msg)}\n`);
        }
      };
      close = () => p.close();
      let buffer = "";
      p.child.stdout.setEncoding("utf8");
      p.child.stdout.on("data", (chunk: string) => {
        buffer += chunk;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const l of lines) {
          if (l.trim()) {
            heard(l);
          }
        }
      });
      p.exited.then((e) => handleExit(whyOf(e)));
      if (isClosed) {
        await close();
        throw new Error("codex app-server exited");
      }
      stopDrainWatch = watchCodexDrain(componentRoot, checkActivity);
      await withinLaunch(
        s.request("initialize", {
          capabilities: { experimentalApi: true },
          clientInfo: { name: "life-agent-service", version: "1" },
        }),
        "codex app-server",
        launchWithin,
        () => close(),
        [notStarted]
      );
      write({ method: "initialized" });
      isReady = true;
      whenIdle();
    })();
    s.ready.catch(() => {
      if (current === s) {
        current = undefined;
      }
    });
    return s;
  }

  /** The server taking threads now: spawned when none does, one past `FRESH_FOR_MS` retired. */
  return async (isClaim = false): Promise<CodexServer> => {
    if (current && clock().getTime() - current.at > FRESH_FOR_MS) {
      const old = current;
      current = undefined;
      old.ready.then(old.retire).catch(() => undefined);
    }
    if (isClaim && current?.claimed === true) {
      current.retire();
    }
    current ??= spawnServer();
    const s = current;
    if (isClaim) {
      s.claimed = true;
    }
    await s.ready;
    if (!(isClaim || s.claimed)) {
      s.renew();
    }
    return s;
  };
}

// Acquire before resolving the version. A warm server holds its warm lease through process exit and marks busy only during active work.
const startWithLease = async (
  spec: Parameters<typeof codexServerOf>[0],
  componentRoot: string
): Promise<{
  child: ReturnType<typeof spawnFor>;
  lease: CodexWarmLease;
  mainHome?: string;
}> => {
  const lease = await takeCodexWarmUse(componentRoot);
  let cleanup: (() => Promise<void>) | undefined;
  try {
    const { command, env, mainHome, dispose } = await spec();
    cleanup = dispose;
    const child = spawnFor({ folder: tmpdir() }, command, env, openingOf());
    child.exited.then(lease.release, lease.release);
    if (dispose) {
      child.exited.then(dispose, dispose).catch(() =>
        log("agent-service.runtime", {
          what: "codex home cleanup",
          ok: false,
        })
      );
    }
    return { child, lease, mainHome };
  } catch (error) {
    lease.release();
    await cleanup?.();
    throw error;
  }
};

/** Which server a thread runs on: Ask Life's dedicated one, the main session's, read-only turns' or the workers'. */
export type ServerKind = "asks" | "main" | "reader" | "worker";

/**
 * Whether a server of `kind` runs as his own (his hooks and environment, every approval accepted): on his own Life
 * (`isOwn`), any but the readers', whose every approval is declined.
 */
export const isOwnServerOf = (kind: ServerKind, isOwn: boolean): boolean =>
  isOwn && kind !== "reader";

/** The server of a thread: a read-only turn's first, then Ask Life's dedicated one, the main session's, the workers'. */
export const serverKindOf = (
  isMain: boolean,
  isDedicated: boolean,
  isReader: boolean
): ServerKind => {
  if (isReader) {
    return "reader";
  }
  if (isDedicated) {
    return "asks";
  }
  return isMain ? "main" : "worker";
};
