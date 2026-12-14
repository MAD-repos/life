import { describe, expect, it } from "bun:test";
import { testWorkspace } from "../shared/test-workspace";
import {
  finishJob,
  memoryShims,
  queuedJob,
  readUntil,
} from "./heavy-job-fixture";

const LOW_FREE_PERCENT = 9;
const HEALTHY_FREE_PERCENT = 75;
const HIGH_SWAP_MB = 20_001;
const MEMORY_TEST_TIMEOUT_MS = 30_000;

const awaitReadyAndFinish = async (
  job: ReturnType<typeof queuedJob>
): Promise<number | null> => {
  await readUntil(job.stdout, "READY");
  await finishJob(job);
  return job.exitCode;
};

const runBlockedDefault = async (
  free: number,
  swap: number
): Promise<number | null> => {
  using state = testWorkspace();
  memoryShims(state.path, free, swap);
  const job = queuedJob(state.path);
  try {
    await readUntil(job.stderr, "guard=mem/swap/release/land");
    memoryShims(state.path);
    return await awaitReadyAndFinish(job);
  } finally {
    job.kill();
    await job.exited;
  }
};

const runReleaseThenDefault = async (): Promise<number | null> => {
  using state = testWorkspace();
  memoryShims(state.path);
  const release = queuedJob(state.path, "release");
  const queuedJobs: ReturnType<typeof queuedJob>[] = [release];
  try {
    await readUntil(release.stdout, "READY");
    const queued = queuedJob(state.path);
    queuedJobs.push(queued);
    await readUntil(queued.stderr, "guard=mem/swap/release/land");
    await finishJob(release);
    return await awaitReadyAndFinish(queued);
  } finally {
    for (const job of queuedJobs) {
      job.kill();
    }
    await Promise.all(
      queuedJobs.map(
        (job: ReturnType<typeof queuedJob>): Promise<number> => job.exited
      )
    );
  }
};

describe("heavy lane memory and release guards", (): void => {
  for (const [label, free, swap] of [
    ["low memory", LOW_FREE_PERCENT, 0],
    ["high swap", HEALTHY_FREE_PERCENT, HIGH_SWAP_MB],
  ] as const) {
    it(
      `default slot still blocks on ${label}`,
      async (): Promise<void> => {
        expect(await runBlockedDefault(free, swap)).toBe(0);
      },
      MEMORY_TEST_TIMEOUT_MS
    );
  }

  it(
    "release lane runs immediately and pauses queued default jobs until it finishes",
    async (): Promise<void> => {
      expect(await runReleaseThenDefault()).toBe(0);
    },
    MEMORY_TEST_TIMEOUT_MS
  );
});
