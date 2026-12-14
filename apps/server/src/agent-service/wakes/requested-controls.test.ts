import { describe, expect, it, onTestFinished } from "bun:test";
import {
  agentChangeOf,
  openAssignments,
  openTurn,
  selectQueuedEvents,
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
import { LEDGER } from "../../memory/store/memory-paths";
import type { AgentChange } from "../../records/registered-agent";
import {
  setAssignmentWakeConditions,
  tellAssignment,
} from "../assignments/assignment-writes";
import {
  askAssignment,
  hasUnreadQuestion,
  readAssignmentQuestion,
} from "../main-session/main-questions";
import { readAssignmentOriginConversation } from "../main-session/main-session-handed-work";
import {
  readForwardedOwnerAsk,
  receiveSpokenAndForwardedOwnerAsks,
} from "../main-session/spoken-and-told-ask-intake";
import { openEntry } from "../main-session/thread-entries";
import { applyAgentChanges } from "../moves/agent-changes";
import { advanceReassignmentsAndRuntimeSwitches } from "../moves/agent-moves";
import {
  closeOpenAssignment,
  openAgentServiceStore,
  saveCursor,
  saveSpokenAndForwardedOwnerAsksCursor,
} from "../store/agent-service-writes";
import { stopAgent } from "../store/agent-session-writes";
import { holding, MATTER, move, STEP } from "../test-support/held-matter";
import {
  ANA,
  advance,
  ahead,
  finishAssignmentViaTool,
  flush,
  on,
  setup,
  toDo,
  withBook,
} from "../test-support/test-agent-service";
import { pollMessages, readPeopleOnce } from "./agent-service-polls";
import { pollHandBacks } from "./hand-back";
import { steerRunningTurns } from "./steer-running-turns";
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
const point = async (
  t: Fixture,
  agent: string,
  matter = MATTER.id,
  step = STEP
): Promise<void> => {
  advance(MIN);
  await change(t, {
    agent,
    action: "re_point",
    matter,
    steps: [step],
  });
};

const registeredAfterActivation = async (): Promise<{
  t: Fixture;
  agent: string;
}> => {
  const t = setup();
  enable();
  saveSpokenAndForwardedOwnerAsksCursor(t.agentService.db, {
    line:
      (
        await Bun.file(LEDGER)
          .text()
          .catch(() => "")
      ).split("\n").length - 1,
    waiting: [],
  });
  return { t, agent: await t.waiting() };
};

const watchOnSecondSubject = async (): Promise<{
  t: Fixture;
  agent: string;
}> => {
  const { t, agent } = await direct("re_point");
  const service = t.agentService;
  await restart(t);
  await finishTurn(t, agent);
  await point(t, agent, "matter_00000000a079", "obs_00000000a079");
  await restart(t);
  await setAssignmentWakeConditions(service, on(service, agent), {
    events: [{ ...ANA, standing: true }],
    reason: "reply on B",
    until: ahead(HOUR),
  });
  await t.end(agent);
  return { t, agent };
};

const finishAndPoll = async (t: Fixture, agent: string): Promise<void> => {
  await restart(t);
  await finishTurn(t, agent);
  t.write();
  await pollMessages(t.agentService, readPeopleOnce());
};

const handoff = (
  t: Fixture,
  agent: string,
  words: string
): { askId: string; entry: number } => {
  const service = t.agentService;
  const entry = openEntry(service.db, { words });
  const askId = tellAssignment(service, on(service, agent).id, words, {
    entry,
    ref: `handoff-${agent}-${entry}`,
  });
  return { askId, entry };
};

const switched = async (
  isQueued: boolean
): Promise<{
  fresh: ReturnType<typeof handoff>;
  old: ReturnType<typeof handoff>;
  packet: string | undefined;
  s: ReturnType<typeof on>;
  service: Fixture["agentService"];
}> => {
  const { t, agent } = await registeredAfterActivation();
  const old = handoff(t, agent, "first job");
  if (isQueued) {
    await receiveSpokenAndForwardedOwnerAsks(t.agentService);
  }
  await point(t, agent);
  const fresh = handoff(t, agent, "new job");
  await receiveSpokenAndForwardedOwnerAsks(t.agentService);
  await restart(t);
  return {
    service: t.agentService,
    s: on(t.agentService, agent),
    old,
    fresh,
    packet: t.fake.said[1]?.message,
  };
};

const questionId = (id: string | undefined): string => {
  if (id === undefined) {
    throw new Error("test question was refused");
  }
  return id;
};

const enableTestRuntime = (t: Fixture): void => {
  t.agentService.runtimes.claude = t.fake.runtime;
  setSettings({
    agentService: { ...readSettings().agentService, defaultRuntime: "claude" },
  });
};

const displaced = async (): Promise<{
  t: Fixture;
  askId: string;
  receiver: ReturnType<typeof on>;
}> => {
  const { t, agent } = await registeredAfterActivation();
  const { askId } = handoff(t, agent, "first job");
  const service = t.agentService;
  enableTestRuntime(t);
  closeOpenAssignment(service.db, on(service, agent).id, { outcome: "done" });
  await receiveSpokenAndForwardedOwnerAsks(service);
  const receiver = openAssignments(service.db).find((s) =>
    selectQueuedEvents(service.db, s.id).some((e) => e.eventId === askId)
  );
  if (!receiver) {
    throw new Error("no displaced handoff");
  }
  return { t, askId, receiver };
};

describe("requested-work-restart displaced words", () => {
  it("checks the receiving assignment again after displaced work changes subject", async () => {
    const { t, askId, receiver } = await displaced();
    const service = t.agentService;
    expect(readForwardedOwnerAsk(service, receiver, askId).words).toBe(
      "first job"
    );
    await point(t, receiver.agent_id);
    expect(on(service, receiver.agent_id).matter_id).toBe(MATTER.id);
    expect(() => readForwardedOwnerAsk(service, receiver, askId)).toThrow(
      "no told ask"
    );
  });
});

describe("requested-work-restart handed words", () => {
  it.each([true, false])(
    "isolates handoffs across re-point (already queued = %s)",
    async (queued) => {
      const { service, s, old, fresh, packet } = await switched(queued);
      expect(packet).toContain(fresh.askId);
      expect(packet).not.toContain(old.askId);
      expect(() => readForwardedOwnerAsk(service, s, old.askId)).toThrow(
        "no told ask"
      );
      expect(readForwardedOwnerAsk(service, s, fresh.askId).words).toBe(
        "new job"
      );
      expect(
        readAssignmentOriginConversation(service, s, old.entry)
      ).toHaveProperty("error");
      const origin = readAssignmentOriginConversation(service, s, fresh.entry);
      expect(origin.entries?.map((e) => e.words)).toStrictEqual(["new job"]);
    }
  );

  it("a question on the new subject needs a read before the worker can finish", async () => {
    const { t, agent } = await direct("re_point");
    const service = t.agentService;
    const s = on(service, agent);
    const fresh = askAssignment(service, s.id, "new question");
    await restart(t);
    expect(hasUnreadQuestion(service.db, s)).toBe(true);
    expect(readAssignmentQuestion(service, s, questionId(fresh.id)).words).toBe(
      "new question"
    );
    await finishAssignmentViaTool(service, agent);
  });
  it("only a question for the new subject can hold the new turn open", async () => {
    const { t, agent } = await registeredAfterActivation();
    const service = t.agentService;
    const s = on(service, agent);
    advance(MIN);
    const old = askAssignment(service, s.id, "old question");
    await point(t, agent);
    await restart(t);
    expect(hasUnreadQuestion(service.db, s)).toBe(false);
    expect(() =>
      readAssignmentQuestion(service, s, questionId(old.id))
    ).toThrow("no question");
    await finishAssignmentViaTool(service, agent);
  });
});

describe("requested-work-restart re-point", () => {
  it("re-point ends the registration brief on the same assignment", async () => {
    const { t, agent } = await registeredAfterActivation();
    const original = on(t.agentService, agent);
    expect(t.fake.said[0]?.rules).toContain("Test brief");
    await point(t, agent);
    await restart(t);
    expect(on(t.agentService, agent).id).toBe(original.id);
    expect(t.fake.said[1]?.rules).not.toContain("Test brief");
    expect(t.fake.said[1]?.message).toContain("re_point");
    expect(on(t.agentService, agent).notes_path).not.toBe(original.notes_path);
  });

  it("a turn still running on A cannot take a steer or finish after a round trip", async () => {
    const { t, agent } = await direct("re_point");
    await restart(t);
    await point(t, agent, "matter_00000000a079", "obs_00000000a079");
    await point(t, agent);
    await steerRunningTurns(t.agentService);
    expect(t.fake.steered).toHaveLength(0);
    await expect(
      finishAssignmentViaTool(t.agentService, agent)
    ).rejects.toThrow("subject changed");
  });

  it("returning to A cannot authorize B’s standing watch with A’s earlier wait", async () => {
    const { t, agent } = await watchOnSecondSubject();
    const service = t.agentService;
    expect(on(service, agent).wait_events).toContain("standing");
    await point(t, agent);
    expect(listeningAssignments(service.db)).toHaveLength(0);
    await finishAndPoll(t, agent);
    expect(on(service, agent).wait_events).toBe("[]");
    expect(selectQueuedEvents(service.db, on(service, agent).id)).toHaveLength(
      0
    );
  });
});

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
