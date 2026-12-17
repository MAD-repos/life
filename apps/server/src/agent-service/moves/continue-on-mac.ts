import { rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { AgentRow } from "../../agent-service-reads/agent-service-read";
import {
  agentChangeOf,
  agentInRole,
  agentOf,
  openTurn,
  readCursor,
} from "../../agent-service-reads/agent-service-read";
import { BoundedCache } from "../../core/cached";
import { clock } from "../../core/clock";
import { log } from "../../core/log";
import { errorOf } from "../../core/log-line";
import {
  hasLeftOf,
  readOpenSessionRecords,
  sessionOpenInOf,
  TERMINAL_ENTRYPOINT,
  TERMINAL_SESSIONS,
} from "../../host/agents/open-session-records";
import { isReadsOnlyRole } from "../../records/registered-agent";
import { sessionAgentFor } from "../assignments/session-agent";
import type { PendingContinueOnMac } from "../runtimes/contract";
import { isSessionHolder } from "../runtimes/host-sessions";
import { runtimeFor } from "../runtimes/runtime-fallback";
import type { AgentService } from "../store/agent-service-writes";
import { saveCursor } from "../store/agent-service-writes";
import { recordAgentChange } from "../store/agent-session-writes";

// His word to continue an agent's session on his Mac (`continue_on_mac`, his app's tap; his decision of 22 Nov 2026):
// the agent service opens it there through its runtime (`Runtime.continueOnMac`: pi in Terminal, Claude in his Claude app). While
// it is open there its runtime says `running`, so the agent service's wakes wait (`wake`, `wakes/wake-due.ts`) and resume on their own
// once he leaves it: closed, or quiet when a wake is due (`takeBackIfLeft`). No button takes it back.

/**
 * The sessions open outside the agent service, by agent and session: each opened here, or found open by a due wake (logged once),
 * until a wake finds it free and counts what it spent there (`wake-due.ts`). ponytail: per process, so an agent service restart
 * forgets an opening and logs a hold once more.
 */
export const openSessions = new Set<string>();

/** His one refusal while a turn runs: the words his phone shows. */
export const BUSY = "Busy. Try in a moment";

/** Cursor name holding persisted pending `continue_on_mac` launches across restarts. */
export const PENDING_CONTINUE_CURSOR = "pending_continue_on_mac";

interface PersistedPendingContinue {
  readonly ackFile?: string;
  readonly agentId: string;
  readonly askId: string;
  readonly launchFile?: string;
  readonly recordsDir?: string;
  readonly scriptFile?: string;
  readonly session: string;
  readonly startedAt: number;
  readonly timeoutMs: number;
}

interface PendingCallbacks {
  readonly isSessionOpen?: () => boolean;
  readonly onTimeout?: () => Promise<void> | void;
}

/** Optional in-memory callbacks for pending opens (used by fake runtimes); durable state lives in `cursor`. */
const callbacksByDb = new WeakMap<
  AgentService["db"],
  Map<string, PendingCallbacks>
>();

const callbacksFor = (
  db: AgentService["db"]
): Map<string, PendingCallbacks> => {
  let map = callbacksByDb.get(db);
  if (!map) {
    map = new Map();
    callbacksByDb.set(db, map);
  }
  return map;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object";

const isPersistedPending = (
  value: unknown
): value is PersistedPendingContinue =>
  isRecord(value) &&
  typeof value.agentId === "string" &&
  typeof value.askId === "string" &&
  typeof value.session === "string" &&
  typeof value.startedAt === "number" &&
  typeof value.timeoutMs === "number";

/** Per-Database mirror of `PENDING_CONTINUE_CURSOR` so idle ticks avoid repeating the same cursor lookup; fresh DB opens read SQLite once. */
const pendingByDb = new WeakMap<
  AgentService["db"],
  PersistedPendingContinue[]
>();

const parsePendingContinues = (
  raw: string | undefined
): PersistedPendingContinue[] => {
  if (raw === undefined || raw === "") {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isPersistedPending) : [];
  } catch {
    return [];
  }
};

/** Seeds the per-Database pending-continue mirror from a batched cursor lookup without running an extra SQLite read. */
export const hydratePendingContinues = (
  db: AgentService["db"],
  raw: string | undefined
): void => {
  if (!pendingByDb.has(db)) {
    pendingByDb.set(db, parsePendingContinues(raw));
  }
};

const readPendingContinues = (
  db: AgentService["db"]
): PersistedPendingContinue[] => {
  const cached = pendingByDb.get(db);
  if (cached !== undefined) {
    return cached;
  }
  const list = parsePendingContinues(
    readCursor(db, PENDING_CONTINUE_CURSOR) ?? undefined
  );
  pendingByDb.set(db, list);
  return list;
};

const writePendingContinues = (
  db: AgentService["db"],
  entries: readonly PersistedPendingContinue[]
): void => {
  pendingByDb.set(db, [...entries]);
  saveCursor(
    db,
    PENDING_CONTINUE_CURSOR,
    entries.length > 0 ? JSON.stringify(entries) : ""
  );
};

const savePendingLaunch = (
  db: AgentService["db"],
  details: { agentId: string; askId: string; session: string },
  pending: PendingContinueOnMac
): void => {
  const entry: PersistedPendingContinue = {
    ...(pending.ackFile === undefined ? {} : { ackFile: pending.ackFile }),
    agentId: details.agentId,
    askId: details.askId,
    ...(pending.launchFile === undefined
      ? {}
      : { launchFile: pending.launchFile }),
    ...(pending.recordsDir === undefined
      ? {}
      : { recordsDir: pending.recordsDir }),
    ...(pending.scriptFile === undefined
      ? {}
      : { scriptFile: pending.scriptFile }),
    session: details.session,
    startedAt: clock().getTime(),
    timeoutMs: pending.timeoutMs,
  };
  const existing = readPendingContinues(db).filter(
    (item) => item.askId !== details.askId
  );
  writePendingContinues(db, [...existing, entry]);
  if (pending.isSessionOpen !== undefined || pending.onTimeout !== undefined) {
    callbacksFor(db).set(details.askId, {
      isSessionOpen: pending.isSessionOpen,
      onTimeout: pending.onTimeout,
    });
  }
};

/** Whether `agentId` currently has a non-blocking `continue_on_mac` launch waiting for Terminal confirmation. */
export const hasPendingContinue = (
  db: AgentService["db"],
  agentId: string
): boolean => readPendingContinues(db).some((p) => p.agentId === agentId);

/** Whether `askId` is already tracked as a pending `continue_on_mac` launch (idempotent on cursor replay after restart). */
export const hasPendingContinueAsk = (
  db: AgentService["db"],
  askId: string
): boolean => readPendingContinues(db).some((p) => p.askId === askId);

/**
 * Opens agent `id`'s session on his Mac, before his ask's row is written (`applyAgentChanges`, which applies its result):
 * why not, or the agent once it opened (or `{ id, pending: true }` when waiting on Terminal confirmation on a later tick).
 * Refused while an agent service turn runs, while the session is open or opening elsewhere, before it has
 * a session, and on a runtime that can't (Codex); a stopped agent opens too (nothing wakes it).
 */
export async function continueOnMac(
  agentService: AgentService,
  id: string | undefined,
  askId?: string
): Promise<{ error: string } | { id: string; pending?: true }> {
  const a = id ? agentOf(agentService.db, id) : null;
  if (!a) {
    return { error: `no registered agent ${id ?? "named"}` };
  }
  if (!["active", "stopped"].includes(a.status)) {
    return { error: `${a.id} is ${a.status}` };
  }
  if (isReadsOnlyRole(a.role)) {
    // Opened by hand it would hold a full session's tools.
    return { error: "the Siri session only answers Siri" };
  }
  if (a.role === "main") {
    // Ask Life is its agent tool server: it sits in his app's sidebar (`listInApp`), and his hold there is taken back once he left it.
    return { error: "the main session stays in Ask Life" };
  }
  const runtime = runtimeFor(agentService, a.runtime);
  if (!runtime?.continueOnMac) {
    return { error: `not for ${a.runtime} yet` };
  }
  if (openTurn(agentService.db, a.id)) {
    return { error: BUSY };
  }
  if (!a.session) {
    return { error: "it has no session yet" };
  }
  if (
    hasPendingContinue(agentService.db, a.id) ||
    (await runtime.state(a.session)) === "running"
  ) {
    return { error: "its session is already open on your Mac" };
  }
  try {
    const pending = await runtime.continueOnMac(
      sessionAgentFor(agentService.db, a, { session: a.session }),
      a.session
    );
    if (pending) {
      if (askId !== undefined) {
        savePendingLaunch(
          agentService.db,
          { agentId: a.id, askId, session: a.session },
          pending
        );
      }
      return { id: a.id, pending: true };
    }
    openSessions.add(`${a.id} ${a.session}`);
    return { id: a.id };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const MAX_PENDING_CLEANUP_PATHS = 256;

/** Launch artifacts whose removal failed (e.g. locked/EBUSY): retried best-effort on later ticks without blocking settlement. */
const pendingCleanupPaths = new BoundedCache<string, true>(
  MAX_PENDING_CLEANUP_PATHS
);

const removeLaunchFiles = async (
  paths: readonly (string | undefined)[],
  context: { agentId: string; askId: string }
): Promise<void> => {
  await Promise.all(
    paths.map(async (path): Promise<void> => {
      if (path === undefined) {
        return;
      }
      try {
        await rm(path, { force: true });
        pendingCleanupPaths.delete(path);
      } catch (error) {
        if (pendingCleanupPaths.get(path) !== true) {
          pendingCleanupPaths.set(path, true);
          log("agent-service.change", {
            agent: context.agentId,
            ask: context.askId,
            ...errorOf(error),
            what: "continue_on_mac.file_cleanup",
          });
        }
      }
    })
  );
};

const retryPendingCleanups = async (): Promise<void> => {
  const paths = [...pendingCleanupPaths.keys()];
  if (paths.length === 0) {
    return;
  }
  await Promise.all(
    paths.map(async (path): Promise<void> => {
      try {
        await rm(path, { force: true });
        pendingCleanupPaths.delete(path);
      } catch {
        // Keep queued for the next tick; already logged once on first failure.
      }
    })
  );
};

const isPendingConfirmed = async (
  p: PersistedPendingContinue,
  callbacks: PendingCallbacks | undefined
): Promise<boolean> => {
  if (callbacks?.isSessionOpen?.() === true) {
    return true;
  }
  if (
    p.recordsDir !== undefined &&
    readOpenSessionRecords([p.recordsDir]).has(p.session)
  ) {
    return true;
  }
  return p.ackFile !== undefined && (await Bun.file(p.ackFile).exists());
};

const recordSettledContinue = (
  db: AgentService["db"],
  callbacks: Map<string, PendingCallbacks>,
  askId: string,
  entry: { agentId: string; appliedAt: string; error?: string }
): void => {
  recordAgentChange(db, {
    agentId: entry.agentId,
    appliedAt: entry.appliedAt,
    ask: askId,
    error: entry.error,
  });
  log("agent-service.change", {
    agent: entry.agentId,
    ask: askId,
    ...(entry.error === undefined
      ? { id: entry.agentId }
      : { refused: "refused" }),
  });
  callbacks.delete(askId);
};

const settleTimedOutPending = async (
  db: AgentService["db"],
  callbacksMap: Map<string, PendingCallbacks>,
  p: PersistedPendingContinue,
  appliedAt: string
): Promise<void> => {
  try {
    await callbacksMap.get(p.askId)?.onTimeout?.();
  } catch (error) {
    log("agent-service.change", {
      agent: p.agentId,
      ask: p.askId,
      ...errorOf(error),
      what: "continue_on_mac.timeout_cleanup",
    });
  }
  await removeLaunchFiles([p.launchFile, p.scriptFile, p.ackFile], p);
  recordSettledContinue(db, callbacksMap, p.askId, {
    agentId: p.agentId,
    appliedAt,
    error: "No answer from your Mac",
  });
};

const isPendingSettled = async (
  db: AgentService["db"],
  callbacksMap: Map<string, PendingCallbacks>,
  p: PersistedPendingContinue,
  at: { iso: string; ms: number }
): Promise<boolean> => {
  if (agentChangeOf(db, p.askId)) {
    callbacksMap.delete(p.askId);
    return true;
  }
  if (await isPendingConfirmed(p, callbacksMap.get(p.askId))) {
    await removeLaunchFiles([p.ackFile, p.scriptFile], p);
    openSessions.add(`${p.agentId} ${p.session}`);
    recordSettledContinue(db, callbacksMap, p.askId, {
      agentId: p.agentId,
      appliedAt: at.iso,
    });
    return true;
  }
  if (at.ms - p.startedAt >= p.timeoutMs) {
    await settleTimedOutPending(db, callbacksMap, p, at.iso);
    return true;
  }
  return false;
};

/** Confirms or times out pending non-blocking `continue_on_mac` opens without sleeping inside the tick. */
export const settlePendingContinues = async (
  agentService: AgentService
): Promise<void> => {
  await retryPendingCleanups();
  const entries = readPendingContinues(agentService.db);
  if (entries.length === 0) {
    return;
  }
  const at = { iso: clock().toISOString(), ms: clock().getTime() };
  const settled = await Promise.all(
    entries.map((entry) =>
      isPendingSettled(
        agentService.db,
        callbacksFor(agentService.db),
        entry,
        at
      )
    )
  );
  const remaining = entries.filter((_, index) => !settled[index]);
  if (remaining.length !== entries.length) {
    writePendingContinues(agentService.db, remaining);
  }
};

/** The holders ended, each once: a holder still ending stays in its record a moment. ponytail: grows by one pid per take-back, for the helper's life. */
const takenBack = new Set<number>();

/**
 * Takes agent `a`'s session back from his Mac once he left it (`hasLeftOf`, his ruling of 22 Nov 2026: no button, Life
 * takes control back by itself): its holder (Life's Terminal launcher, or his Claude app's process for it, checked by
 * `isSessionHolder`) is ended with SIGTERM, logged once, and the next tick wakes it. Never the agent service's own runs (`sdk-*`).
 */
export async function takeBackIfLeft(a: AgentRow) {
  const r = a.session ? readOpenSessionRecords().get(a.session) : undefined;
  if (
    !(r && sessionOpenInOf(r) && hasLeftOf(r, clock().getTime())) ||
    takenBack.has(r.pid)
  ) {
    return;
  }
  if (!(await isSessionHolder(r))) {
    // Life's own record outlived its launcher: dropped, so its pid's new owner never holds the agent's wakes.
    if (r.entrypoint === TERMINAL_ENTRYPOINT) {
      rmSync(join(TERMINAL_SESSIONS, `${r.pid}.json`), { force: true });
    }
    return;
  }
  try {
    process.kill(r.pid, "SIGTERM");
    takenBack.add(r.pid);
    log("agent-service.session_taken_back", {
      agent: a.id,
      runtime: a.runtime,
    });
  } catch (e) {
    log("agent-service.session_taken_back", {
      agent: a.id,
      ok: false,
      ...errorOf(e),
    });
  }
}

/** `takeBackIfLeft` for the main session, which has no due wake: his app never holds Ask Life past `LEFT_AFTER_MS` quiet. */
export async function takeBackMainIfLeft(agentService: AgentService) {
  const main = agentInRole(agentService.db, "main");
  if (main?.status === "active") {
    await takeBackIfLeft(main);
  }
}
