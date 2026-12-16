import { describe, expect, it, onTestFinished, setSystemTime } from "bun:test";
import { rm } from "node:fs/promises";
import { dirname } from "node:path";
import {
  assignmentOf,
  openAssignmentOfMatter,
  openTurn,
} from "../agent-service-reads/agent-service-read";
import { quietLineOf } from "../agent-service-reads/thread-reads";
import { clock, DAY, HOUR, MIN } from "../core/clock";
import { insideDataTagOf } from "../core/data-tag";
import { AGENT_SERVICE_ID } from "../core/life-names";
import { AGENT_SERVICE_STORE } from "../core/paths";
import { setSettings } from "../core/settings";
import { ASK_TOLD } from "../events/events";
import {
  readAgentsOnMatter,
  readRegisteredAgents,
} from "../host/agents/registered-agents";
import { ask } from "../host/owner-requests/asks";
import { appendMatterEvent } from "../memory/matters/matter-writer";
import { answerSubmittedRequest } from "../memory/owner-requests/answer-submitted-request";
import { recordDelivered } from "../memory/owner-requests/owner-request-delivery";
import { askRevision } from "../memory/owner-requests/owner-request-revision";
import { submitOwnerRequest } from "../memory/owner-requests/submit-owner-request";
import { agentQuestionsNow } from "../memory/owner-requests/submitted-requests";
import { readPeople } from "../memory/people/read-people";
import { LEDGER, MATTER_LOG } from "../memory/store/memory-paths";
import {
  endTurnsCutByRestart,
  reconcileAgentService,
} from "./agent-turns/recover-agent-turns";
import { readAgentTurnContext } from "./assignments/agent-packet";
import { openAssignment, register } from "./assignments/assignment-writes";
import { openEntry } from "./main-session/thread-entries";
import { pollAnswers } from "./owner-requests/answer-poll";
import { checkPendingOwnerRequests } from "./owner-requests/gate";
import { openAgentServiceStore } from "./store/agent-service-writes";
import {
  advance,
  ahead,
  askedOf,
  callAgentToolOf,
  listAgentTools,
  on,
  seeding,
  setup,
} from "./test-support/test-agent-service";
import { wakeDue } from "./wakes/wake-due";

const DATA_PREFIX_LEN = 5;
const HOLD_HOURS = 3;
const CARD_DAYS = 2;
const THREE_HOURS: number = HOLD_HOURS * HOUR;
const TWO_DAYS: number = CARD_DAYS * DAY;
const ASSIGNMENT_ID_KEY = "assignment_id";

interface ToolResult {
  isError: boolean;
  text: string;
  value?: Record<string, unknown>;
}

const cleanupCase = (): void => {
  onTestFinished(async (): Promise<void> => {
    setSettings({ agentService: undefined });
    setSystemTime();
    await rm(MATTER_LOG, { force: true });
    await rm(LEDGER, { force: true });
    await rm(dirname(AGENT_SERVICE_STORE), { force: true, recursive: true });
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
  const text = parsed.result?.content?.[0]?.text ?? "";
  const inner = insideDataTagOf(text);
  let value: Record<string, unknown> | undefined;
  try {
    const decoded: unknown = JSON.parse(inner);
    if (decoded !== null && typeof decoded === "object") {
      value = Object.fromEntries(Object.entries(decoded));
    }
  } catch {
    value = undefined;
  }
  return { isError: Boolean(parsed.result?.isError), text, value };
};

const seedMatter = (id: string, body?: string): string => {
  const at = clock().toISOString();
  const written = appendMatterEvent({
    at,
    body,
    by: "owner",
    goal: `Goal for ${id}`,
    kind: "opened",
    matterId: id,
    origin: "ask",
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

const submitCardViaMcp = async (
  t: ReturnType<typeof setup>,
  worker: string,
  question: string
): Promise<string> => {
  const res = parseToolJson(
    await callAgentToolOf(t, worker, "submit_request_for_owner", {
      ask: question,
      context: "Synthetic card context.",
      deadline: ahead(TWO_DAYS),
      onSilence: "wait",
      options: [
        { id: "yes", label: "Yes" },
        { id: "wait", label: "Wait" },
      ],
      question,
      recommended: "yes",
      title: "Synthetic approval",
    })
  );
  if (res.isError) {
    throw new Error(`submitCardViaMcp failed: ${res.text}`);
  }
  return String(res.value?.id ?? "");
};

const queueToldAsk = (
  t: ReturnType<typeof setup>,
  assignmentId: string,
  words: string
): string => {
  const entry = openEntry(t.agentService.db, { words });
  const asked = ask(
    { at: clock().toISOString(), quote: words, ref: `thread:${entry}` },
    { agent: AGENT_SERVICE_ID, confidence: "high", entry, to: assignmentId },
    "connector",
    "told by main"
  );
  seeding(t.agentService.db).run(
    "insert into event (assignment_id, name, event_id, payload, received_at) values (?, ?, ?, ?, ?)",
    [
      assignmentId,
      ASK_TOLD,
      asked.id,
      JSON.stringify({
        ask: asked.id,
        at: clock().toISOString(),
        by: { to: assignmentId },
      }),
      clock().toISOString(),
    ]
  );
  return asked.id;
};

const runDirectNotesCase = async (
  t: ReturnType<typeof setup>
): Promise<{
  createdState: unknown;
  directHeard: string | null | undefined;
  directQuiet: ReturnType<typeof quietLineOf>;
  directRes: ToolResult;
  matterAfterCreate: string | null | undefined;
  stillUnbound: ToolResult;
}> => {
  const worker = register(t.agentService, {
    brief: "Synthetic direct task worker",
    folder: t.dir,
    runtime: "fake",
  });
  await wakeDue(t.agentService);
  const directAsg = on(t.agentService, worker);
  const directRes = parseToolJson(
    await callAgentToolOf(t, worker, "replace_matter_work_notes", {
      doing: "Trying to save notes",
      text: "Should not report success on a direct task.",
    })
  );
  const directHeard = openTurn(t.agentService.db, worker)?.heard_at;
  const directQuiet = quietLineOf(t.agentService.db, directAsg.id);
  const words = "Track the synthetic contractor quote until Friday";
  const askId = queueToldAsk(t, directAsg.id, words);
  const created = parseToolJson(
    await callAgentToolOf(t, worker, "create_matter", {
      ask: askId,
      goal: words,
      name: "Contractor quote",
    })
  );
  const matterAfterCreate = assignmentOf(
    t.agentService.db,
    directAsg.id
  )?.matter_id;
  const stillUnbound = parseToolJson(
    await callAgentToolOf(t, worker, "replace_matter_work_notes", {
      text: "Still unbound.",
    })
  );
  await t.end(worker);
  return {
    createdState: created.value?.state,
    directHeard,
    directQuiet,
    directRes,
    matterAfterCreate,
    stillUnbound,
  };
};

const runMissingMatterNotes = async (
  t: ReturnType<typeof setup>
): Promise<{
  missingHeard: string | null | undefined;
  missingRes: ToolResult;
}> => {
  const missingWorker = register(t.agentService, {
    brief: "Worker on missing matter",
    folder: t.dir,
    matter: "matter_00000000dead",
    runtime: "fake",
  });
  await wakeDue(t.agentService);
  const missingRes = parseToolJson(
    await callAgentToolOf(t, missingWorker, "replace_matter_work_notes", {
      text: "Missing matter write.",
    })
  );
  const missingHeard = openTurn(t.agentService.db, missingWorker)?.heard_at;
  await t.end(missingWorker);
  return { missingHeard, missingRes };
};

const runBoundNotesCase = async (
  t: ReturnType<typeof setup>
): Promise<{
  boundDoing: string | undefined;
  freshPacket: string;
  isBoundHeard: boolean;
  missingHeard: string | null | undefined;
  missingRes: ToolResult;
  saved: ToolResult;
  stale: ToolResult;
  staleHeard: string | null | undefined;
}> => {
  const missing = await runMissingMatterNotes(t);
  const boundId = seedMatter("matter_00000000b101", "Initial note");
  const boundWorker = register(t.agentService, {
    brief: "Worker on bound matter",
    folder: t.dir,
    matter: boundId,
    runtime: "fake",
  });
  await wakeDue(t.agentService);
  const stale = parseToolJson(
    await callAgentToolOf(t, boundWorker, "replace_matter_work_notes", {
      expectedRevision: 0,
      text: "Stale write",
    })
  );
  const staleHeard = openTurn(t.agentService.db, boundWorker)?.heard_at;
  const saved = parseToolJson(
    await callAgentToolOf(t, boundWorker, "replace_matter_work_notes", {
      doing: "Logged quote details",
      text: "Verified quote #42 from synthetic contractor.",
    })
  );
  const isBoundHeard = Boolean(
    openTurn(t.agentService.db, boundWorker)?.heard_at
  );
  const boundDoing = quietLineOf(
    t.agentService.db,
    on(t.agentService, boundWorker).id
  )?.doing;
  await t.end(boundWorker);
  const freshPacket = await readAgentTurnContext(
    t.agentService,
    on(t.agentService, boundWorker),
    true
  );
  return {
    ...missing,
    boundDoing,
    freshPacket,
    isBoundHeard,
    saved,
    stale,
    staleHeard,
  };
};

describe("contracts: Matter notes, create_matter binding, and fresh session recovery", () => {
  it("fails specifically without marking heard on direct tasks and missing Matters, leaves create_matter unbound, and persists bound Matter notes to fresh sessions", async (): Promise<void> => {
    cleanupCase();
    const t = setup();
    const direct = await runDirectNotesCase(t);
    expect(direct.directRes.isError).toBe(true);
    expect(direct.directRes.text).toContain("no Matter");
    expect(direct.directHeard).toBeFalsy();
    expect(direct.directQuiet).toBeUndefined();
    expect(direct.createdState).toBe("opened");
    expect(direct.matterAfterCreate).toBeFalsy();
    expect(direct.stillUnbound.isError).toBe(true);

    const bound = await runBoundNotesCase(t);
    expect(bound.missingRes.isError).toBe(true);
    expect(bound.missingRes.text).toContain("matter_00000000dead");
    expect(bound.missingHeard).toBeFalsy();
    expect(bound.stale.isError).toBe(true);
    expect(bound.staleHeard).toBeFalsy();
    expect(bound.saved.isError).toBe(false);
    expect(bound.isBoundHeard).toBe(true);
    expect(bound.boundDoing).toBe("Logged quote details");
    expect(bound.freshPacket).toContain(
      "Verified quote #42 from synthetic contractor."
    );
  });
});

interface HandoffCalls {
  firstHandoff: ToolResult;
  readAsgDesc: string;
  readGuessed: ToolResult;
  readVerified: ToolResult;
  refusedBadAgent: ToolResult;
  refusedBadAsg: ToolResult;
  retryHandoff: ToolResult;
}

const callMainToolsInTurn = async (
  t: ReturnType<typeof setup>,
  mainId: string,
  worker: string,
  asgA: string
): Promise<HandoffCalls> => {
  const prompt = "Check on contractor quote A please";
  const tools = await listAgentTools(t.agentService, mainId);
  const readAsgDesc =
    tools.find((x): boolean => x.name === "read_assignment")?.description ?? "";
  const refusedBadAgent = parseToolJson(
    await callAgentToolOf(t, mainId, "forward_owner_ask_to_agent", {
      agent: "agt_nonexistent",
      said: prompt,
    })
  );
  const refusedBadAsg = parseToolJson(
    await callAgentToolOf(t, mainId, "forward_owner_ask_to_agent", {
      agent: worker,
      said: prompt,
      to: "asg_not_real",
    })
  );
  const firstHandoff = parseToolJson(
    await callAgentToolOf(t, mainId, "forward_owner_ask_to_agent", {
      agent: worker,
      kind: "lookup",
      said: prompt,
      to: asgA,
    })
  );
  const retryHandoff = parseToolJson(
    await callAgentToolOf(t, mainId, "forward_owner_ask_to_agent", {
      agent: worker,
      kind: "lookup",
      said: prompt,
      to: asgA,
    })
  );
  const readVerified = parseToolJson(
    await callAgentToolOf(t, mainId, "read_assignment", {
      [ASSIGNMENT_ID_KEY]: String(firstHandoff.value?.assignment ?? ""),
    })
  );
  const readGuessed = parseToolJson(
    await callAgentToolOf(t, mainId, "read_assignment", {
      [ASSIGNMENT_ID_KEY]: "asg_guessed",
    })
  );
  return {
    firstHandoff,
    readAsgDesc,
    readGuessed,
    readVerified,
    refusedBadAgent,
    refusedBadAsg,
    retryHandoff,
  };
};

const runMainHandoffCalls = async (
  t: ReturnType<typeof setup>,
  worker: string,
  asgA: string
): Promise<HandoffCalls> => {
  let result: HandoffCalls | undefined;
  await askedOf(
    t,
    "Check on contractor quote A please",
    async (ref: string): Promise<void> => {
      const mainId =
        t.agentService.db
          .query<{ id: string }, []>(
            "select id from agent where role = 'main' limit 1"
          )
          .get()?.id ?? "";
      result = await callMainToolsInTurn(t, mainId, worker, asgA);
      t.fake.hear(ref, { kind: "words", text: "Handed to the worker." });
    }
  );
  if (result === undefined) {
    throw new Error("main handoff calls did not run");
  }
  return result;
};

const setupDefaultStoreService = async (): Promise<
  ReturnType<typeof setup>
> => {
  await rm(dirname(AGENT_SERVICE_STORE), { force: true, recursive: true });
  const t = setup();
  t.agentService.db.close();
  const db = openAgentServiceStore(AGENT_SERVICE_STORE);
  return {
    ...t,
    agentService: {
      ...t.agentService,
      db,
      runtimes: { fake: t.fake.runtime, pi: t.fake.runtime },
    },
  };
};

describe("contracts: handoff receipts, assignment IDs, and multi-assignment isolation", () => {
  it("reports refused handoffs, deduplicates retries, omits assignment IDs in listings, and verifies read_assignment only via verified IDs", async (): Promise<void> => {
    cleanupCase();
    const t = await setupDefaultStoreService();
    setSettings({ agentService: { runtimes: {} } });
    const matterA = seedMatter("matter_00000000c101");
    const matterB = seedMatter("matter_00000000c102");
    const worker = register(t.agentService, {
      brief: "Multi-assignment synthetic worker",
      folder: t.dir,
      matter: matterA,
      runtime: "fake",
    });
    const asgA = on(t.agentService, worker).id;
    const asgB = openAssignment(t.agentService, worker, {
      matter: matterB,
      openedBy: "owner",
    });

    const listedWorker = (await readRegisteredAgents()).agents.find(
      (a): boolean => a.id === worker
    );
    const matterAgents = readAgentsOnMatter(matterA, await readPeople());
    const calls = await runMainHandoffCalls(t, worker, asgA);
    const bHanded = t.agentService.db
      .query<{ n: number }, [string]>(
        "select count(*) as n from handed_work where assignment_id = ?"
      )
      .get(asgB)?.n;

    expect(
      listedWorker !== undefined && Object.hasOwn(listedWorker, "assignment")
    ).toBe(false);
    expect(
      matterAgents[0] !== undefined &&
        Object.hasOwn(matterAgents[0], "assignment")
    ).toBe(false);
    expect(calls.refusedBadAgent.isError).toBe(true);
    expect(calls.refusedBadAsg.isError).toBe(true);
    expect(calls.firstHandoff.value).toMatchObject({
      agent: worker,
      assignment: asgA,
      kind: "lookup",
      state: "handed",
    });
    expect(calls.retryHandoff.value?.ask).toBe(calls.firstHandoff.value?.ask);
    expect(calls.readVerified.value?.matter).toBe(matterA);
    expect(calls.readGuessed.isError).toBe(true);
    expect(bHanded).toBe(0);
    expect(calls.readAsgDesc).toContain("omit assignment IDs");
  });
});

const runDirectAndHeldFinish = async (
  t: ReturnType<typeof setup>
): Promise<{
  directState: string | undefined;
  heldState: string | undefined;
}> => {
  const directWorker = register(t.agentService, {
    brief: "Direct task with card",
    folder: t.dir,
    runtime: "fake",
  });
  await wakeDue(t.agentService);
  const directCard = await submitCardViaMcp(t, directWorker, "Direct task?");
  recordDelivered(directCard, { rules: ["ok"], verdict: "deliver" });
  await callAgentToolOf(t, directWorker, "finish_assignment", {
    outcome: "Done direct task",
  });
  await t.end(directWorker);

  const heldMatter = seedMatter("matter_00000000d101");
  const heldWorker = register(t.agentService, {
    brief: "Held card worker",
    folder: t.dir,
    matter: heldMatter,
    runtime: "fake",
  });
  await wakeDue(t.agentService);
  const heldCard = await submitCardViaMcp(t, heldWorker, "Held question?");
  recordDelivered(heldCard, {
    rules: ["bad moment"],
    until: ahead(THREE_HOURS),
    verdict: "hold",
  });
  await callAgentToolOf(t, heldWorker, "finish_assignment", {
    outcome: "Finished while held",
  });
  await t.end(heldWorker);
  const all = agentQuestionsNow();
  return {
    directState: all.find((d): boolean => d.id === directCard)?.state,
    heldState: all.find((d): boolean => d.id === heldCard)?.state,
  };
};

const submitDeliveredDraftForMatter = async (
  standingPool: string,
  revAsg: string,
  matter: string
): Promise<string> => {
  const { id } = await submitOwnerRequest(
    AGENT_SERVICE_ID,
    {
      agent: standingPool,
      ask: "Send synthetic draft?",
      context: "Synthetic draft card context.",
      deadline: ahead(TWO_DAYS),
      draft: {
        channel: "whatsapp",
        text: "Hi, confirming Friday at noon.",
        to: "Synthetic Supplier",
      },
      options: [
        { id: "send", label: "Send", outgoing: true },
        { id: "skip", label: "Skip" },
      ],
      question: "Send synthetic draft?",
      recommended: "send",
      subject: matter,
      title: "Synthetic draft",
    },
    undefined,
    () =>
      Promise.resolve({
        channel: "whatsapp" as const,
        chat: "chat-rev-test@g.us",
        text: "Hi, confirming Friday at noon.",
        to: "Synthetic Supplier",
      }),
    {
      claim: (
        _on: string | undefined,
        _matter: string | undefined,
        _id: string,
        _merging: string | undefined,
        write: (stamps: { assignment: string }) => void
      ): void => {
        write({ assignment: revAsg });
      },
      prefer: matter,
    }
  );
  recordDelivered(id, { rules: ["ok"], verdict: "deliver" });
  return id;
};

const runRevisionReclaim = async (
  t: ReturnType<typeof setup>,
  standingPool: string,
  prevAssignmentId: string | undefined
): Promise<string | undefined> => {
  const revisionMatter = seedMatter("matter_00000000d104");
  const revAsg = openAssignment(t.agentService, standingPool, {
    matter: revisionMatter,
    openedBy: "owner",
  });
  await callAgentToolOf(t, standingPool, "finish_assignment", {
    assignment: prevAssignmentId,
    outcome: "Handled answer",
  });
  await wakeDue(t.agentService);
  const revCard = await submitDeliveredDraftForMatter(
    standingPool,
    revAsg,
    revisionMatter
  );
  await callAgentToolOf(t, standingPool, "finish_assignment", {
    outcome: "Released while delivered draft waits",
  });
  await t.end(standingPool);
  pollAnswers(t.agentService);
  advance(MIN);
  askRevision(revCard, "Make it shorter");
  advance(MIN);
  pollAnswers(t.agentService);
  return openAssignmentOfMatter(t.agentService.db, revisionMatter)?.agent_id;
};

const runDeliveredReclaim = async (
  t: ReturnType<typeof setup>
): Promise<{
  deliveredAfterRestart: string | undefined;
  reclaimedAgent: string | undefined;
  revReclaimedAgent: string | undefined;
  standingPool: string;
}> => {
  const deliveredMatter = seedMatter("matter_00000000d102");
  const standingPool = register(t.agentService, {
    brief: "Standing worker pool",
    folder: t.dir,
    runtime: "fake",
  });
  openAssignment(t.agentService, standingPool, {
    matter: deliveredMatter,
    openedBy: "owner",
  });
  await callAgentToolOf(t, standingPool, "set_assignment_wake_conditions", {
    assignment: on(t.agentService, standingPool).id,
    events: [],
    reason: "idle pool",
    until: ahead(DAY),
  });
  await wakeDue(t.agentService);
  const deliveredCard = await submitCardViaMcp(
    t,
    standingPool,
    "Approve synthetic quote?"
  );
  recordDelivered(deliveredCard, { rules: ["ok"], verdict: "deliver" });
  await callAgentToolOf(t, standingPool, "finish_assignment", {
    outcome: "Awaiting owner answer on delivered card",
  });
  await t.end(standingPool);
  endTurnsCutByRestart(t.agentService);
  await reconcileAgentService(t.agentService);
  const deliveredAfterRestart = agentQuestionsNow().find(
    (d): boolean => d.id === deliveredCard
  )?.state;
  pollAnswers(t.agentService);
  advance(MIN);
  await answerSubmittedRequest(deliveredCard, ["yes"]);
  advance(MIN);
  pollAnswers(t.agentService);
  const reclaimed = openAssignmentOfMatter(t.agentService.db, deliveredMatter);
  const revReclaimedAgent = await runRevisionReclaim(
    t,
    standingPool,
    reclaimed?.id
  );
  return {
    deliveredAfterRestart,
    reclaimedAgent: reclaimed?.agent_id,
    revReclaimedAgent,
    standingPool,
  };
};

describe("contracts: cards, delivery verdicts, restart recovery, and finish_assignment", () => {
  it("withdraws held Matter cards and direct-task cards on finish, preserves delivered Matter cards across restart, and reclaims a worker on answer or revision", async (): Promise<void> => {
    cleanupCase();
    const t = setup();
    const fin = await runDirectAndHeldFinish(t);
    const rec = await runDeliveredReclaim(t);
    expect(fin.directState).toBe("withdrawn");
    expect(fin.heldState).toBe("withdrawn");
    expect(rec.deliveredAfterRestart).toBe("open");
    expect(rec.reclaimedAgent).toBe(rec.standingPool);
    expect(rec.revReclaimedAgent).toBe(rec.standingPool);
  });

  it("keeps a sent-back card reachable across restart while the assignment waits explicitly", async (): Promise<void> => {
    cleanupCase();
    const t = setup();
    const matterId = seedMatter("matter_00000000d103");
    const worker = register(t.agentService, {
      brief: "Sent-back card worker",
      folder: t.dir,
      matter: matterId,
      runtime: "fake",
    });
    await wakeDue(t.agentService);
    const cardId = await submitCardViaMcp(t, worker, "Send back question?");
    await callAgentToolOf(t, worker, "set_assignment_wake_conditions", {
      events: [],
      reason: "Wait for card delivery or owner answer",
      until: ahead(HOUR),
    });
    await t.end(worker);
    recordDelivered(cardId, {
      note: "Needs more context",
      rules: ["missing detail"],
      verdict: "send_back",
    });
    endTurnsCutByRestart(t.agentService);
    await reconcileAgentService(t.agentService);
    await checkPendingOwnerRequests(t.agentService);
    const sentBack = t.agentService.db
      .query<{ name: string }, [string]>(
        "select name from event where assignment_id = ? and name = 'requestForOwner.sent_back'"
      )
      .all(on(t.agentService, worker).id);
    expect(sentBack).toHaveLength(1);
  });
});
