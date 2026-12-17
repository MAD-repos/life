import { describe, expect, test as it } from "bun:test";
import {
  agentOf,
  currentAssignmentOf,
} from "../../agent-service-reads/agent-service-read";
import { clock } from "../../core/clock";
import { logEvents, logFileOf } from "../../core/log";
import { MAIN_QUESTION } from "../../events/events";
import { TICK_PHASES } from "../agent-service-cycle";
import { openAssignment, register } from "../assignments/assignment-writes";
import { sessionAgentFor, sessionSpeedOf } from "../assignments/session-agent";
import { PrePromptCancelled } from "../runtimes/contract";
import {
  issueTurnCredential,
  revokeTurnCredential,
  verifyTurnCredential,
} from "../runtimes/session-tool-credentials";
import { recordHandedWork } from "../store/agent-service-writes";
import { setup } from "../test-support/test-agent-service";

it("sessionSpeedOf picks fast for interactive starts, cheap for background starts, and stays sticky across a session's lifetime", () => {
  const { agentService, seed } = setup();
  const main = register(agentService, {
    brief: "Main",
    role: "main",
    runtime: "fake",
  });
  const mainRow = agentOf(agentService.db, main);
  if (!mainRow) {
    throw new Error("Test: no main agent");
  }
  expect(sessionAgentFor(agentService.db, mainRow).routeSpeed).toBe("fast");
  expect(sessionSpeedOf(agentService.db, mainRow, { session: null })).toBe(
    "fast"
  );

  const ownerAgent = register(agentService, {
    brief: "User task",
    runtime: "fake",
  });
  const ownerRow = agentOf(agentService.db, ownerAgent);
  const ownerAsg = currentAssignmentOf(agentService.db, ownerAgent)?.id ?? "";
  if (!ownerRow) {
    throw new Error("Test: no owner agent");
  }
  expect(
    sessionSpeedOf(agentService.db, ownerRow, {
      assignmentId: ownerAsg,
      cause: "deadline",
      session: null,
    })
  ).toBe("fast");
  seed.run(
    "insert into turn (agent_id, assignment_id, session, cause, started_at) values (?, ?, 'ses_fast', 'deadline', '2026-12-01T10:00:00Z')",
    [ownerAgent, ownerAsg]
  );
  const agentServiceAsg = openAssignment(agentService, ownerAgent, {
    matter: "obs_bg",
    openedBy: "agent_service",
  });
  expect(
    sessionSpeedOf(agentService.db, ownerRow, {
      assignmentId: agentServiceAsg,
      cause: "event",
      session: "ses_fast",
    })
  ).toBe("fast");

  const worker = register(agentService, { brief: "Worker", runtime: "fake" });
  const workerRow = agentOf(agentService.db, worker);
  const workerAsg = openAssignment(agentService, worker, {
    matter: "obs_bg_worker",
    openedBy: "agent_service",
  });
  if (!workerRow) {
    throw new Error("Test: no worker");
  }
  expect(
    sessionSpeedOf(agentService.db, workerRow, {
      assignmentId: workerAsg,
      at: "2026-12-01T10:00:00Z",
      cause: "event",
      session: null,
    })
  ).toBe("cheap");
  seed.run(
    "insert into turn (agent_id, assignment_id, session, cause, started_at) values (?, ?, 'ses_bg', 'event', '2026-12-01T10:00:00Z')",
    [worker, workerAsg]
  );
  recordHandedWork(
    agentService.db,
    1,
    workerAsg,
    "other",
    "2026-12-01T10:05:00Z"
  );
  expect(
    sessionSpeedOf(agentService.db, workerRow, {
      assignmentId: workerAsg,
      at: "2026-12-01T10:06:00Z",
      cause: "answer",
      session: "ses_bg",
    })
  ).toBe("cheap");
  expect(
    sessionSpeedOf(agentService.db, workerRow, {
      assignmentId: workerAsg,
      at: "2026-12-01T10:06:00Z",
      cause: "deadline",
      session: null,
    })
  ).toBe("fast");
  expect(
    sessionSpeedOf(agentService.db, workerRow, {
      assignmentId: agentServiceAsg,
      cause: MAIN_QUESTION,
      session: null,
    })
  ).toBe("fast");
});

describe("managed turn ownership", () => {
  it("equal turn numbers in two services never share grants or fall back to a manual key", () => {
    const { agentService } = setup();
    const { db } = agentService;
    const other = setup().agentService.db;
    const id = register(agentService, {
      brief: "Main",
      role: "main",
      runtime: "fake",
    });
    const a = agentOf(db, id);
    if (!a) {
      throw new Error("Missing agent");
    }
    const claim = {
      agentId: id,
      assignmentId: "assignment",
      power: "full" as const,
      turnId: 1,
    };
    const start = { ...claim, session: a.session };
    const first = issueTurnCredential(db, claim);
    const second = issueTurnCredential(other, claim);
    const managed = sessionAgentFor(db, a, start);
    expect(managed.hasTurnGrant?.()).toBe(true);
    expect(sessionAgentFor(db, a, start).agentToolConnection.key).toBe(
      first.key
    );
    expect(verifyTurnCredential(other, id, first.key)).toBeUndefined();
    expect(() =>
      sessionAgentFor(db, a, { ...start, assignmentId: "different" })
    ).toThrow(PrePromptCancelled);
    revokeTurnCredential(db, claim.turnId);
    expect(managed.hasTurnGrant?.()).toBe(false);
    expect(() => sessionAgentFor(db, a, start)).toThrow(PrePromptCancelled);
    expect(verifyTurnCredential(other, id, second.key)).toStrictEqual(second);
  });
});

describe("runtime readiness", () => {
  it("warms the selected main runtime on startup and polls before any ask, without starting a turn", async () => {
    const { agentService } = setup();
    const id = register(agentService, {
      brief: "Main",
      role: "main",
      runtime: "fake",
    });
    const calls: (string | undefined)[] = [];
    const runtime = agentService.runtimes.fake;
    if (!runtime) {
      throw new Error("Missing fake runtime");
    }
    runtime.warmMain = (ref?: string): Promise<void> => {
      calls.push(ref);
      return Promise.resolve();
    };
    const phase = TICK_PHASES.find((item) => item.name === "stand_up");
    if (!phase) {
      throw new Error("Missing startup phase");
    }
    const people = (): Promise<never> =>
      Promise.reject(new Error("unexpected poll"));
    await phase.run(agentService, { isPollDue: true, people });
    await phase.run(agentService, { isPollDue: false, people });
    await phase.run(agentService, { isPollDue: true, people });
    expect(calls).toStrictEqual([undefined, undefined]);
    expect(agentOf(agentService.db, id)?.session).toBeNull();

    const fail = (): Promise<void> =>
      Promise.reject(new Error("warm fixture offline"));
    runtime.warmMain = fail;
    const poll = async (): Promise<void> => {
      await phase.run(agentService, { isPollDue: true, people });
      await Promise.resolve();
    };
    await poll();
    await poll();
    runtime.warmMain = () => Promise.resolve();
    await poll();
    runtime.warmMain = fail;
    await poll();
    const errors = logEvents<{ error?: string; agent?: string }>(
      logFileOf(clock().toISOString()),
      "agent-service.runtime"
    ).filter(
      (event) => event.agent === id && event.error === "warm fixture offline"
    );
    expect(errors).toHaveLength(2);
  });
});
