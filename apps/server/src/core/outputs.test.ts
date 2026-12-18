import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { agentServiceOnOf } from "./outputs";

// T3 cutover P0.1: a real install never runs the old agent service, whatever the saved preference.
describe("the agent service's switch during the T3 cutover", () => {
  test("stays off on a real install even with a saved-on preference", () => {
    const savedOn = {
      agentService: { agentsRepo: "/tmp/agents", runtimes: {} },
    };
    expect(agentServiceOnOf(savedOn, false)).toBe(false);
    expect(agentServiceOnOf({}, false)).toBe(false);
    // Tests still drive the kept agent service, and its own off switch still holds there.
    expect(agentServiceOnOf(savedOn, true)).toBe(true);
    expect(
      agentServiceOnOf({ agentService: { off: true, runtimes: {} } }, true)
    ).toBe(false);
  });

  // A raw read of the preference (`isAgentServiceOn`, `agentService?.off`) would see a saved-on install as on.
  test("every production reader goes through `OUTPUTS`", async () => {
    const root = join(import.meta.dir, "..");
    const raw = /isAgentServiceOn|agentService\??\.off\b/u;
    const hits: string[] = [];
    const files = new Bun.Glob("**/*.ts").scan(root);
    for await (const f of files) {
      if (
        !f.endsWith(".test.ts") &&
        raw.test(await Bun.file(join(root, f)).text())
      ) {
        hits.push(f);
      }
    }
    // Setup writes the preference itself; only `OUTPUTS` reads it.
    expect(hits.toSorted((a, b) => a.localeCompare(b))).toStrictEqual([
      "core/outputs.ts",
      "core/settings.ts",
      "host/setup/init.ts",
    ]);
    expect(await Bun.file(join(root, "core/outputs.ts")).text()).toContain(
      "agentServiceOnOf(settings(), TEST)"
    );
  });
});
