import { clock } from "../../core/clock";
import { writeJson } from "../../core/files";
import type {
  ComputerHandoff,
  ComputerHandoffAction,
  ComputerHandoffStep,
} from "../../memory/asks/computer-handoff";
import {
  COMPUTER_HANDOFFS,
  computerHandoffsVersionOf,
  handoffSummaryOf,
  readComputerHandoff,
  readComputerHandoffs,
} from "../../memory/asks/computer-handoff";
import type { RequestForOwner } from "../../memory/owner-requests/requests-for-owner";
import { NETWORKS } from "../../sources/shared/networks";

// Writers and waiters for Life's menu-bar handoffs (`memory/asks/computer-handoff.ts`). Placing a step writes it to
// `COMPUTER_HANDOFFS` and wakes any watching menu bar; it never opens an app, System Settings or a permission prompt.
// Only an explicit click inside Life's menu bar (`openComputerHandoffAction`) runs its action.

const DEFAULT_ACK_WAIT_MS = 2500;
const MAX_LONG_POLL_MS = 25_000;
const MENU_BAR_LIVE_MS = 60_000;

let lastMenuBarSeenAt = 0;

export interface ComputerHandoffInput {
  action: ComputerHandoffAction;
  detail?: string;
  id: string;
  steps?: ComputerHandoffStep[];
  title: string;
}

const changeWaiters = new Set<() => void>();
const ackWaiters = new Map<string, Set<(handoff: ComputerHandoff) => void>>();

const notifyChange = (): void => {
  const waiting = [...changeWaiters];
  changeWaiters.clear();
  for (const wake of waiting) {
    wake();
  }
};

const notifyAck = (handoff: ComputerHandoff): void => {
  const waiters = ackWaiters.get(handoff.id);
  if (waiters === undefined) {
    return;
  }
  ackWaiters.delete(handoff.id);
  for (const wake of waiters) {
    wake(handoff);
  }
};

const writeHandoffs = (handoffs: readonly ComputerHandoff[]): void => {
  writeJson(COMPUTER_HANDOFFS, handoffs);
  notifyChange();
};

/**
 * Places (or refreshes) a step in Life's menu bar on this computer. Resets `acknowledgedAt` to null so the menu bar
 * confirms it holds the updated step. Opens no app, prompt or System Settings pane.
 */
export function putComputerHandoff(
  input: ComputerHandoffInput,
  now = clock()
): ComputerHandoff {
  const entry: ComputerHandoff = {
    acknowledgedAt: null,
    action: input.action,
    ...(input.detail !== undefined && input.detail !== ""
      ? { detail: input.detail }
      : {}),
    id: input.id,
    requestedAt: now.toISOString(),
    ...(input.steps !== undefined && input.steps.length > 0
      ? { steps: input.steps }
      : {}),
    title: input.title,
  };
  const rest = readComputerHandoffs().filter((h) => h.id !== input.id);
  writeHandoffs([entry, ...rest]);
  return entry;
}

/**
 * Marks the named handoffs acknowledged by Life's menu bar (Mac app or Windows tray) and wakes any in-flight phone
 * answer waiting for confirmation. Returns the acknowledged entries.
 */
export function acknowledgeComputerHandoffs(
  ids: readonly string[],
  now = clock()
): ComputerHandoff[] {
  if (ids.length === 0) {
    return [];
  }
  const wanted = new Set(ids);
  const at = now.toISOString();
  const current = readComputerHandoffs();
  const acknowledged: ComputerHandoff[] = [];
  let changed = false;
  const next: ComputerHandoff[] = [];
  for (const h of current) {
    if (!wanted.has(h.id)) {
      next.push(h);
      continue;
    }
    if (h.acknowledgedAt !== null) {
      acknowledged.push(h);
      next.push(h);
      continue;
    }
    changed = true;
    const updated: ComputerHandoff = { ...h, acknowledgedAt: at };
    acknowledged.push(updated);
    next.push(updated);
  }
  if (changed) {
    writeHandoffs(next);
  }
  for (const h of acknowledged) {
    notifyAck(h);
  }
  return acknowledged;
}

/** Removes a completed or dismissed handoff from Life's menu bar. */
export function clearComputerHandoff(id: string): boolean {
  const current = readComputerHandoffs();
  const next = current.filter((h) => h.id !== id);
  if (next.length === current.length) {
    return false;
  }
  writeHandoffs(next);
  return true;
}

/**
 * Waits up to `waitMs` for Life's menu bar on this computer to acknowledge `id`. Resolves immediately if already
 * acknowledged, or returns the latest stored entry (still `acknowledgedAt: null`) when `waitMs` elapses. Never throws.
 */
export function waitForComputerHandoffAck(
  id: string,
  waitMs = DEFAULT_ACK_WAIT_MS
): Promise<ComputerHandoff | undefined> {
  const current = readComputerHandoff(id);
  if (current === undefined || current.acknowledgedAt !== null || waitMs <= 0) {
    return Promise.resolve(current);
  }
  return new Promise((resolve) => {
    let settled = false;
    const onAck = (handoff: ComputerHandoff) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(handoff);
    };
    const waiters = ackWaiters.get(id) ?? new Set();
    waiters.add(onAck);
    ackWaiters.set(id, waiters);
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      const set = ackWaiters.get(id);
      set?.delete(onAck);
      if (set?.size === 0) {
        ackWaiters.delete(id);
      }
      resolve(readComputerHandoff(id));
    }, waitMs);
  });
}

/** Records that a desktop menu bar / tray just connected or polled for handoffs. */
export const noteMenuBarLive = (nowMs = clock().getTime()): void => {
  lastMenuBarSeenAt = nowMs;
};

/** Whether a desktop menu bar / tray has polled recently enough to acknowledge a handoff live. */
const isMenuBarLive = (nowMs = clock().getTime()): boolean =>
  changeWaiters.size > 0 ||
  (lastMenuBarSeenAt > 0 && nowMs - lastMenuBarSeenAt < MENU_BAR_LIVE_MS);

/** Places a handoff in Life's menu bar and briefly awaits menu-bar acknowledgement when a menu bar is active. */
export async function placeComputerHandoff(
  input: ComputerHandoffInput,
  { now = clock(), waitMs }: { now?: Date; waitMs?: number } = {}
): Promise<ComputerHandoff> {
  const placed = putComputerHandoff(input, now);
  const effectiveWait =
    waitMs ?? (isMenuBarLive(now.getTime()) ? DEFAULT_ACK_WAIT_MS : 0);
  return (await waitForComputerHandoffAck(placed.id, effectiveWait)) ?? placed;
}

/**
 * Reads the current handoffs for `GET /status/handoffs`. When `after` matches the current version and `waitMs > 0`,
 * holds the response up to `MAX_LONG_POLL_MS` until a handoff changes or `signal` aborts.
 */
export async function readComputerHandoffsReply(
  after?: string,
  waitMs = 0,
  signal?: AbortSignal
): Promise<{ handoffs: ComputerHandoff[]; version: string }> {
  noteMenuBarLive();
  const snapshot = () => {
    const handoffs = readComputerHandoffs();
    return { handoffs, version: computerHandoffsVersionOf(handoffs) };
  };
  const first = snapshot();
  const clampedWait = Math.min(Math.max(0, waitMs), MAX_LONG_POLL_MS);
  if (
    after === undefined ||
    after !== first.version ||
    clampedWait === 0 ||
    signal?.aborted === true
  ) {
    return first;
  }
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      changeWaiters.delete(finish);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    changeWaiters.add(finish);
    signal?.addEventListener("abort", finish, { once: true });
    const timer = setTimeout(finish, clampedWait);
  });
  return snapshot();
}

/** Puts a sign-in or setup fix ask in Life's menu bar on his computer (never opening apps on its own) and returns its acknowledgement state. */
export async function showFixOnComputer(c: RequestForOwner) {
  const networkPrefix = ["fix:signed-out/", "fix:not-linked/"].find((p) =>
    c.ref.startsWith(p)
  );
  const network =
    networkPrefix !== undefined ? c.ref.slice(networkPrefix.length) : undefined;
  const label =
    (network !== undefined
      ? (NETWORKS.find((n) => n.name === network)?.label ?? network)
      : undefined) ?? c.title;
  const placed = await placeComputerHandoff({
    action:
      network !== undefined
        ? { kind: "network-sign-in", label, network }
        : { kind: "none" },
    detail: c.context ?? undefined,
    id: c.ref,
    title: c.title,
  });
  const computerHandoff = handoffSummaryOf(placed);
  return {
    at: clock().toISOString(),
    computerHandoff,
    kind: "done-seen" as const,
    line:
      computerHandoff.state === "shown"
        ? "Shown in Life's menu bar on your computer"
        : "Waiting for your computer…",
    state: "not_found" as const,
  };
}
