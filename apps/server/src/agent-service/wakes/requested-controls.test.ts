import { describe, expect, it, onTestFinished } from "bun:test";
import {
  agentChangeOf,
  openTurn,
} from "../../agent-service-reads/agent-service-read";
import { listeningAssignments } from "../../agent-service-reads/requested-work";
import { HOUR, MIN } from "../../core/clock";
import { AGENT_SERVICE_ID } from "../../core/life-names";
import {
  readSettings,
  SETTINGS,
  setSettings,
  writeSettings,
} from "../../core/settings";
import { requested } from "../../host/acts/change-todo-item";
import { ask, asksFor } from "../../host/owner-requests/asks";
import { recordMatterControl } from "../../memory/matters/matter-controls";
import type { AgentChange } from "../../records/registered-agent";
import { setAssignmentWakeConditions } from "../assignments/assignment-writes";
import { applyAgentChanges } from "../moves/agent-changes";
import { advanceReassignmentsAndRuntimeSwitches } from "../moves/agent-moves";
import {
  openAgentServiceStore,
  saveCursor,
} from "../store/agent-service-writes";
import { stopAgent } from "../store/agent-session-writes";
import { holding, MATTER, move, STEP } from "../test-support/held-matter";
import {
  advance,
  ahead,
  flush,
  on,
  setup,
  toDo,
  withBook,
} from "../test-support/test-agent-service";
import { pollHandBacks } from "./hand-back";
import { wakeDue } from "./wake-due";

type Fixture = ReturnType<typeof setup>;
const enable = (): void => {
  const before = readSettings();
  onTestFinished(() => writeSettings(SETTINGS, before));
  advance(MIN);
  setSettings({
    agentService: { ...before.agentService, requestedWorkSince: ahead(0) },
  });
  advance(MIN);
};

const restart = async (t: Fixture): Promise<void> => {
  const service = t.agentService;
  service.db.close();
  service.db = openAgentServiceStore(t.path);
  await applyAgentChanges(service);
  await wakeDue(service);
  await flush();
};

const change = async (
  t: Fixture,
  agentChange: AgentChange,
  at = ahead(0)
): Promise<string> => {
  const { db } = t.agentService;
  let page = asksFor(AGENT_SERVICE_ID);
  while (page.asks.length > 0) {
    page = asksFor(AGENT_SERVICE_ID, page.cursor);
  }
  saveCursor(db, "asks", page.cursor);
  const line = ask(
    requested(`control-test-${agentChange.agent}`, "Take this up", at),
    { agent: AGENT_SERVICE_ID, agentChange, confidence: "high" },
    "connector",
    "asked in a chat"
  );
  await applyAgentChanges(t.agentService);
  return line.id;
};

const direct = async (
  action: "resume" | "re_point"
): Promise<{ t: Fixture; agent: string; id: string }> => {
  const t = setup();
  const agent = await t.waiting();
  if (action === "resume") {
    stopAgent(t.agentService.db, agent, ahead(0));
  }
  enable();
  const id = await change(
    t,
    action === "resume"
      ? { agent, action }
      : { agent, action, matter: MATTER.id, steps: [STEP] }
  );
  return { t, agent, id };
};

const finishTurn = async (t: Fixture, agent: string): Promise<void> => {
  await setAssignmentWakeConditions(t.agentService, on(t.agentService, agent), {
    events: [],
    until: ahead(HOUR),
    reason: "next check",
  });
  await t.end(agent);
};

const handBack = (t: Fixture, when: string): void => {
  recordMatterControl(MATTER.id, { kind: "take" });
  pollHandBacks(t.agentService);
  if (when === "after") {
    enable();
  }
  recordMatterControl(MATTER.id, { kind: "hand_back" });
  if (when === "before") {
    enable();
  }
};
describe("requested-work-restart", () => {
  it.each(["resume", "re_point"] as const)(
    "%s starts one turn after restart",
    async (action) => {
      const { t, agent, id } = await direct(action);
      expect(agentChangeOf(t.agentService.db, id)?.error).toBeNull();
      await restart(t);
      expect(t.fake.said).toHaveLength(2);
      expect(t.fake.said[1]?.message).toContain(action);
      expect(listeningAssignments(t.agentService.db)).toHaveLength(0);
      await finishTurn(t, agent);
      await restart(t);
      expect(t.fake.said).toHaveLength(2);
    }
  );

  it("an older resume recorded late remains suspended", async () => {
    const t = setup();
    const agent = await t.waiting();
    const at = ahead(0);
    stopAgent(t.agentService.db, agent, at);
    enable();
    const id = await change(t, { agent, action: "resume" }, at);
    expect(agentChangeOf(t.agentService.db, id)?.error).toContain(
      "before requests-only"
    );
    await restart(t);
    expect(t.fake.said).toHaveLength(1);
  });

  it.each(["before", "after"])(
    "hand-back %s activation, polled late",
    async (when) => {
      await withBook([toDo(STEP, "Fix the boiler")], MATTER, async () => {
        const t = await holding();
        handBack(t, when);
        recordMatterControl(MATTER.id, { kind: "defer" });
        pollHandBacks(t.agentService);
        await wakeDue(t.agentService);
        expect(t.fake.said).toHaveLength(when === "after" ? 2 : 1);
        expect(listeningAssignments(t.agentService.db)).toHaveLength(0);
      });
    }
  );

  it("switching only the runtime never starts a turn", async () => {
    const t = await holding();
    enable();
    move(t.agentService, { agent: t.old, runtime: "other" });
    await advanceReassignmentsAndRuntimeSwitches(t.agentService);
    await restart(t);
    advance(HOUR);
    await advanceReassignmentsAndRuntimeSwitches(t.agentService);
    expect(openTurn(t.agentService.db, t.old)).toBeNull();
    expect(t.other.said).toHaveLength(0);
  });
});
