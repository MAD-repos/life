import {
  afterEach,
  expect,
  onTestFinished,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentRow } from "../../agent-service-reads/agent-service-read";
import {
  agentChangeOf,
  agentInRole,
  agentOf,
} from "../../agent-service-reads/agent-service-read";
import { clock, HOUR, MIN } from "../../core/clock";
import { AGENT_SERVICE_ID } from "../../core/life-names";
import { logEvents, logFileOf } from "../../core/log";
import { CLAUDE_HOME } from "../../core/platform";
import { requested } from "../../host/acts/change-todo-item";
import { agentsNow } from "../../host/agents/agents-now";
import {
  TERMINAL_ENTRYPOINT,
  TERMINAL_SESSIONS,
} from "../../host/agents/open-session-records";
import { ask } from "../../host/owner-requests/asks";
import { tick } from "../agent-service-cycle";
import { register } from "../assignments/assignment-writes";
import { advance, seeding, setup } from "../test-support/test-agent-service";
import { wakeDue } from "../wakes/wake-due";
import { applyAgentChanges } from "./agent-changes";
import { BUSY, takeBackIfLeft } from "./continue-on-mac";

// His tap "Continue on your Mac" (22 Nov 2026): refused while a turn runs; while open there the agent service holds its wakes;
// once he closes it, they resume on their own. Made-up agents, sessions and Terminal record (this test's own).

const RECORD = join(TERMINAL_SESSIONS, `${process.pid}.json`);

afterEach(() => {
  setSystemTime();
  rmSync(RECORD, { force: true });
});

let n = 0;
/** His tap, as his app's `change_registered_agent` records it; the agent service applies it; what it did. */
async function tapped(
  agentService: ReturnType<typeof setup>["agentService"],
  agent: string,
  action: "continue_on_mac" | "stop" | "resume" = "continue_on_mac",
  ago = 0
) {
  n += 1;
  const line = ask(
    requested(
      `continue-test-${n}`,
      "Continue on your Mac",
      new Date(clock().getTime() - ago).toISOString()
    ),
    {
      agent: AGENT_SERVICE_ID,
      agentChange: { action, agent },
      confidence: "high",
    },
    "connector",
    "asked in a chat",
    clock().getTime() - ago
  );
  await applyAgentChanges(agentService);
  return agentChangeOf(agentService.db, line.id);
}

test("a stop asked 30 minutes before the agent service read it still applies; another ask that old is refused", async () => {
  const { agentService } = setup();
  const id = register(agentService, {
    brief: "Test brief: follow up with Ana",
    folder: "/tmp",
    runtime: "fake",
  });
  expect(
    (await tapped(agentService, id, "resume", 30 * MIN))?.error
  ).toStartWith("asked over 10 minutes");
  expect((await tapped(agentService, id, "stop", 30 * MIN))?.error).toBeNull();
  expect(agentOf(agentService.db, id)?.status).toBe("stopped");
});

test("refused while its turn runs: nothing opens", async () => {
  const { agentService, fake } = setup();
  const id = register(agentService, {
    brief: "Test brief: follow up with Ana",
    folder: "/tmp",
    runtime: "fake",
  });
  await wakeDue(agentService);
  expect((await tapped(agentService, id))?.error).toBe(BUSY);
  expect(fake.continued).toEqual([]);
});

test("open on his Mac, its wakes wait; closed there, they resume with what came in", async () => {
  const { agentService, fake, queue, turns, waiting } = setup();
  const id = await waiting(HOUR);
  const session = agentOf(agentService.db, id)?.session ?? "";
  expect((await tapped(agentService, id))?.error).toBeNull();
  expect(fake.continued).toEqual([session]);
  // Asked once: the agent service reading his asks again opens nothing more.
  await applyAgentChanges(agentService);
  expect(fake.continued).toHaveLength(1);

  // A second tap while it is open there is refused.
  expect((await tapped(agentService, id))?.error).toBe(
    "its session is already open on your Mac"
  );

  // The launcher's record: the agent reads as open in Terminal.
  mkdirSync(TERMINAL_SESSIONS, { recursive: true });
  writeFileSync(
    RECORD,
    JSON.stringify({
      entrypoint: TERMINAL_ENTRYPOINT,
      pid: process.pid,
      sessionId: session,
      startedAt: clock().getTime(),
    })
  );
  const read = () =>
    agentsNow(agentService.db, clock().getTime()).find((a) => a.id === id);
  expect(read()?.sessionOpenIn).toBe("terminal");

  const before = turns(id).length;
  queue(id, "whatsapp:m1");
  advance(10 * MIN);
  await wakeDue(agentService);
  expect(turns(id)).toHaveLength(before);

  // He closes it: pi and its record are gone, and the next tick wakes it on its own.
  const s = fake.sessions.get(session);
  if (s) {
    s.running = false;
  }
  rmSync(RECORD);
  await wakeDue(agentService);
  expect(turns(id).length).toBeGreaterThan(before);
  expect(read()?.sessionOpenIn).toBeNull();
});

test("a runtime that can't open on his Mac is refused by name", async () => {
  const { agentService, fake, waiting } = setup();
  const id = await waiting(HOUR);
  const { continueOnMac: _, ...rest } = fake.runtime;
  agentService.runtimes.fake = rest;
  expect((await tapped(agentService, id))?.error).toBe("not for fake yet");
});

// Session records and holder matching are real. Fake only ps and signals, with distinct
// command and executable names so a reused pid cannot pass by matching argv alone.
let nextPid = 900_000;
async function sessionProcesses() {
  const proc = await import("../../core/proc");
  const entries = new Map<
    number,
    { command: string; executable: string; path: string }
  >();
  const signals: number[] = [];
  const realExec = proc.exec;
  const ps = spyOn(proc, "exec").mockImplementation((args, opts) => {
    const entry = entries.get(Number(args.at(-1)));
    if (args[0] !== "ps" || entry === undefined) {
      return realExec(args, opts);
    }
    const stdout = args[2] === "comm=" ? entry.executable : entry.command;
    return Promise.resolve({
      code: 0,
      killed: null,
      stderr: "",
      stdout,
      timedOut: false,
    });
  });
  const kill = spyOn(process, "kill").mockImplementation((pid, signal) => {
    if (!entries.has(pid)) {
      throw new Error("Unknown test process");
    }
    if (signal === "SIGTERM") {
      signals.push(pid);
    }
    return true;
  });
  onTestFinished(() => {
    kill.mockRestore();
    ps.mockRestore();
    for (const { path } of entries.values()) {
      rmSync(path, { force: true });
    }
  });
  const holder = (
    sessionId: string,
    quietFor: number,
    options: { command?: string; executable?: string } = {}
  ) => {
    const { command = "/made/up/pi-terminal.ts", executable } = options;
    const row = recordSession(
      sessionId,
      quietFor,
      executable === undefined ? TERMINAL_ENTRYPOINT : "claude-desktop"
    );
    entries.set(row.pid, {
      command,
      executable: executable ?? "/bin/sleep",
      path: row.path,
    });
    return row;
  };
  return { holder, signals };
}

const recordSession = (
  sessionId: string,
  quietFor: number,
  entrypoint: string
): { path: string; pid: number } => {
  nextPid += 1;
  const pid = nextPid;
  const dir =
    entrypoint === TERMINAL_ENTRYPOINT
      ? TERMINAL_SESSIONS
      : join(CLAUDE_HOME, "sessions");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${pid}.json`);

  const startedAt = clock().getTime() - quietFor;
  writeFileSync(
    path,
    JSON.stringify({
      entrypoint,
      pid,
      sessionId,
      startedAt,
      status: "idle",
      statusUpdatedAt: startedAt,
    })
  );
  return { path, pid };
};

test("he left it on his Mac: quiet 10 minutes, Life takes it back for a due wake, once; quieter than that, it stays his", async () => {
  const { agentService, fake, queue, waiting } = setup();
  const id = await waiting(HOUR);
  const session = agentOf(agentService.db, id)?.session ?? "";
  await tapped(agentService, id);
  queue(id, "whatsapp:m1");
  advance(10 * MIN);
  const taken = () =>
    logEvents(
      logFileOf(clock().toISOString()),
      "agent-service.session_taken_back"
    ).length;
  const before = taken();

  const { holder, signals } = await sessionProcesses();
  const busy = holder(session, 9 * MIN);
  await wakeDue(agentService);
  expect(signals).toHaveLength(0);
  rmSync(busy.path);

  const other = holder(session, 11 * MIN, { command: "sleep pi-terminal" });
  await wakeDue(agentService);
  expect(signals).toHaveLength(0);
  expect(existsSync(other.path)).toBe(false);

  const left = holder(session, 11 * MIN);
  await wakeDue(agentService);
  await wakeDue(agentService);
  expect(signals).toStrictEqual([left.pid]);
  expect(taken() - before).toBe(1);
  const s = fake.sessions.get(session);
  if (s) {
    s.running = false;
  }
});

test("the main session, sitting in his Claude app's sidebar: his app's hold is taken back once he left it, with no wake due (26 Nov 2026)", async () => {
  const { agentService } = setup();
  await tick(agentService, false);
  const main = agentInRole(agentService.db, "main");
  expect(main?.status).toBe("active");
  seeding(agentService.db).run(
    "update agent set session = 'sess-main-test' where id = ?",
    [main?.id ?? ""]
  );
  const { holder, signals } = await sessionProcesses();
  const busy = holder("sess-main-test", 9 * MIN);
  await tick(agentService, false);
  expect(signals).toHaveLength(0);
  rmSync(busy.path);

  const left = holder("sess-main-test", 11 * MIN);
  await tick(agentService, false);
  expect(signals).toStrictEqual([left.pid]);
});

test("claude-holder-substring: a Claude record's pid is signalled only while it runs Claude itself, never a process whose command merely says claude", async () => {
  const { holder, signals } = await sessionProcesses();
  const agent = (session: string) =>
    ({ id: AGENT_SERVICE_ID, runtime: "claude", session }) as AgentRow;
  holder("sess-holder-1", 11 * MIN, {
    command: "claude",
    executable: "/bin/sleep",
  });
  await takeBackIfLeft(agent("sess-holder-1"));
  expect(signals).toHaveLength(0);
  const own = holder("sess-holder-2", 11 * MIN, {
    command: "claude --resume",
    executable: "/bin/claude",
  });
  await takeBackIfLeft(agent("sess-holder-2"));
  expect(signals).toStrictEqual([own.pid]);
});

test("pi-terminal-spend-uncounted: what his run on his Mac spent becomes one continued_on_mac turn once it lets go, counted from the session's last row", async () => {
  const { agentService, fake, queue, waiting } = setup();
  const id = await waiting(HOUR);
  const session = agentOf(agentService.db, id)?.session ?? "";
  const lastEnd = agentService.db
    .query<{ at: string }, [string]>(
      "select max(ended_at) as at from turn where agent_id = ?"
    )
    .get(id)?.at;
  const asked: string[] = [];
  agentService.runtimes.fake = {
    ...fake.runtime,
    readSpentSince: (_ref: string, since: string) => {
      asked.push(since);
      return {
        billedUsd: 0.25,
        contextFirst: null,
        contextLast: null,
        tokensCached: 0,
        tokensIn: 3000,
        tokensOut: 200,
      };
    },
  };
  await tapped(agentService, id);
  queue(id, "whatsapp:m1");
  advance(10 * MIN);
  // Open on his Mac: the wake waits, nothing read yet.
  await wakeDue(agentService);
  expect(asked).toEqual([]);
  // He let go: its spend is read from the session's last row, once, before the wake runs.
  const s = fake.sessions.get(session);
  if (s) {
    s.running = false;
  }
  await wakeDue(agentService);
  expect(asked).toEqual([lastEnd ?? ""]);
  const spent = agentService.db
    .query<
      { begun_at: string | null; cost_usd: number; tokens_in: number },
      [string]
    >(
      "select begun_at, cost_usd, tokens_in from turn where agent_id = ? and cause = 'continued_on_mac'"
    )
    .all(id);
  expect(spent).toEqual([{ begun_at: null, cost_usd: 0.25, tokens_in: 3000 }]);
});

test("terminal-spend-without-wake: opened on his Mac and closed before any wake was due, its spend is still counted at the next wake", async () => {
  const { agentService, fake, queue, waiting } = setup();
  const id = await waiting(HOUR);
  const session = agentOf(agentService.db, id)?.session ?? "";
  const asked: string[] = [];
  agentService.runtimes.fake = {
    ...fake.runtime,
    readSpentSince: (_ref: string, since: string) => {
      asked.push(since);
      return {
        contextFirst: null,
        contextLast: null,
        tokensCached: 0,
        tokensIn: 1000,
        tokensOut: 50,
      };
    },
  };
  await tapped(agentService, id);
  // He chats there and closes it; no wake came due meanwhile.
  const s = fake.sessions.get(session);
  if (s) {
    s.running = false;
  }
  queue(id, "whatsapp:m1");
  advance(10 * MIN);
  await wakeDue(agentService);
  expect(asked).toHaveLength(1);
  expect(
    agentService.db
      .query<{ tokens_in: number }, [string]>(
        "select tokens_in from turn where agent_id = ? and cause = 'continued_on_mac'"
      )
      .all(id)
  ).toEqual([{ tokens_in: 1000 }]);
});
