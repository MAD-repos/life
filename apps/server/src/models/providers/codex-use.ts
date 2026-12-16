import { randomUUID } from "node:crypto";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  held,
  oneAtATimeAcross,
  releasePath,
  takeOwned,
} from "../../core/lock";

// Readers hold independent PID locks. Hold the switch lock only for admission or
// publication, never during download, login, an agent turn or a model request.
const gate = (root: string): string => join(root, "switch.lock");
const DRAIN_LOCK = "drain.lock";
const WARM_CODEX_USE = "warm";
const BUSY_CODEX_USE = "busy";
const DRAIN_WAIT_MS = 6000;
const DRAIN_POLL_MS = 25;

class CodexBusyError extends Error {
  override name = "CodexBusyError";
}
const isCodexBusyError = (error: unknown): boolean =>
  error instanceof CodexBusyError;
const busy = (): Error =>
  new CodexBusyError("Codex is in use. Finish current sessions and retry.");

interface CodexWarmLease {
  release: () => void;
  setBusy: (isBusy: boolean) => void;
}
const isCodexDrainRequested = (root: string): boolean =>
  held(join(root, DRAIN_LOCK)) !== null;

const takeCodexUse = async (root: string): Promise<() => void> => {
  await mkdir(root, { recursive: true, mode: 0o700 });
  return await oneAtATimeAcross(gate(root))(() => {
    const path = join(root, `use-${randomUUID()}.lock`);
    const token = takeOwned(path);
    if (token === null) {
      throw busy();
    }
    return Promise.resolve((): void => {
      releasePath(path, token);
    });
  });
};
const takeCodexWarmUse = async (root: string): Promise<CodexWarmLease> => {
  await mkdir(root, { recursive: true, mode: 0o700 });
  return await oneAtATimeAcross(gate(root))(() => {
    const id = randomUUID();
    const warmPath = join(root, `use-${id}.lock`);
    const busyPath = join(root, `use-${id}-busy.lock`);
    const warmToken = takeOwned(warmPath, WARM_CODEX_USE);
    if (warmToken === null) {
      throw busy();
    }
    let busyToken: string | undefined =
      takeOwned(busyPath, BUSY_CODEX_USE) ?? undefined;
    if (busyToken === undefined) {
      releasePath(warmPath, warmToken);
      throw busy();
    }
    let isReleased = false;
    const release = (): void => {
      if (isReleased) {
        return;
      }
      isReleased = true;
      if (busyToken !== undefined) {
        releasePath(busyPath, busyToken);
        busyToken = undefined;
      }
      releasePath(warmPath, warmToken);
    };
    const setBusy = (isBusy: boolean): void => {
      if (isReleased) {
        return;
      }
      if (isBusy) {
        busyToken ??= takeOwned(busyPath, BUSY_CODEX_USE) ?? undefined;
        return;
      }
      if (busyToken !== undefined) {
        releasePath(busyPath, busyToken);
        busyToken = undefined;
      }
    };
    return Promise.resolve({ release, setBusy });
  });
};
const liveUses = async (
  root: string
): Promise<{ note: string; pid: string; since: Date }[]> =>
  (await readdir(root))
    .filter((name) => name.startsWith("use-"))
    .flatMap((name) => {
      const owner = held(join(root, name));
      return owner ? [owner] : [];
    });
const drainWarmUses = async (root: string, waitMs: number): Promise<void> => {
  const drainPath = join(root, DRAIN_LOCK);
  const token = takeOwned(drainPath);
  const deadline = performance.now() + waitMs;
  try {
    while (true) {
      // biome-ignore lint/performance/noAwaitInLoops: polls until idle warm servers finish exiting
      const uses = await liveUses(root);
      if (uses.length === 0) {
        return;
      }
      if (
        uses.some((u) => u.note !== WARM_CODEX_USE) ||
        performance.now() >= deadline
      ) {
        throw busy();
      }
      await Bun.sleep(DRAIN_POLL_MS);
    }
  } finally {
    if (token !== null) {
      releasePath(drainPath, token);
    }
  }
};
const whileCodexIsIdle = async (
  root: string,
  run: () => void | Promise<void>,
  waitMs = DRAIN_WAIT_MS
): Promise<void> =>
  await oneAtATimeAcross(gate(root))(async () => {
    const uses = await liveUses(root);
    if (uses.some((u) => u.note !== WARM_CODEX_USE)) {
      throw busy();
    }
    if (uses.length > 0) {
      await drainWarmUses(root, waitMs);
    }
    await run();
  });
const duringCodexUse = async <T>(
  root: string,
  run: () => Promise<T>
): Promise<T> => {
  const release = await takeCodexUse(root);
  try {
    return await run();
  } finally {
    release();
  }
};

export {
  CodexBusyError,
  type CodexWarmLease,
  duringCodexUse,
  isCodexBusyError,
  isCodexDrainRequested,
  takeCodexUse,
  takeCodexWarmUse,
  whileCodexIsIdle,
};
