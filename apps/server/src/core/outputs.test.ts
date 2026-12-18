import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  agentWorkBeyondAsksOf,
  isAgentWorkBeyondAsksOn,
  isOn,
  offBeyondAsks,
} from "./outputs";
import { setSettings } from "./settings";

// The T3 cutover's live admission (P1.5): on his own Life the agent service runs his own asks of the main session alone;
// workers, wakes, automatic assignment, Start, read-only and Siri turns stay closed; his switch still turns all of it off.
describe("the agent service's switch at live admission", () => {
  afterEach(() => setSettings({ agentService: null }));

  test("his switch turns the whole agent service on and off, his asks included", () => {
    setSettings({ agentService: { runtimes: {} } });
    expect(isOn("agentService")).toBe(true);
    setSettings({ agentService: { off: true, runtimes: {} } });
    expect(isOn("agentService")).toBe(false);
    expect(isAgentWorkBeyondAsksOn()).toBe(false);
    expect(offBeyondAsks()).toBe("Run agents is off (settings: agentService)");
    setSettings({ agentService: null });
    expect(isOn("agentService")).toBe(false);
  });

  test("work beyond his asks runs only where admitted (a test, a second Life), and never with the switch off", () => {
    expect(agentWorkBeyondAsksOf(true, false)).toBe(false);
    expect(agentWorkBeyondAsksOf(false, true)).toBe(false);
    expect(agentWorkBeyondAsksOf(true, true)).toBe(true);
  });

  // A raw read of the preference (`isAgentServiceOn`, `agentService?.off`) would skip the scope.
  test("every production reader goes through `OUTPUTS`, and readers of worker work through the scope", async () => {
    const root = join(import.meta.dir, "..");
    const read = (f: string) => Bun.file(join(root, f)).text();
    const raw = /isAgentServiceOn|agentService\??\.off\b/u;
    const hits: string[] = [];
    for await (const f of new Bun.Glob("**/*.ts").scan(root)) {
      if (!f.endsWith(".test.ts") && raw.test(await read(f))) {
        hits.push(f);
      }
    }
    // Setup writes the preference itself; only `OUTPUTS` reads it.
    expect(hits.toSorted((a, b) => a.localeCompare(b))).toStrictEqual([
      "core/outputs.ts",
      "core/settings.ts",
      "host/setup/init.ts",
    ]);
    expect(await read("core/outputs.ts")).toContain("TEST || !isOwnLife()");
    // What a worker would take (arrivals, the night's marks, Start, agent changes) and the helper's scope.
    for (const f of [
      "host/watcher/watch.ts",
      "host/night/matter-night.ts",
      "memory/owner-requests/owner-request-poll-slices.ts",
      "host/owner-requests/inbox.ts",
      "agent-service/agent-service.ts",
    ]) {
      expect(await read(f)).toContain(`${isAgentWorkBeyondAsksOn.name}()`);
    }
    expect(await read("host/agents/change-registered-agent.ts")).toContain(
      "offBeyondAsks()"
    );
  });
});
