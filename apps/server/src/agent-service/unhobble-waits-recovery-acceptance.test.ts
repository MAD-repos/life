import { describe, expect, it, onTestFinished, setSystemTime } from "bun:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { sessionRulesDigestOf } from "../agent-service-reads/agent-reads";
import {
  agentOf,
  openAssignmentOfMatter,
} from "../agent-service-reads/agent-service-read";
import { clock, DAY, HOUR, iso, MIN } from "../core/clock";
import { insideDataTagOf } from "../core/data-tag";
import { setSettings } from "../core/settings";
import type { ListenedSource } from "../events/events";
import { lookForMatterWaits } from "../host/matters/matter-waits";
import { readMatterById } from "../memory/matters/matter-index-reads";
import { appendMatterEvent } from "../memory/matters/matter-writer";
import { readPeople } from "../memory/people/read-people";
import { MATTER_LOG } from "../memory/store/memory-paths";
import { activeWaitsOfMatter } from "../records/matter-event";
import { openAssignment, register } from "./assignments/assignment-writes";
import {
  advance,
  ahead,
  callAgentToolOf,
  on,
  seeding,
  setup,
} from "./test-support/test-agent-service";
import { routeMatterWakes } from "./wakes/arrival-route";
import { wakeDue } from "./wakes/wake-due";

const DATA_PREFIX_LEN = 5;
const TWO_MIN_COUNT = 2;
const FOUR_MIN_COUNT = 4;
const FIVE_MIN_COUNT = 5;
const TEN_MIN_COUNT = 10;
const FIFTEEN_MIN_COUNT = 15;
const MONTH_DAYS_COUNT = 30;
const YEAR_DAYS_COUNT = 365;
const OVER_YEAR_COUNT = 366;
const TWO_MIN: number = TWO_MIN_COUNT * MIN;
const FOUR_MIN: number = FOUR_MIN_COUNT * MIN;
const FIVE_MIN: number = FIVE_MIN_COUNT * MIN;
const TEN_MIN: number = TEN_MIN_COUNT * MIN;
const FIFTEEN_MIN: number = FIFTEEN_MIN_COUNT * MIN;
const THIRTY_DAYS: number = MONTH_DAYS_COUNT * DAY;
const YEAR_DAYS: number = YEAR_DAYS_COUNT * DAY;
const OVER_YEAR_DAYS: number = OVER_YEAR_COUNT * DAY;
const FROM_ME_KEY = "from_me";

interface ToolResult {
  isError: boolean;
  text: string;
}

const byText = (a: string, b: string): number => a.localeCompare(b);

const cleanupCase = (): void => {
  onTestFinished(async (): Promise<void> => {
    setSettings({ agentService: undefined });
    setSystemTime();
    await rm(MATTER_LOG, { force: true });
  });
};

const parseToolJson = (raw: string): ToolResult => {
  const data = raw
    .split("\n")
    .find((l: string): boolean => l.startsWith("data:"))
    ?.slice(DATA_PREFIX_LEN);
  const parsed: {
    result?: { content?: { text?: string }[]; isError?: boolean };
  } = JSON.parse(data ?? "{}");
  const text = insideDataTagOf(parsed.result?.content?.[0]?.text ?? "");
  return { isError: Boolean(parsed.result?.isError), text };
};

const seedMatter = (
  id: string,
  opts: { at?: string; body?: string; origin?: "ask" | "inferred" } = {}
): string => {
  const at = opts.at ?? clock().toISOString();
  const written = appendMatterEvent({
    at,
    body: opts.body,
    by: opts.origin === "inferred" ? "code" : "owner",
    goal: `Goal for ${id}`,
    kind: "opened",
    matterId: id,
    origin: opts.origin ?? "ask",
    people: [],
    primary: { at, ref: `msg:whatsapp|${id}` },
    projects: [],
    title: `Matter ${id}`,
  });
  if ("refused" in written) {
    throw new Error(`seedMatter ${id} refused: ${written.refused}`);
  }
  return id;
};

const stubReqOnlyChat = (
  replyAt: string,
  eligibleNew: string
): ListenedSource => ({
  incoming: (): { end: number; rows: [] } => ({
    end: Date.parse(replyAt),
    rows: [],
  }),
  kind: "chat",
  label: "WhatsApp",
  name: "whatsapp",
  read: (): ReturnType<ListenedSource["read"]> => [
    {
      at: replyAt,
      chat: "chat-req-only",
      fromMe: false,
      id: "whatsapp:req-only-reply-1",
      sender: "supplier",
      source: "whatsapp",
      text: "Supplier replied to older assigned matter",
    },
    {
      at: replyAt,
      chat: `chat-${eligibleNew}`,
      fromMe: false,
      id: "whatsapp:req-only-reply-2",
      sender: "supplier",
      source: "whatsapp",
      text: "Supplier replied to eligible new matter",
    },
  ],
  silentAfter: 1,
});

const runBoundaryAndCancelWaits = async (
  callWait: (args: Record<string, unknown>) => Promise<ToolResult>
): Promise<{
  cancelled: ToolResult;
  ok365d: ToolResult;
  ok5m: ToolResult;
}> => {
  const ok5m = await callWait({
    events: [],
    reason: "5m boundary",
    until: ahead(FIVE_MIN),
    waitId: "wait-min",
  });
  const ok365d = await callWait({
    events: [],
    reason: "365d boundary",
    until: ahead(YEAR_DAYS),
    waitId: "wait-max",
  });
  const cancelled = await callWait({
    cancel: true,
    events: [],
    reason: "Cancel min",
    until: ahead(HOUR),
    waitId: "wait-min",
  });
  return { cancelled, ok365d, ok5m };
};

const runWaitBoundsScenario = async (): Promise<{
  activeKeys: string[];
  cancelled: ToolResult;
  ok30: ToolResult;
  ok365d: ToolResult;
  ok5m: ToolResult;
  storedUntil: string | undefined;
  thirtyDays: string;
  tooFar: ToolResult;
  tooSoon: ToolResult;
  unsupported: ToolResult;
}> => {
  const t = setup();
  const matterId = seedMatter("matter_00000000e101");
  const worker = register(t.agentService, {
    brief: "Wait bounds worker",
    folder: t.dir,
    matter: matterId,
    runtime: "fake",
  });
  await wakeDue(t.agentService);
  const thirtyDays = ahead(THIRTY_DAYS);
  const callWait = async (args: Record<string, unknown>): Promise<ToolResult> =>
    parseToolJson(
      await callAgentToolOf(t, worker, "set_assignment_wake_conditions", args)
    );
  const ok30 = await callWait({
    events: [{ chat: "chat-supplier", [FROM_ME_KEY]: false }],
    reason: "Month-long follow-up",
    until: thirtyDays,
    waitId: "wait-supplier",
  });
  const tooSoon = await callWait({
    events: [],
    reason: "Too soon",
    until: ahead(FOUR_MIN),
    waitId: "wait-supplier",
  });
  const tooFar = await callWait({
    events: [],
    reason: "Too far",
    until: ahead(OVER_YEAR_DAYS),
    waitId: "wait-supplier",
  });
  const unsupported = await callWait({
    events: [{ channels: ["unsupported_portal"] }],
    reason: "Watch unsupported portal",
    until: ahead(HOUR),
    waitId: "wait-supplier",
  });
  const bounds = await runBoundaryAndCancelWaits(callWait);
  const stored = readMatterById(matterId);
  const activeKeys = stored
    ? activeWaitsOfMatter(stored)
        .map(([k]): string => k)
        .toSorted(byText)
    : [];
  await t.end(worker);
  return {
    ...bounds,
    activeKeys,
    ok30,
    storedUntil: stored?.waits?.["wait-supplier"]?.until,
    thirtyDays,
    tooFar,
    tooSoon,
    unsupported,
  };
};

const setupRequestsOnlyMatters = async (
  t: ReturnType<typeof setup>
): Promise<{
  afterCutoff: string;
  eligibleNew: string;
  inferredNew: string;
  olderAssigned: string;
  olderUnassigned: string;
  until: string;
}> => {
  const cutoff = clock().toISOString();
  const beforeCutoff = iso(clock().getTime() - HOUR);
  const afterCutoff = iso(clock().getTime() + TWO_MIN);
  const pool = register(t.agentService, {
    brief: "Standing worker",
    folder: t.dir,
    runtime: "pi",
  });
  await callAgentToolOf(t, pool, "set_assignment_wake_conditions", {
    assignment: on(t.agentService, pool).id,
    events: [],
    reason: "idle",
    until: ahead(DAY),
  });
  const olderUnassigned = seedMatter("matter_00000000f101", {
    at: beforeCutoff,
  });
  const olderAssigned = seedMatter("matter_00000000f102", {
    at: beforeCutoff,
  });
  const inferredNew = seedMatter("matter_00000000f103", {
    at: afterCutoff,
    origin: "inferred",
  });
  const eligibleNew = seedMatter("matter_00000000f104", { at: afterCutoff });
  setSettings({
    agentService: {
      defaultRuntime: "pi",
      requestedWorkSince: cutoff,
      runtimes: {},
    },
  });
  openAssignment(t.agentService, pool, {
    matter: olderAssigned,
    openedBy: "owner",
    said: "Keep tracking the older assigned matter",
  });
  await wakeDue(t.agentService);
  const until = ahead(HOUR);
  await callAgentToolOf(t, pool, "set_assignment_wake_conditions", {
    events: [{ chat: "chat-req-only", [FROM_ME_KEY]: false }],
    reason: "Authorized wait on older assigned matter",
    until,
  });
  await t.end(pool);
  return {
    afterCutoff,
    eligibleNew,
    inferredNew,
    olderAssigned,
    olderUnassigned,
    until,
  };
};

const seedUnassignedWatches = (
  ids: readonly string[],
  afterCutoff: string,
  until: string
): void => {
  for (const id of ids) {
    appendMatterEvent({
      at: afterCutoff,
      by: "code",
      kind: "watch",
      matterId: id,
      watch: {
        ends: false,
        expects: "Reply or deadline recheck",
        triggers: [{ chat: `chat-${id}`, [FROM_ME_KEY]: false }],
        until,
      },
    });
  }
};

const pollAndRouteWaits = async (
  t: ReturnType<typeof setup>,
  cursorFile: string,
  chatSource: ListenedSource,
  people: Awaited<ReturnType<typeof readPeople>>
): Promise<ReturnType<typeof routeMatterWakes>> => {
  const poll = await lookForMatterWaits(clock(), {
    channels: [],
    cursorFile,
    logFile: MATTER_LOG,
    sources: [chatSource],
  });
  return routeMatterWakes(t.agentService, poll.wakes, {
    matterFile: MATTER_LOG,
    people,
  });
};

const runRequestsOnlyRecoveryScenario = async (): Promise<{
  eligibleNew: string;
  eventQueued: string[];
  hasEligibleClaim: boolean;
  hasInferredClaim: boolean;
  hasOlderClaim: boolean;
  inferredNew: string;
  olderAssigned: string;
  olderUnassigned: string;
  unleasedOnDeadline: string[];
}> => {
  const t = setup();
  t.agentService.runtimes = { pi: t.fake.runtime };
  const m = await setupRequestsOnlyMatters(t);
  seedUnassignedWatches(
    [m.olderUnassigned, m.inferredNew, m.eligibleNew],
    m.afterCutoff,
    m.until
  );
  const chatSource = stubReqOnlyChat(
    iso(clock().getTime() + TEN_MIN),
    m.eligibleNew
  );
  const cursorFile = join(t.dir, "req-only-waits.json");
  const people = await readPeople();
  advance(FIFTEEN_MIN);
  const eventRouted = await pollAndRouteWaits(
    t,
    cursorFile,
    chatSource,
    people
  );
  advance(HOUR);
  const routed = await pollAndRouteWaits(t, cursorFile, chatSource, people);
  return {
    eligibleNew: m.eligibleNew,
    eventQueued: eventRouted.queued
      .map((w): string => w.matter)
      .toSorted(byText),
    hasEligibleClaim: Boolean(
      openAssignmentOfMatter(t.agentService.db, m.eligibleNew)
    ),
    hasInferredClaim: Boolean(
      openAssignmentOfMatter(t.agentService.db, m.inferredNew)
    ),
    hasOlderClaim: Boolean(
      openAssignmentOfMatter(t.agentService.db, m.olderUnassigned)
    ),
    inferredNew: m.inferredNew,
    olderAssigned: m.olderAssigned,
    olderUnassigned: m.olderUnassigned,
    unleasedOnDeadline: routed.unleased
      .map((w): string => w.matter)
      .toSorted(byText),
  };
};

describe("contracts: wait bounds, cancellation, and requests-only reclaim vs assigned workers", () => {
  it("enforces 5m-365d wait bounds (including a month-long wait), refuses unsupported sources while preserving prior wait, and isolates cancelled sibling waits", async (): Promise<void> => {
    cleanupCase();
    const r = await runWaitBoundsScenario();
    expect(r.ok30.isError).toBe(false);
    expect(r.tooSoon.isError).toBe(true);
    expect(r.tooSoon.text).toContain("5 minutes to 365 days");
    expect(r.tooFar.isError).toBe(true);
    expect(r.unsupported.isError).toBe(true);
    expect(r.storedUntil).toBe(r.thirtyDays);
    expect(r.ok5m.isError).toBe(false);
    expect(r.ok365d.isError).toBe(false);
    expect(r.cancelled.isError).toBe(false);
    expect(r.activeKeys).toStrictEqual(["wait-max", "wait-supplier"]);
  });

  it("in requests-only mode, excludes unassigned older and inferred Matters from reclaim, wakes still-assigned workers, and reclaims eligible new Matters once", async (): Promise<void> => {
    cleanupCase();
    const r = await runRequestsOnlyRecoveryScenario();
    expect(r.eventQueued).toStrictEqual([r.olderAssigned, r.eligibleNew]);
    expect(r.unleasedOnDeadline).toStrictEqual([
      r.olderUnassigned,
      r.inferredNew,
    ]);
    expect(r.hasOlderClaim).toBe(false);
    expect(r.hasInferredClaim).toBe(false);
    expect(r.hasEligibleClaim).toBe(true);
  });
});

const wakeOnMatterDeadline = async (
  t: ReturnType<typeof setup>,
  cursorFile: string
): Promise<void> => {
  advance(HOUR + MIN);
  const due = await lookForMatterWaits(clock(), {
    channels: [],
    cursorFile,
    logFile: MATTER_LOG,
    sources: [],
  });
  routeMatterWakes(t.agentService, due.wakes, { matterFile: MATTER_LOG });
  await wakeDue(t.agentService);
};

const startWarmWorkerWithNote = async (
  t: ReturnType<typeof setup>
): Promise<{
  firstSession: string;
  savedDigest: string | undefined;
  worker: string;
}> => {
  const matterId = seedMatter("matter_00000000e201", {
    body: "Saved before rules update.",
  });
  const worker = register(t.agentService, {
    brief: "Warm session recovery worker",
    folder: t.dir,
    matter: matterId,
    runtime: "fake",
  });
  await wakeDue(t.agentService);
  const firstSession = agentOf(t.agentService.db, worker)?.session ?? "";
  const savedDigest = sessionRulesDigestOf(
    t.agentService.db,
    worker,
    firstSession
  );
  await callAgentToolOf(t, worker, "replace_matter_work_notes", {
    text: "Durable note before warm-session rotation.",
  });
  await callAgentToolOf(t, worker, "set_assignment_wake_conditions", {
    events: [],
    reason: "First check",
    until: ahead(HOUR),
  });
  await t.end(worker);
  return { firstSession, savedDigest, worker };
};

const runWarmSessionRotation = async (
  staleState: "missing" | "obsolete"
): Promise<{
  firstSession: string;
  freshMessage: string;
  resumedSession: string;
  rotatedDigest: string | undefined;
  rotatedSession: string;
  savedDigest: string | undefined;
  stopped: string[];
}> => {
  const t = setup();
  const { firstSession, savedDigest, worker } =
    await startWarmWorkerWithNote(t);
  const cursorFile = join(t.dir, `warm-${staleState}.json`);
  await wakeOnMatterDeadline(t, cursorFile);
  const resumedSession = agentOf(t.agentService.db, worker)?.session ?? "";
  await callAgentToolOf(t, worker, "set_assignment_wake_conditions", {
    events: [],
    reason: "Second check",
    until: ahead(HOUR),
  });
  await t.end(worker);

  seeding(t.agentService.db).run(
    "update session set rules_digest = nullif(?, 'missing') where agent_id = ? and ref = ?",
    [staleState, worker, firstSession]
  );
  await wakeOnMatterDeadline(t, cursorFile);
  const rotatedSession = agentOf(t.agentService.db, worker)?.session ?? "";
  const rotatedDigest = sessionRulesDigestOf(
    t.agentService.db,
    worker,
    rotatedSession
  );
  const freshMessage = t.fake.said.at(-1)?.message ?? "";
  await t.end(worker);
  return {
    firstSession,
    freshMessage,
    resumedSession,
    rotatedDigest,
    rotatedSession,
    savedDigest,
    stopped: [...t.fake.stopped],
  };
};

describe("contracts: worker warm-session rules recovery", () => {
  it.each(["obsolete", "missing"] as const)(
    "starts a fresh worker session with preserved Matter state when rules_digest is %s, and resumes warm when current",
    async (staleState): Promise<void> => {
      cleanupCase();
      const r = await runWarmSessionRotation(staleState);
      expect(r.firstSession).not.toBe("");
      expect(r.savedDigest).toBeTruthy();
      expect(r.resumedSession).toBe(r.firstSession);
      expect(r.rotatedSession).not.toBe(r.firstSession);
      expect(r.stopped).toContain(r.firstSession);
      expect(r.rotatedDigest).toBe(r.savedDigest);
      expect(r.freshMessage).toContain(
        "Durable note before warm-session rotation."
      );
    }
  );
});
