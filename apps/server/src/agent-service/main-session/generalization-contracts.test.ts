import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import {
  agentOf,
  currentAssignmentOf,
} from "../../agent-service-reads/agent-service-read";
import { clock, HOUR, MIN } from "../../core/clock";
import { appendJsonl } from "../../core/jsonl";
import { outdatedBy, retiredBy } from "../../memory/corrections/status-folds";
import { day as readDay } from "../../memory/reads/read-day";
import {
  CORRECTIONS,
  INDEX,
  OBSERVATIONS,
  UNITS,
} from "../../memory/store/memory-paths";
import { Correction } from "../../records/correction";
import { entryLine } from "../../records/ledger-entry";
import { Observation } from "../../records/observation";
import { Unit } from "../../records/unit";
import { buildIndex } from "../../test-data/build-index";
import { action, madeBy, unit, verdict } from "../../test-data/record-fixtures";
import { lacks } from "../../todo-list/backend";
import { endTurnsCutByRestart } from "../agent-turns/recover-agent-turns";
import { claimAgentTurn } from "../agent-turns/run-agent-turn";
import {
  register,
  replaceMatterWorkNotes,
  setAssignmentWakeConditions,
} from "../assignments/assignment-writes";
import { setup } from "../test-support/test-agent-service";
import { nextWakeOf, waitOf } from "../wakes/wake-rule";
import { forwardOwnerAskToAgent } from "./main-session-handed-work";

// Synthetic generalization contracts: no live reminders, sends, bookings, or owner data.

describe("generalization contracts", () => {
  it("replaceMatterWorkNotes honestly reports non-persistence on direct non-Matter assignments", () => {
    const { agentService } = setup();
    const id = register(agentService, {
      brief: "Test: synthetic same-day reminder helper",
      runtime: "fake",
    });
    const assignment = currentAssignmentOf(agentService.db, id);
    if (!assignment) {
      throw new Error("missing synthetic assignment");
    }
    expect(assignment.matter_id).toBeNull();
    const res = replaceMatterWorkNotes(
      agentService,
      assignment,
      "Draft notes that must not pretend to persist"
    );
    expect(res).toMatchObject({ ok: true, persisted: false });
    expect("note" in res && res.note).toContain("has no Matter");
  });

  it("same-day reminder handoff survives restart and unsuccessful contact research via timed fallback without unearned confirmation", async () => {
    const t0 = clock().getTime();
    const { agentService } = setup();
    const id = register(agentService, {
      brief: "Test: synthetic errand helper",
      runtime: "fake",
    });

    // Main session hands the ask off: receipt is strictly `handed`, never a confirmed reminder.
    const handed = await forwardOwnerAskToAgent(
      agentService,
      id,
      "Find the dentist number and remind me at 14:30 today",
      undefined,
      undefined,
      "research"
    );
    expect(handed).toMatchObject({
      agent: id,
      kind: "research",
      state: "handed",
    });

    const a = agentOf(agentService.db, id);
    const s = currentAssignmentOf(agentService.db, id);
    if (!(a && s)) {
      throw new Error("missing synthetic agent or assignment");
    }
    const turnId = claimAgentTurn(agentService.db, {
      agent: a,
      assignmentId: s.id,
      cause: "event",
      selectedEvents: [],
    });
    expect(turnId).toBeNumber();

    // Contact research found no known person/reply yet: worker parks a same-day timed fallback before 14:30.
    const fallbackUntil = new Date(t0 + 4 * HOUR).toISOString();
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
    expect(waitResult).toMatchObject({ wait: { until: fallbackUntil } });

    // Simulate an unexpected process restart while the turn is open.
    endTurnsCutByRestart(agentService);

    // After restart, the timed fallback wait is intact and triggers at `fallbackUntil` with zero incoming events.
    const afterRestart = currentAssignmentOf(agentService.db, id);
    if (!afterRestart) {
      throw new Error("missing assignment after restart");
    }
    expect(afterRestart.wait_until).toBe(fallbackUntil);
    expect(afterRestart.wait_reason).toContain("timed fallback");

    const wake = nextWakeOf(afterRestart, [], []);
    expect(wake).toEqual({
      at: Date.parse(fallbackUntil),
      cause: "deadline",
    });
  });

  it("waitOf honors the 5-minute to 365-day window for multi-week itineraries and same-day fallbacks", () => {
    const now = Date.parse("2026-12-16T09:00:00.000Z");
    const sameDay = waitOf(
      {
        events: [],
        reason: "same-day timed fallback",
        until: new Date(now + 2 * HOUR).toISOString(),
      },
      now
    );
    expect("wait" in sameDay).toBe(true);

    const thirtyDays = waitOf(
      {
        events: [],
        reason: "recheck changed flight itinerary next month",
        until: new Date(now + 30 * 24 * HOUR).toISOString(),
      },
      now
    );
    expect("wait" in thirtyDays).toBe(true);

    const tooSoon = waitOf(
      {
        events: [],
        reason: "too soon",
        until: new Date(now + MIN).toISOString(),
      },
      now
    );
    expect("error" in tooSoon).toBe(true);
  });

  it("timed reminder proof distinguishes timed alarms from date-only and refuses alarm-incapable backends", () => {
    const timedChange = {
      due: "2026-12-16 14:30",
      kind: "add" as const,
      list: "Reminders",
      title: "Call synthetic clinic",
    };
    expect(
      lacks(timedChange, { can: new Set<never>(), restore: undefined })
    ).toEqual(["alarms"]);
    expect(
      lacks(timedChange, { can: new Set(["alarms"]), restore: undefined })
    ).toEqual([]);

    const timedLine = entryLine(
      action({
        after: {
          due: "2026-12-16 14:30",
          list: "Reminders",
          title: "Call synthetic clinic",
        },
        kind: "add",
        result: "ok",
      })
    );
    expect(timedLine).toContain("due 2026-12-16 14:30");

    const dateOnlyLine = entryLine(
      action({
        after: {
          due: "2026-12-16",
          list: "Reminders",
          title: "Call synthetic clinic",
        },
        kind: "add",
        result: "ok",
      })
    );
    expect(dateOnlyLine).toContain("due 2026-12-16");
    expect(dateOnlyLine).not.toContain("14:30");
  });

  it("changed itinerary surfaces current departure time from newer evidence while excluding superseded and deleted entries", async () => {
    const day = "2026-12-16";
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
    appendJsonl(join(UNITS, `${day.slice(0, 7)}.jsonl`), Unit, units);
    const obsFile = join(OBSERVATIONS, `${day.slice(0, 7)}.jsonl`);
    const observations: Observation[] = [
      {
        area: null,
        at: `${day}T07:05:00.000Z`,
        confidence: 0.95,
        date: day,
        id: "obs_000000000101",
        importance: 2,
        madeBy: { ...madeBy, unitHash: uOld.hash },
        modality: "plan",
        quote: "Train departs at 10:00",
        schemaVersion: 1,
        source: { channel: "gmail", ref: "msg-itin-1" },
        speaker: "airline",
        subjects: [],
        text: "Train departs at 10:00",
        type: "news",
        tz: "UTC",
        unit: uOld.id,
        validFrom: day,
        validTo: null,
        when: day,
      },
      {
        area: null,
        at: `${day}T11:31:00.000Z`,
        confidence: 0.98,
        date: day,
        id: "obs_000000000102",
        importance: 2,
        madeBy: { ...madeBy, unitHash: uNew.hash },
        modality: "plan",
        quote: "Moved to the 14:45 express train",
        schemaVersion: 1,
        source: { channel: "whatsapp", ref: "msg-itin-2" },
        speaker: "travel-desk",
        subjects: [],
        text: "Train rescheduled to 14:45 express",
        type: "news",
        tz: "UTC",
        unit: uNew.id,
        validFrom: day,
        validTo: null,
        when: day,
      },
      {
        area: null,
        at: `${day}T11:32:00.000Z`,
        confidence: 0.95,
        date: day,
        id: "obs_000000000103",
        importance: 2,
        madeBy: { ...madeBy, unitHash: uNew.hash },
        modality: "plan",
        quote: "Deleted secret leg",
        schemaVersion: 1,
        source: { channel: "whatsapp", ref: "msg-itin-3" },
        speaker: "travel-desk",
        subjects: [],
        text: "Deleted secret leg at 19:00",
        type: "news",
        tz: "UTC",
        unit: uNew.id,
        validFrom: day,
        validTo: null,
        when: day,
      },
    ];
    appendJsonl(obsFile, Observation, observations);
    const corrections: Correction[] = [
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
        said: "delete the secret leg",
        schemaVersion: 1,
        shown: [],
        withSources: false,
      },
    ];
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
    const summary = await readDay(day);
    expect(summary).toContain("14:45 express");
    expect(summary).not.toContain("Train departs at 10:00");
    expect(summary).not.toContain("Deleted secret leg");
  });
});
