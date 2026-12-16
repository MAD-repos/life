import { describe, expect, it, setSystemTime, spyOn } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  currentAssignmentOf,
  openTurn,
} from "../../agent-service-reads/agent-service-read";
import { clock, HOUR, MIN } from "../../core/clock";
import { writeWhole } from "../../core/files";
import { appendJsonl } from "../../core/jsonl";
import { setSettings, settings } from "../../core/settings";
import { changeAskedTodoItem } from "../../host/acts/change-todo-item";
import { outdatedBy, retiredBy } from "../../memory/corrections/status-folds";
import { readLedger } from "../../memory/ledger/read-ledger";
import { day as readDay } from "../../memory/reads/read-day";
import {
  CORRECTIONS,
  INDEX,
  LEDGER,
  OBSERVATIONS,
  UNITS,
} from "../../memory/store/memory-paths";
import { Correction } from "../../records/correction";
import { entryLine } from "../../records/ledger-entry";
import { Observation } from "../../records/observation";
import { Unit } from "../../records/unit";
import { buildIndex } from "../../test-data/build-index";
import { madeBy, unit, verdict } from "../../test-data/record-fixtures";
import { reminders } from "../../todo-list/remctl";
import { endTurnsCutByRestart } from "../agent-turns/recover-agent-turns";
import {
  register,
  replaceMatterWorkNotes,
  setAssignmentWakeConditions,
} from "../assignments/assignment-writes";
import { flush, setup } from "../test-support/test-agent-service";
import { wakeDue } from "../wakes/wake-due";
import { nextWakeOf, waitOf } from "../wakes/wake-rule";
import { forwardOwnerAskToAgent } from "./main-session-handed-work";

// Synthetic generalization contracts: no live reminders, sends, bookings, or owner data.
const FALLBACK_HOURS = 4;
const DEADLINE_HOURS = 5;
const TWO_HOURS = 2;
const THIRTY_DAYS_HOURS = 30 * 24;
const DATE_LEN = 10;
const TIME_START = 11;
const TIME_END = 16;
const MONTH_LEN = 7;
const HIGH_CONF = 0.95;
const HIGHER_CONF = 0.98;
const NORMAL_IMPORTANCE = 2;

const readLedgerText = async (): Promise<string> => {
  try {
    return await readFile(LEDGER, "utf8");
  } catch {
    return "";
  }
};

const runTimedReminderAdds = async (timedDue: string, dateOnlyDue: string) => {
  setSettings({ todoList: { backend: "reminders" } });
  const timed = await changeAskedTodoItem(
    {
      due: timedDue,
      kind: "add",
      list: "Reminders",
      said: `Remind me at ${timedDue} to call the clinic if contact lookup failed`,
      title: "Call synthetic clinic",
      why: "same-day timed fallback after failed contact research",
    },
    "session"
  );
  const dateOnly = await changeAskedTodoItem(
    {
      due: dateOnlyDue,
      kind: "add",
      list: "Reminders",
      said: "Remind me today to pack charger",
      title: "Pack charger",
      why: "date-only control",
    },
    "session"
  );
  return { dateOnly, timed };
};

const tryGoogleAlarmRefusal = async (timedDue: string): Promise<string> => {
  setSettings({
    todoList: { account: "owner@example.test", backend: "google" },
  });
  try {
    await changeAskedTodoItem(
      {
        due: timedDue,
        kind: "add",
        said: `Set an alarm at ${timedDue} for the clinic`,
        title: "Clinic timed alarm",
        why: "must refuse without alarms capability",
      },
      "session"
    );
    return "";
  } catch (error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }
};

const runTimedReminderActions = async (t0: number) => {
  const reminderDeadlineMs = t0 + DEADLINE_HOURS * HOUR;
  const deadlineIso = new Date(reminderDeadlineMs).toISOString();
  const timedDue = `${deadlineIso.slice(0, DATE_LEN)} ${deadlineIso.slice(TIME_START, TIME_END)}`;
  const dateOnlyDue = deadlineIso.slice(0, DATE_LEN);
  const prevSettings = settings().todoList;
  const prevLedger = await readLedgerText();
  const calls: unknown[] = [];
  const addSpy = spyOn(reminders, "add").mockImplementation((c) => {
    calls.push(c);
    return Promise.resolve({ id: `rem_${calls.length}` });
  });
  try {
    const { dateOnly, timed } = await runTimedReminderAdds(
      timedDue,
      dateOnlyDue
    );
    const ledgerBeforeRefusal = (await readLedger()).length;
    const refusalError = await tryGoogleAlarmRefusal(timedDue);
    const ledgerAfterRefusal = (await readLedger()).length;
    return {
      calls,
      dateOnly,
      dateOnlyDue,
      ledgerAfterRefusal,
      ledgerBeforeRefusal,
      refusalError,
      reminderDeadlineMs,
      timed,
      timedDue,
    };
  } finally {
    addSpy.mockRestore();
    setSettings({ todoList: prevSettings });
    writeWhole(LEDGER, prevLedger);
  }
};

const buildItineraryObservations = (
  day: string,
  uOld: ReturnType<typeof unit>,
  uNew: ReturnType<typeof unit>
): Observation[] => {
  const emptySubjects: string[] = [];
  const baseObs = {
    area: null,
    date: day,
    importance: NORMAL_IMPORTANCE,
    modality: "plan" as const,
    schemaVersion: 1 as const,
    subjects: emptySubjects,
    type: "news" as const,
    tz: "UTC",
    validFrom: day,
    validTo: null,
    when: day,
  };
  return [
    {
      ...baseObs,
      at: `${day}T07:05:00.000Z`,
      confidence: HIGH_CONF,
      id: "obs_000000000101",
      madeBy: { ...madeBy, unitHash: uOld.hash },
      quote: "Train departs at 10:00",
      source: { channel: "gmail", ref: "msg-itin-1" },
      speaker: "airline",
      text: "Train departs at 10:00",
      unit: uOld.id,
    },
    {
      ...baseObs,
      at: `${day}T11:31:00.000Z`,
      confidence: HIGHER_CONF,
      id: "obs_000000000102",
      madeBy: { ...madeBy, unitHash: uNew.hash },
      quote: "Moved to the 14:45 express train",
      source: { channel: "whatsapp", ref: "msg-itin-2" },
      speaker: "travel-desk",
      text: "Train rescheduled to 14:45 express",
      unit: uNew.id,
    },
    {
      ...baseObs,
      at: `${day}T11:32:00.000Z`,
      confidence: HIGH_CONF,
      id: "obs_000000000103",
      madeBy: { ...madeBy, unitHash: uNew.hash },
      quote: "Deleted private leg",
      source: { channel: "whatsapp", ref: "msg-itin-3" },
      speaker: "travel-desk",
      text: "Deleted private leg at 19:00",
      unit: uNew.id,
    },
  ];
};

const seedChangedItineraryDay = (day: string): void => {
  const uOld = unit({
    date: day,
    end: `${day}T07:05:00.000Z`,
    id: "unit_000000000101",
    source: "gmail",
    start: `${day}T07:00:00.000Z`,
    title: "Original train ticket",
  });
  const uNew = unit({
    date: day,
    end: `${day}T11:31:00.000Z`,
    id: "unit_000000000102",
    source: "whatsapp",
    start: `${day}T11:30:00.000Z`,
    title: "Schedule update",
  });
  const units = [uOld, uNew];
  appendJsonl(join(UNITS, `${day.slice(0, MONTH_LEN)}.jsonl`), Unit, units);
  const observations = buildItineraryObservations(day, uOld, uNew);
  appendJsonl(
    join(OBSERVATIONS, `${day.slice(0, MONTH_LEN)}.jsonl`),
    Observation,
    observations
  );
  const corrections = buildItineraryCorrections(day);
  appendJsonl(CORRECTIONS, Correction, corrections);
  buildIndex(
    observations,
    INDEX,
    {
      corrections,
      live: new Set(units.map((u) => u.id)),
      retired: retiredBy(
        outdatedBy(corrections),
        new Set(observations.map((o) => o.id))
      ),
      standing: new Map(),
    },
    units.map((u) => ({ unit: u, verdict: verdict(u) }))
  );
};

const buildItineraryCorrections = (day: string): Correction[] => [
  {
    at: `${day}T11:35:00.000Z`,
    kind: "outdated",
    note: "Superseded by 14:45 reschedule",
    observations: ["obs_000000000101"],
    schemaVersion: 1,
  },
  {
    at: `${day}T11:36:00.000Z`,
    cuts: [],
    kind: "deleted",
    note: "owner deleted",
    oldHashes: [],
    refs: ["obs_000000000103"],
    said: "delete the private leg",
    schemaVersion: 1,
    shown: [],
    withSources: false,
  },
];

const setupFallbackAfterRestart = async (t0: number) => {
  const { agentService, fake } = setup();
  const id = register(agentService, {
    brief: "Test: synthetic errand helper",
    runtime: "fake",
  });
  const handed = await forwardOwnerAskToAgent(
    agentService,
    id,
    "Find the dentist number and remind me at 14:30 today",
    undefined,
    undefined,
    "research"
  );
  // Start the real first research turn, set the timed fallback wait when contact
  // lookup fails, finish the turn cleanly, and simulate a process restart.
  await wakeDue(agentService);
  const firstRef = fake.said[0]?.ref;
  const s = currentAssignmentOf(agentService.db, id);
  if (s === undefined || typeof firstRef !== "string") {
    throw new Error("missing synthetic assignment or initial turn");
  }
  const fallbackUntil = new Date(t0 + FALLBACK_HOURS * HOUR).toISOString();
  const waitResult = await setAssignmentWakeConditions(
    agentService,
    s,
    {
      events: [{ text_matches: "clinic|dentist" }],
      fallbackReason:
        "contact lookup produced no number; trigger fallback reminder before 14:30",
      reason: "Wait for clinic reply or fire timed fallback before 14:30",
      until: fallbackUntil,
    },
    new Date(t0)
  );
  fake.exit(firstRef, true);
  await flush();
  endTurnsCutByRestart(agentService);
  const afterRestart = currentAssignmentOf(agentService.db, id);
  if (!afterRestart) {
    throw new Error("missing assignment after restart");
  }
  return {
    afterRestart,
    agentService,
    fake,
    fallbackUntil,
    handed,
    id,
    waitResult,
  };
};

describe("generalization: non-Matter work notes", (): void => {
  it("replaceMatterWorkNotes honestly reports non-persistence on direct non-Matter assignments", (): void => {
    const { agentService } = setup();
    const id = register(agentService, {
      brief: "Test: direct helper without a Matter",
      runtime: "fake",
    });
    const assignment = currentAssignmentOf(agentService.db, id);
    if (!assignment) {
      throw new Error("missing assignment");
    }
    const res = replaceMatterWorkNotes(
      agentService,
      assignment,
      "Draft notes that must not pretend to persist"
    );
    expect(res).toMatchObject({ ok: true, persisted: false });
    expect("note" in res && res.note).toContain("has no Matter");
  });
});

describe("generalization: same-day reminder fallback", (): void => {
  it("same-day reminder handoff survives restart and executes its timed fallback wake with exact alarm arguments", async (): Promise<void> => {
    const t0 = clock().getTime();
    try {
      const state = await setupFallbackAfterRestart(t0);
      expect(state.handed).toMatchObject({
        agent: state.id,
        kind: "research",
        state: "handed",
      });
      expect(state.waitResult).toMatchObject({
        wait: { until: state.fallbackUntil },
      });
      expect(state.afterRestart.wait_until).toBe(state.fallbackUntil);
      expect(nextWakeOf(state.afterRestart, [], [])).toStrictEqual({
        at: Date.parse(state.fallbackUntil),
        cause: "deadline",
      });
      setSystemTime(new Date(Date.parse(state.fallbackUntil) + MIN));
      await wakeDue(state.agentService);
      expect(openTurn(state.agentService.db, state.id)?.cause).toBe("deadline");
      const fallbackTurn = state.fake.said.at(-1);
      expect(fallbackTurn?.message).toContain(
        "Woken by the agent service: deadline."
      );
      const r = await runTimedReminderActions(t0);
      if (fallbackTurn !== undefined) {
        state.fake.exit(fallbackTurn.ref, true);
        await flush();
      }
      expect(Date.parse(state.fallbackUntil)).toBeLessThan(
        r.reminderDeadlineMs
      );
      expect(r.calls).toStrictEqual([
        {
          due: r.timedDue,
          kind: "add",
          list: "Reminders",
          title: "Call synthetic clinic",
        },
        {
          due: r.dateOnlyDue,
          kind: "add",
          list: "Reminders",
          title: "Pack charger",
        },
      ]);
      expect(r.timed.result).toBe("ok");
      expect(r.timed.after.due).toBe(r.timedDue);
      expect(entryLine(r.timed)).toContain(`due ${r.timedDue}`);
      expect(r.dateOnly.result).toBe("ok");
      expect(r.dateOnly.after.due).toBe(r.dateOnlyDue);
      expect(r.refusalError).toContain(
        "Google Tasks cannot do this (no alarms)"
      );
      expect(r.ledgerAfterRefusal).toBe(r.ledgerBeforeRefusal);
    } finally {
      setSystemTime();
    }
  });
});

describe("generalization: wake window", (): void => {
  it("waitOf honors the 5-minute to 365-day window for multi-week itineraries and same-day fallbacks", (): void => {
    const now = Date.parse("2026-12-16T09:00:00.000Z");
    expect(
      "wait" in
        waitOf(
          {
            events: [],
            reason: "same-day timed fallback",
            until: new Date(now + TWO_HOURS * HOUR).toISOString(),
          },
          now
        )
    ).toBe(true);
    expect(
      "wait" in
        waitOf(
          {
            events: [],
            reason: "recheck changed flight itinerary next month",
            until: new Date(now + THIRTY_DAYS_HOURS * HOUR).toISOString(),
          },
          now
        )
    ).toBe(true);
    expect(
      "error" in
        waitOf(
          {
            events: [],
            reason: "too soon",
            until: new Date(now + MIN).toISOString(),
          },
          now
        )
    ).toBe(true);
  });
});

describe("generalization: changed itinerary", (): void => {
  it("changed itinerary surfaces current departure time from newer evidence while excluding superseded and deleted entries", async (): Promise<void> => {
    const day = "2026-12-16";
    seedChangedItineraryDay(day);
    const summary = await readDay(day);
    expect(summary).toContain("14:45 express");
    expect(summary).not.toContain("Train departs at 10:00");
    expect(summary).not.toContain("Deleted private leg");
  });
});
