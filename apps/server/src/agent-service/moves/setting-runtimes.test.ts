import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import {
  agentChangeOf,
  agentInRole,
} from "../../agent-service-reads/agent-service-read";
import { latestMoveOf } from "../../agent-service-reads/move-read";
import { setSettings } from "../../core/settings";
import { standUp } from "../assignments/role-agents";
import { fakeRuntime } from "../test-support/fake-runtime";
import type { TestAgentService } from "../test-support/test-agent-service";
import { seeding, setup } from "../test-support/test-agent-service";
import { followRuntimeSettings } from "./agent-changes";

// A standing role's selection setting followed (#2668, his word of 9 Dec 2026): a change of instance switches its agent
// as his `hand_over` would; his own switch away from the setting stays.

let t: TestAgentService;
const claude = fakeRuntime();
const roles = (main: string) =>
  setSettings({
    agentService: {
      roleSelections: { main: { instanceId: main, model: "m" } },
    },
  });
beforeEach(() => {
  t = setup();
  t.agentService.runtimes = { claude: claude.runtime, pi: t.fake.runtime };
  claude.blocked = undefined;
  roles("pi");
  standUp(t.agentService, "main", "Test main brief.");
});
afterEach(() => setSettings({ agentService: null }));
afterAll(() => setSettings({ agentService: null }));

const agent = () =>
  agentInRole(t.agentService.db, "main") ?? { id: "", runtime: "" };
const moveOf = () => latestMoveOf(t.agentService.db, { agent: agent().id });

// Regression case setting-runtime-switches-standing: on 8 Dec 2026 a changed `roleRuntimes` left the running main
// session on its old runtime.
test("setting-runtime-switches-standing: first seen is only recorded; a change switches the standing agent once; his own switch away stays", async () => {
  await followRuntimeSettings(t.agentService);
  expect(moveOf()).toBeNull();

  roles("claude");
  await followRuntimeSettings(t.agentService);
  const m = moveOf();
  expect(m?.to_runtime).toBe("claude");
  expect(agentChangeOf(t.agentService.db, m?.ask ?? "")?.error).toBeNull();

  // Unchanged since: nothing more, whatever runtime the agent is on (his own switch away included).
  seeding(t.agentService.db).run(
    "update agent set runtime = 'pi' where id = ?",
    [agent().id]
  );
  await followRuntimeSettings(t.agentService);
  expect(moveOf()?.ask).toBe(m?.ask ?? "");
});

test("a blocked runtime refuses the switch once, never retried", async () => {
  await followRuntimeSettings(t.agentService);
  claude.blocked = "not signed in";
  roles("claude");
  await followRuntimeSettings(t.agentService);
  const m = moveOf();
  expect(agentChangeOf(t.agentService.db, m?.ask ?? "")?.error).toBeTruthy();
  await followRuntimeSettings(t.agentService);
  expect(moveOf()?.ask).toBe(m?.ask ?? "");
});
