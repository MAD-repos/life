import { describe, expect, it, onTestFinished } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentOf } from "../../agent-service-reads/agent-service-read";
import { clock, HOUR } from "../../core/clock";
import { AGENT_SERVICE_ID } from "../../core/life-names";
import { requested } from "../../host/acts/change-todo-item";
import { ask } from "../../host/owner-requests/asks";
import type { PendingContinueOnMac } from "../runtimes/contract";
import { advance, setup } from "../test-support/test-agent-service";
import { applyAgentChanges } from "./agent-changes";
import { hasPendingContinue, settlePendingContinues } from "./continue-on-mac";

const PENDING_TIMEOUT_MS = 10_000;

const queueAgentChange = (
  seq: number,
  agent: string,
  action: "continue_on_mac" | "stop"
): void => {
  const nowMs = clock().getTime();
  ask(
    requested(`cleanup-err-${seq}`, action, new Date(nowMs).toISOString()),
    {
      agent: AGENT_SERVICE_ID,
      agentChange: { action, agent },
      confidence: "high",
    },
    "connector",
    "asked in a chat",
    nowMs
  );
};

interface UndeletableFixture {
  env: ReturnType<typeof setup>;
  id: string;
  launchFile: string;
  otherId: string;
}

const setupUndeletableLaunch = async (): Promise<UndeletableFixture> => {
  const dir = await mkdtemp(join(tmpdir(), "life-continue-cleanup-err-"));
  onTestFinished(() => rm(dir, { force: true, recursive: true }));
  const env = setup();
  const [id, otherId] = [await env.waiting(HOUR), await env.waiting(HOUR)];
  // A directory at `launchFile` makes non-recursive `rm(path, { force: true })` fail reliably with EISDIR.
  const launchFile = join(dir, "undeletable-launch");
  await mkdir(launchFile);
  env.agentService.runtimes.fake = {
    ...env.fake.runtime,
    continueOnMac: (): Promise<PendingContinueOnMac> =>
      Promise.resolve({
        ackFile: join(dir, "launch.ack"),
        launchFile,
        recordsDir: join(dir, "records"),
        timeoutMs: PENDING_TIMEOUT_MS,
      }),
  };
  queueAgentChange(1, id, "continue_on_mac");
  await applyAgentChanges(env.agentService);
  return { env, id, launchFile, otherId };
};

describe("continue-on-mac-cleanup-error-isolated", (): void => {
  it("continue-on-mac-cleanup-error-isolated: an undeletable launch artifact never blocks settlement or unrelated changes and retries cleanup on later ticks", async (): Promise<void> => {
    const { env, id, launchFile, otherId } = await setupUndeletableLaunch();
    expect(hasPendingContinue(env.agentService.db, id)).toBe(true);
    advance(PENDING_TIMEOUT_MS);
    queueAgentChange(2, otherId, "stop");
    await applyAgentChanges(env.agentService);
    expect([
      hasPendingContinue(env.agentService.db, id),
      agentOf(env.agentService.db, otherId)?.status,
    ]).toStrictEqual([false, "stopped"]);
    await rm(launchFile, { force: true, recursive: true });
    await writeFile(launchFile, '{"secret":"stale"}');
    await settlePendingContinues(env.agentService);
    expect(await Bun.file(launchFile).exists()).toBe(false);
  });
});
