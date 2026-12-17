import { expect, spyOn, test } from "bun:test";
import { readFile, rm, writeFile } from "node:fs/promises";
import { readJson } from "../core/files";
// biome-ignore lint/performance/noNamespaceImport: a test spies on its functions
import * as lock from "../core/lock";
import { AGENT_SERVICE_PARKED } from "../core/paths";
import { watch } from "../host/watcher/watch";
import { WATCH_JOBS } from "../host/watcher/watch-jobs";
import { INSTRUCTIONS } from "../memory/ledger/instructions";
import { openAgentService } from "./agent-service";
// biome-ignore lint/performance/noNamespaceImport: a test spies on its functions
import * as writes from "./store/agent-service-writes";

// Life's start on a v1 instruction line its one-time conversion can't read (made up): neither the observer nor the
// agent service starts. Removed with the conversion.

const LINE = `${JSON.stringify({
  at: "2026-11-18T10:00:00.000Z",
  effect: "teleport",
  id: "ins_00000000001a",
  said: "Beam me up",
  schemaVersion: 1,
  scope: "all",
  text: "Beam me up",
})}\n`;
const UNREAD = "unknown effect teleport";

test("case start-refused-on-unconverted-instructions: the agent service parks (the Agents card goes red) and opens no store; the watcher crashes before any job", async (): Promise<void> => {
  await writeFile(INSTRUCTIONS, LINE);
  const held = spyOn(lock, "hold").mockResolvedValue(undefined);
  const opened = spyOn(writes, "openAgentServiceStore");
  const jobs = WATCH_JOBS.map((job) => spyOn(job, "start"));
  try {
    // It parks for good: the race ends on what it wrote.
    await Promise.race([openAgentService(), Bun.sleep(500)]);
    expect(readJson<{ error: string }>(AGENT_SERVICE_PARKED)?.error).toContain(
      UNREAD
    );
    expect(opened).not.toHaveBeenCalled();

    await expect(watch()).rejects.toThrow(UNREAD);
    for (const job of jobs) {
      expect(job).not.toHaveBeenCalled();
    }
    expect(await readFile(INSTRUCTIONS, "utf8")).toBe(LINE);
  } finally {
    for (const s of [held, opened, ...jobs]) {
      s.mockRestore();
    }
    await rm(INSTRUCTIONS, { force: true });
    await rm(AGENT_SERVICE_PARKED, { force: true });
  }
});
