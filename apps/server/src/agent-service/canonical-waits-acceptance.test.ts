import { describe, expect, it } from "bun:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { assignmentOf } from "../agent-service-reads/agent-service-read";
import { canResumeWork } from "../agent-service-reads/requested-work";
import { clock, HOUR, iso, MIN } from "../core/clock";
import { writeJson } from "../core/files";
import type { EventChannel } from "../events/event-channels";
import type { ListenedSource } from "../events/events";
import { lookForMatterWaits } from "../host/matters/matter-waits";
import { readMatterById } from "../memory/matters/matter-index-reads";
import { appendMatterEvent } from "../memory/matters/matter-writer";
import { MATTER_LOG, OUT } from "../memory/store/memory-paths";
import { encode } from "../memory/store/page-cursor";
import { activeWaitsOfMatter } from "../records/matter-event";
import { tick } from "./agent-service-cycle";
import {
  endAssignment,
  openAssignment,
  register,
  replaceMatterWorkNotes,
  setAssignmentWakeConditions,
} from "./assignments/assignment-writes";
import { on, seeding, setup } from "./test-support/test-agent-service";

const AT = "2026-12-12T10:00:00.000Z";
const HOURS_AHEAD = 4;
const GAP_MINUTES = 5;
const REG_MINUTES = 10;
const ISO_DAY_LEN = 10;
const ISO_TURN_ID = 501;
const NEXT_TURN_ID = 502;
const FOUR_HOURS: number = HOURS_AHEAD * HOUR;
const FIVE_MIN: number = GAP_MINUTES * MIN;
const TEN_MIN: number = REG_MINUTES * MIN;

const seedOpenMatter = (matterId: string): void => {
  appendMatterEvent({
    at: AT,
    body: "Initial working document",
    by: "code",
    goal: "Sink repaired",
    kind: "opened",
    matterId,
    origin: "ask",
    people: [],
    primary: { at: AT, ref: `msg:whatsapp|${matterId}` },
    projects: [],
    title: "Repair sink",
  });
};

const stubPlacesChannel = (at: string): EventChannel => ({
  about: "places visited",
  beat: HOUR,
  block: () => null,
  event: "stay.arrived",
  hasPeople: false,
  hasPoint: true,
  isBusy: false,
  name: "places",
  quantities: [],
  read: () =>
    Promise.resolve([
      {
        at,
        day: at.slice(0, ISO_DAY_LEN),
        eventId: "stay_hw_1",
        matchable: {
          at,
          channel: "places",
          isNamedOnly: true,
          text: "Hardware Store",
        },
        payload: { at, id: "stay_hw_1" },
      },
    ]),
});

const stubChatSource = (at: string, id: string): ListenedSource => ({
  incoming: () => ({ end: Date.parse(at), rows: [] }),
  kind: "chat",
  label: "WhatsApp",
  name: "whatsapp",
  read: () => [
    {
      at,
      chat: "chat-plumber",
      fromMe: false,
      id,
      sender: "plumber",
      source: "whatsapp" as const,
      text: "Confirmed for noon",
    },
  ],
  silentAfter: 1,
});

const sortedWaitIdsOf = (matterId: string): string[] => {
  const m = readMatterById(matterId);
  return (m ? activeWaitsOfMatter(m) : [])
    .map(([k]) => k)
    .toSorted((a, b) => a.localeCompare(b));
};

const setupMultiWait = async (
  s: ReturnType<typeof setup>,
  matterId: string,
  until: string
) => {
  seedOpenMatter(matterId);
  const worker = await s.waiting();
  const asg = openAssignment(s.agentService, worker, {
    matter: matterId,
    openedBy: "owner",
  });
  const row = assignmentOf(s.agentService.db, asg);
  if (!row) {
    throw new Error("expected assignment");
  }
  const stale = replaceMatterWorkNotes(s.agentService, row, "stale", {
    expectedRevision: 0,
  });
  await setAssignmentWakeConditions(s.agentService, row, {
    events: [{ chat: "chat-plumber", from_me: false }],
    reason: "Plumber reply",
    until,
    waitId: "wait-reply",
  });
  await setAssignmentWakeConditions(s.agentService, row, {
    events: [{ channels: ["places"], text_matches: "Hardware Store" }],
    fallbackReason: "Only arrival or noon deadline confirms pickup",
    reason: "Hardware store pickup",
    until,
    waitId: "wait-place",
  });
  return { asg, row, stale };
};

const runMultiWaitScenario = async () => {
  const s = setup();
  const matterId = "matter_00000000ac30";
  const now = clock();
  const until = iso(now.getTime() + FOUR_HOURS);
  const placesAt = iso(now.getTime() + HOUR);
  s.agentService.channels = [stubPlacesChannel(placesAt)];
  const { asg, row, stale } = await setupMultiWait(s, matterId, until);
  const sqlWaitUntil = assignmentOf(s.agentService.db, asg)?.wait_until ?? null;
  const bothWaits = sortedWaitIdsOf(matterId);
  await setAssignmentWakeConditions(s.agentService, row, {
    cancel: true,
    events: [],
    reason: "Cancel reply wait",
    until,
    waitId: "wait-reply",
  });
  await endAssignment(s.agentService, row, "Compute released");
  const cursorFile = join(s.dir, "multi-waits.json");
  await rm(join(OUT, "matter-index.sqlite"), { force: true });
  await rm(cursorFile, { force: true });
  const survivingWaits = sortedWaitIdsOf(matterId);
  const { wakes } = await lookForMatterWaits(new Date(placesAt), {
    channels: [stubPlacesChannel(placesAt)],
    cursorFile,
    logFile: MATTER_LOG,
    sources: [],
  });
  await rm(MATTER_LOG, { force: true });
  return {
    bothWaits,
    isStaleError: "error" in stale,
    matterId,
    sqlWaitUntil,
    survivingWaits,
    wakes,
  };
};

const runReadToListenGapScenario = async () => {
  const s = setup();
  const matterId = "matter_00000000ac31";
  const t0 = clock();
  const t1 = iso(t0.getTime() + FIVE_MIN);
  const t2 = new Date(t0.getTime() + TEN_MIN);
  const cursorFile = join(s.dir, "gap-waits.json");
  writeJson(cursorFile, {
    cursor: encode({ whatsapp: t2.getTime() }),
    wakes: [],
    watchSources: {},
  });
  seedOpenMatter(matterId);
  appendMatterEvent({
    at: t2.toISOString(),
    by: "code",
    kind: "watch",
    matterId,
    waitId: "gap-step",
    watch: {
      effectiveAt: t0.toISOString(),
      ends: false,
      expects: "Plumber replies before watch registration",
      triggers: [{ chat: "chat-plumber" }],
      until: iso(t0.getTime() + FOUR_HOURS),
    },
  });
  const { wakes } = await lookForMatterWaits(t2, {
    channels: [],
    cursorFile,
    logFile: MATTER_LOG,
    sources: [stubChatSource(t1, "whatsapp:gap-reply-1")],
  });
  await rm(MATTER_LOG, { force: true });
  return { matterId, wakes };
};

const runSilentReleaseScenario = async () => {
  const s = setup();
  const matterId = "matter_00000000ac32";
  seedOpenMatter(matterId);
  const worker = register(s.agentService, {
    brief: "Test silent Matter worker",
    folder: s.dir,
    matter: matterId,
    runtime: "fake",
  });
  const asg = on(s.agentService, worker).id;
  await tick(s.agentService, false);
  await s.end(worker);
  await s.end(worker);
  const settled = assignmentOf(s.agentService.db, asg);
  await rm(MATTER_LOG, { force: true });
  return settled;
};

const runSubjectIsolationScenario = async () => {
  const s = setup();
  const worker = await s.waiting();
  const asgA = openAssignment(s.agentService, worker, {
    matter: "matter_00000000ac40",
    openedBy: "owner",
  });
  const asgB = openAssignment(s.agentService, worker, {
    matter: "matter_00000000ac41",
    openedBy: "owner",
  });
  const now = clock().toISOString();
  seeding(s.agentService.db).run(
    "insert into turn (id, agent_id, assignment_id, matter_id, session, cause, started_at, begun_at, ended_at) values (?, ?, ?, 'matter_00000000ac40', 'sess_shared', 'event', ?, ?, ?)",
    [ISO_TURN_ID, worker, asgA, now, now, now]
  );
  const rowA = assignmentOf(s.agentService.db, asgA);
  const rowB = assignmentOf(s.agentService.db, asgB);
  if (!(rowA && rowB)) {
    throw new Error("expected assignments");
  }
  return {
    sameMatter: canResumeWork(
      s.agentService.db,
      rowA,
      "sess_shared",
      NEXT_TURN_ID
    ),
    otherMatter: canResumeWork(
      s.agentService.db,
      rowB,
      "sess_shared",
      NEXT_TURN_ID
    ),
  };
};

describe("canonical multi-wait and read-to-listen gap", () => {
  it("supports two independent obligations on one Matter (chat + places with fallbackReason), cancels one, survives session disposal and crash/rebuild", async () => {
    const r = await runMultiWaitScenario();
    expect(r.isStaleError).toBe(true);
    expect(r.sqlWaitUntil).toBeNull();
    expect(r.bothWaits).toStrictEqual(["wait-place", "wait-reply"]);
    expect(r.survivingWaits).toStrictEqual(["wait-place"]);
    expect(r.wakes).toStrictEqual([
      expect.objectContaining({
        fallbackReason: "Only arrival or noon deadline confirms pickup",
        matter: r.matterId,
        waitId: "wait-place",
        why: "watch",
      }),
    ]);
  });

  it("catches an intervening reply during the read-to-listen gap after cursor advanced", async () => {
    const r = await runReadToListenGapScenario();
    expect(r.wakes).toStrictEqual([
      expect.objectContaining({
        matter: r.matterId,
        source: expect.objectContaining({
          sourceRef: "msg:whatsapp|whatsapp:gap-reply-1",
        }),
        waitId: "gap-step",
        why: "watch",
      }),
    ]);
  });
});

describe("zero default Matter renewal and subject isolation", () => {
  it("releases compute without inventing a default SQL renewal timer when a Matter turn ends silently", async () => {
    const settled = await runSilentReleaseScenario();
    expect(settled?.closed_at).not.toBeNull();
    expect(settled?.wait_is_default).toBe(0);
  });

  it("enforces Matter subject isolation in canResumeWork even when initiative is enabled", async () => {
    const r = await runSubjectIsolationScenario();
    expect(r).toStrictEqual({ otherMatter: false, sameMatter: true });
  });
});
