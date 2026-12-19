import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { dirname } from "node:path";
import {
  agentInRole,
  agentOf,
  runtimeOf,
} from "../../agent-service-reads/agent-service-read";
import { clock } from "../../core/clock";
import { AGENT_SERVICE_STORE } from "../../core/paths";
import { setSettings } from "../../core/settings";
import { appendOwnerInstruction } from "../../memory/ledger/apply-instruction";
import { INSTRUCTIONS } from "../../memory/ledger/instructions";
import { AgentChange } from "../../records/registered-agent";
import { movedLinesOf } from "../moves/moved-lines";
import { runtimeFor, startBlockOf } from "../runtimes/runtime-for";
import type { AgentService } from "../store/agent-service-writes";
import { openAgentServiceStore } from "../store/agent-service-writes";
import { fakeRuntime } from "../test-support/fake-runtime";
import { seeding } from "../test-support/test-agent-service";
import { wakeDue } from "../wakes/wake-due";
import { readMainBrief } from "./agent-packet";
import { insertAgent, openAssignment } from "./assignment-writes";
import {
  readWorkerBrief,
  roleAssignmentOf,
  roleStartBlockOf,
  standUp,
} from "./role-agents";
import { sessionAgentFor } from "./session-agent";

// A runtime per role (`agentService.roleRuntimes`): a standing role's agent starts on its role's runtime; a role left out takes
// the agent service's default. Made-up briefs.

let agentService: AgentService;

beforeAll(() => {
  rmSync(dirname(AGENT_SERVICE_STORE), { force: true, recursive: true });
  setSettings({
    agentService: {
      defaultSelection: { instanceId: "pi", model: "default" },
      roleSelections: { main: { instanceId: "claude", model: "default" } },
    },
  });
  agentService = {
    db: openAgentServiceStore(),
    runtimes: { pi: fakeRuntime().runtime },
  };
});

afterAll(() => {
  rmSync(dirname(AGENT_SERVICE_STORE), { force: true, recursive: true });
  setSettings({ agentService: null });
});

test("a role takes its own selection from the settings, and workers take the agent service's default", async () => {
  // Claude not driven: main refuses visibly, never another runtime in its place.
  expect(await roleStartBlockOf(agentService, "main", () => "")).toBe(
    "claude is not an instance the agent service runs: pick another in Settings › Agents"
  );
  agentService.runtimes.claude = fakeRuntime().runtime;
  roleAssignmentOf(agentService, "main", "answer his words", undefined);
  expect(agentInRole(agentService.db, "main")?.runtime).toBe("claude");
  expect(runtimeOf({})).toBe("pi");
});

// #2443: no Personal role and no project subject; an old change naming either is refused whole.
test("a change naming a role or a project is refused by its schema", () => {
  for (const extra of [{ role: "personal" }, { project: "test-shop" }]) {
    expect(AgentChange.safeParse({ action: "start", ...extra }).success).toBe(
      false
    );
  }
  expect(AgentChange.safeParse({ action: "start" }).success).toBe(true);
});

test("the main session stands from the agent service's start: an agent row with no assignment, so no turn; once; none after one never began; a finished one stands again", () => {
  const { db } = agentService;
  seeding(db).run("delete from assignment");
  seeding(db).run("delete from agent");
  const stand = () => {
    standUp(agentService, "main", "answer his words");
  };
  stand();
  stand();
  const rows = () =>
    db
      .query<{ id: string; role: string; status: string }, []>(
        "select id, role, status from agent order by created_at"
      )
      .all();
  expect(rows().map((r) => [r.role, r.status])).toEqual([["main", "active"]]);
  expect(db.query("select count(*) as n from assignment").get()).toMatchObject({
    n: 0,
  });
  // A main session whose first turn never began: none again until a new ask (`roleStartBlockOf`); one that finished: again.
  const mainId = agentInRole(db, "main")?.id ?? "";
  seeding(db).run(
    "insert into assignment (id, agent_id, opened_at, opened_by, why_not_started, closed_at) values ('asg_t', ?, ?, 'owner', 'never began', ?)",
    [mainId, clock().toISOString(), clock().toISOString()]
  );
  seeding(db).run(
    "update agent set status = 'ended', ended_at = ? where id = ?",
    [clock().toISOString(), mainId]
  );
  stand();
  expect(agentInRole(db, "main")?.id).toBe(mainId);
  seeding(db).run(
    "update assignment set why_not_started = null where id = 'asg_t'"
  );
  stand();
  expect(agentInRole(db, "main")).toMatchObject({ status: "active" });
  expect(agentInRole(db, "main")?.id).not.toBe(mainId);
});

test("a standing role's session is titled by its role until he names it; a nameless worker is titled Worker, never its brief", () => {
  const a = agentInRole(agentService.db, "main");
  expect(a && sessionAgentFor(agentService.db, a).title).toBe("Ask Life");
  expect(
    a && sessionAgentFor(agentService.db, { ...a, name: "Mine" }).title
  ).toBe("Mine");
  const { id: workerId } = insertAgent(agentService.db, {
    brief: "You are one of the owner's agents: secret worker brief",
    runtime: "pi",
  });
  const w = agentOf(agentService.db, workerId);
  const workerTitle = w && sessionAgentFor(agentService.db, w).title;
  expect(workerTitle).toBe("Worker");
  expect(workerTitle).not.toContain("secret worker brief");
});

test("case agent-service-runtime-selector-isolation: the main session uses readMainBrief and the effort of its options; runtimeFor looks up registered runtimes only", () => {
  const a = agentInRole(agentService.db, "main");
  const { id: workerId } = insertAgent(agentService.db, {
    brief: "worker brief",
    runtime: "pi",
  });
  const w = agentOf(agentService.db, workerId);
  if (!(a && w)) {
    throw new Error("no agents");
  }
  expect(sessionAgentFor(agentService.db, a)).toMatchObject({
    isMainSession: true,
    rules: readMainBrief(),
  });
  const high = sessionAgentFor(agentService.db, {
    ...a,
    options: JSON.stringify([{ id: "effort", value: "high" }]),
  });
  expect(high.effort).toBe("high");
  expect(high.selection.options).toEqual([{ id: "effort", value: "high" }]);
  expect(sessionAgentFor(agentService.db, w).isMainSession).toBeUndefined();
  expect(runtimeFor(agentService, a.runtime)).toBe(
    agentService.runtimes[a.runtime]
  );
  expect(runtimeFor(agentService, "missing-runtime")).toBeUndefined();
});

test("a fresh install with no agent choice: no main session stands and a start is refused visibly; an unknown instance refuses too", async () => {
  setSettings({ agentService: {} });
  const { db } = agentService;
  seeding(db).run("delete from assignment");
  seeding(db).run("delete from agent");
  standUp(agentService, "main", "answer his words");
  expect(agentInRole(db, "main")).toBeNull();
  expect(runtimeOf({})).toBeUndefined();
  expect(roleAssignmentOf(agentService, "main", "answer his words", undefined)).toMatchObject({
    why: expect.stringContaining("no agent choice is set"),
  });
  expect(await startBlockOf(agentService, {})).toContain("no agent choice is set");
  expect(await startBlockOf(agentService, { runtime: "unknownInstance" })).toBe(
    "unknownInstance is not an instance the agent service runs: pick another in Settings › Agents"
  );
  setSettings({
    agentService: {
      defaultSelection: { instanceId: "pi", model: "default" },
      roleSelections: { main: { instanceId: "claude", model: "default" } },
    },
  });
});

// Cases fallback-keeps-model and old-move-not-fallback, under the owner's 19 Dec 2026 ruling (no fallback): his chosen
// model and options are never lost to a blocked instance, and no turn is ever told it came back from a fallback.
test("fallback-keeps-model: a blocked instance stays blocked, never another in its place, his model and options kept", async () => {
  const codex = fakeRuntime();
  codex.blocked = "codex is signed out";
  const pi = fakeRuntime();
  const d: AgentService = {
    db: agentService.db,
    runtimes: { codex: codex.runtime, pi: pi.runtime },
  };
  expect(await startBlockOf(d, { runtime: "codex" })).toBe(codex.blocked);
  const options = [{ id: "reasoningEffort", value: "high" }];
  const { id } = insertAgent(d.db, {
    brief: "a task",
    model: "made-up-model",
    options,
    runtime: "codex",
  });
  openAssignment(d, id, { openedBy: "owner", said: "Test: do it" });
  await wakeDue(d);
  expect(agentOf(d.db, id)).toMatchObject({
    model: "made-up-model",
    options: JSON.stringify(options),
    runtime: "codex",
  });
  expect(pi.said).toEqual([]);
  expect(codex.said).toEqual([]);
});

test("old-move-not-fallback: a turn is told only of a move at his word, never of a trip home", () => {
  expect(movedLinesOf(agentService, null)).toEqual([]);
  expect(movedLinesOf(agentService, "ask_unknown")).toEqual([]);
});

// The loop guard (`roleStartBlockOf` for `"worker"`): a worker whose first turn never began is not registered again until a newer
// orphan ask comes.
test("an ended worker that never began blocks a new one until an ask newer than its end", async () => {
  const { db } = agentService;
  seeding(db).run("update agent set status = 'ended' where status <> 'ended'");
  const { id } = insertAgent(db, {
    brief: readWorkerBrief(),
    runtime: "pi",
  });
  const endedAt = "2026-12-06T10:00:00.000Z";
  seeding(db).run(
    "insert into assignment (id, agent_id, opened_at, opened_by, why_not_started, closed_at) values ('asg_loop', ?, ?, 'owner', 'never began', ?)",
    [id, endedAt, endedAt]
  );
  seeding(db).run(
    "update agent set status = 'ended', ended_at = ? where id = ?",
    [endedAt, id]
  );
  expect(await roleStartBlockOf(agentService, "worker", () => endedAt)).toBe(
    "the worker did not start (never began); what comes next tries again"
  );
  expect(
    await roleStartBlockOf(
      agentService,
      "worker",
      () => "2026-12-06T09:00:00.000Z"
    )
  ).toContain("did not start");
  expect(
    await roleStartBlockOf(
      agentService,
      "worker",
      () => "2026-12-06T10:00:01.000Z"
    )
  ).toBeUndefined();
});

test("effectless standing owner instructions reach both main-session and matter worker sessions via inForce", () => {
  rmSync(INSTRUCTIONS, { force: true });
  try {
    appendOwnerInstruction({
      said: "Whenever I ask for code changes, follow my coding workflow",
      scope: "all",
      text: "Whenever Test asks for code changes, follow Test's coding workflow",
    });
    standUp(agentService, "main", "answer his words");
    const main = agentInRole(agentService.db, "main");
    const { id: workerId } = insertAgent(agentService.db, {
      brief: "Handle matter work",
      runtime: "pi",
    });
    const worker = agentOf(agentService.db, workerId);
    if (!(main && worker)) {
      throw new Error("missing agents");
    }
    const mainSession = sessionAgentFor(agentService.db, main);
    const workerSession = sessionAgentFor(agentService.db, worker);
    expect(mainSession.inForce).toContain(
      "Whenever Test asks for code changes, follow Test's coding workflow"
    );
    expect(workerSession.inForce).toContain(
      "Whenever Test asks for code changes, follow Test's coding workflow"
    );
  } finally {
    rmSync(INSTRUCTIONS, { force: true });
  }
});
