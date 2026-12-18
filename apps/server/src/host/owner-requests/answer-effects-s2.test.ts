import {
  afterEach,
  beforeEach,
  expect,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { rmSync } from "node:fs";
import { DAY, HOUR } from "../../core/clock";
import { appendJsonl } from "../../core/jsonl";
import { readCorrections } from "../../memory/corrections/corrections";
import { deliveriesFileOf } from "../../memory/matters/matter-delivery";
import { readMatterById } from "../../memory/matters/matter-index-reads";
import { appendMatterEvent } from "../../memory/matters/matter-writer";
import { answerRequestForOwner } from "../../memory/owner-requests/answer-owner-request";
import { laterUntilOf } from "../../memory/owner-requests/defer-owner-request";
import {
  cardVersionOf,
  STALE_OWNER_REQUEST,
} from "../../memory/owner-requests/owner-request-version";
import { LIFE_OWNER_REQUESTS } from "../../memory/owner-requests/requests-for-owner";
import { submitOwnerRequest } from "../../memory/owner-requests/submit-owner-request";
import { OWNER_REQUESTS } from "../../memory/owner-requests/submitted-request-events";
import { readAll } from "../../memory/owner-requests/submitted-request-state";
import {
  CORRECTIONS,
  LEDGER,
  MATTER_LOG,
} from "../../memory/store/memory-paths";
import { LedgerEntry } from "../../records/ledger-entry";
import { action } from "../../test-data/record-fixtures";
import { seedMatterEvents } from "../../test-data/test-matters";
import { answerWithResult } from "./answer-result";
import { readPendingOwnerRequests } from "./inbox";
import { readSubmittedRequestVersion } from "./read-submitted-request-version";

// Consumer-level tests for vertical 1 S2:
// 1. Closure effects (step, linked to-dos, matter outcome) exposed on the wire before the tap and bound into cardVersion.
// 2. "Not yet" as its own effect (keeps step open and due date untouched, distinct from matter deferral/snooze).
// 3. Return times persisted per answer, never after a known future deadline, never fabricated on the wire.

const NOW = new Date("2026-12-18T10:00:00.000Z");

const clean = () => {
  setSystemTime();
  rmSync(CORRECTIONS, { force: true });
  rmSync(OWNER_REQUESTS, { force: true });
  rmSync(MATTER_LOG, { force: true });
  rmSync(`${MATTER_LOG}.sqlite`, { force: true });
  rmSync(LEDGER, { force: true });
  rmSync(deliveriesFileOf(MATTER_LOG), { force: true });
};

beforeEach(() => {
  clean();
  setSystemTime(NOW);
});
afterEach(clean);

const call = (
  ref: string,
  answer: Parameters<typeof answerWithResult>[1],
  answerKey?: string
) =>
  answerWithResult(ref, answer, {
    ...(answerKey === undefined ? {} : { answerKey }),
    isHisPhone: true,
    reader: { clientId: "phone", kind: "app" as const },
    report: () => undefined,
  });

const readInboxCards = async () => {
  const res = await readPendingOwnerRequests(20, { his: true });
  if ("unchanged" in res) {
    throw new Error("expected full inbox response");
  }
  return res.requestsForOwner;
};

test("S2 closure on wire + cardVersion binding: stale replay rejected when linked to-dos or matter outcome change", async () => {
  const matterId = "matter_200000000001";
  const todo1 = "entry_200000000001";
  const todo2 = "entry_200000000002";

  appendJsonl(LEDGER, LedgerEntry, [
    action({
      after: { list: "Home", title: "Pay Garage Lenoir" },
      at: "2026-12-18T09:00:00.000Z",
      id: todo1,
      target: "reminder:g01",
    }),
  ]);
  seedMatterEvents([
    {
      at: "2026-12-18T09:00:00.000Z",
      deadline: "2026-12-18T18:00:00.000Z",
      goal: "Pay the clutch repair",
      id: matterId,
      matterKey: matterId,
      primary: { at: "2026-12-18T09:00:00.000Z", ref: todo1 },
      steps: [{ kind: "todo_item", ref: todo1, text: "Pay Garage Lenoir" }],
      title: "Clutch repair",
    },
  ]);

  const refsSpy = spyOn(
    await import("../../memory/reads/find-refs"),
    "readRequestRefsProblem"
  ).mockResolvedValue(undefined);
  const tickSpy = spyOn(
    await import("../acts/change-todo-item"),
    "changeMatterTodoItems"
  ).mockResolvedValue([]);

  try {
    const { id } = await submitOwnerRequest("planner", {
      ask: "Close the clutch repair?",
      askAgainAt: "2026-12-18T16:00:00.000Z",
      context: `Garage confirmed receipt for [Pay Garage Lenoir](life:${todo1}).`,
      deadline: "2026-12-18T18:00:00.000Z",
      onSilence: null,
      options: [
        { ends: "matter", id: "done", label: "Done" },
        { id: "keep", label: "Keep open" },
      ],
      question: "Did you pay Garage Lenoir?",
      recommended: "done",
      subject: todo1,
      title: "Clutch repair",
    });

    // 1. Pre-tap wire exposes `closes` (step, linked to-dos, matter outcome) and `askAgainAt`.
    const cardV1 = (await readInboxCards()).find((c) => c.ref === id);
    expect(cardV1).toBeDefined();
    expect(cardV1?.askAgainAt).toBe("2026-12-18T16:00:00.000Z");
    expect(cardV1?.options.find((o) => o.id === "done")?.closes).toEqual({
      action: "done",
      matter: { id: matterId, name: "Clutch repair" },
      matterOutcome: "closes_matter",
      remainingSteps: 0,
      steps: [{ kind: "todo_item", ref: todo1, text: "Pay Garage Lenoir" }],
      todoItems: [{ ref: todo1, text: "Pay Garage Lenoir" }],
    });

    // `readSubmittedRequestVersion` matches `readPendingOwnerRequests`'s `cardVersion`.
    const stored = readAll().get(id);
    expect(stored).toBeDefined();
    expect(await readSubmittedRequestVersion(stored!)).toBe(
      cardV1!.cardVersion
    );

    // 2. A second linked to-do item appears on the matter before his tap lands -> `closes` and `cardVersion` change.
    appendJsonl(LEDGER, LedgerEntry, [
      action({
        after: { list: "Home", title: "Pick up car" },
        at: "2026-12-18T09:30:00.000Z",
        id: todo2,
        target: "reminder:g02",
      }),
    ]);
    appendMatterEvent({
      at: "2026-12-18T09:31:00.000Z",
      by: "owner",
      kind: "step",
      matterId,
      owes: "owner",
      refs: [{ at: "2026-12-18T09:30:00.000Z", ref: todo2 }],
      stepKind: "todo_item",
      text: "Pick up car",
    });

    const cardV2 = (await readInboxCards()).find((c) => c.ref === id);
    expect(cardV2?.cardVersion).not.toBe(cardV1?.cardVersion);
    expect(cardV2?.options.find((o) => o.id === "done")?.closes).toEqual({
      action: "done",
      matter: { id: matterId, name: "Clutch repair" },
      matterOutcome: "closes_matter",
      remainingSteps: 0,
      steps: [
        { kind: "todo_item", ref: todo1, text: "Pay Garage Lenoir" },
        { kind: "todo_item", ref: todo2, text: "Pick up car" },
      ],
      todoItems: [
        { ref: todo1, text: "Pay Garage Lenoir" },
        { ref: todo2, text: "Pick up car" },
      ],
    });

    // 3. Replaying with stale V1 cardVersion is rejected with zero side effects.
    await expect(
      call(
        id,
        { cardVersion: cardV1!.cardVersion, options: ["done"] },
        "tap-stale"
      )
    ).rejects.toThrow(STALE_OWNER_REQUEST);
    expect(tickSpy).not.toHaveBeenCalled();
    expect(readCorrections()).toEqual([]);

    // 4. Answering with the fresh V2 cardVersion succeeds and closes both linked to-dos.
    const res = await call(
      id,
      { cardVersion: cardV2!.cardVersion, options: ["done"] },
      "tap-fresh"
    );
    expect(res).toMatchObject({
      changed: { ended: {}, requestForOwner: id, state: "answered" },
    });
    expect(tickSpy).toHaveBeenCalledWith(
      [todo1, todo2],
      expect.any(String),
      "done",
      expect.any(Function)
    );
  } finally {
    refsSpy.mockRestore();
    tickSpy.mockRestore();
  }
});

test("S2 your move card through readPendingOwnerRequests: exposes closes + askAgainAt, rejects stale replay when matter outcome flips, Not yet keeps step open and due date untouched", async () => {
  const matterId = "matter_200000000004";
  const todo1 = "entry_200000000004";
  const todo2 = "entry_200000000005";
  const due = "2026-12-18";
  const askAgainAt = "2026-12-18T16:00:00.000Z";

  appendJsonl(LEDGER, LedgerEntry, [
    action({
      after: { due, list: "Home", title: "Pay Banque Nova arrears" },
      at: "2026-12-18T09:12:00.000Z",
      id: todo1,
      target: "reminder:b01",
    }),
  ]);
  seedMatterEvents([
    {
      askAgainAt,
      at: "2026-12-18T09:12:00.000Z",
      deadline: "2026-12-18T18:00:00.000Z",
      goal: "Pay Banque Nova arrears",
      id: matterId,
      matterKey: matterId,
      primary: { at: "2026-12-18T09:12:00.000Z", ref: todo1 },
      steps: [
        {
          askAgainAt,
          due,
          kind: "todo_item",
          ref: todo1,
          text: "Pay Banque Nova arrears",
        },
      ],
      title: "Banque Nova arrears",
    },
  ]);

  const v1 = (await readInboxCards()).find(
    (c) => c.ref === `move:${matterId}/${todo1}`
  );
  expect(v1).toBeDefined();
  expect(v1?.askAgainAt).toBe(askAgainAt);
  expect(v1?.options.find((o) => o.id === "not-yet")).toMatchObject({
    askAgainAt,
    id: "not-yet",
    label: "Not yet",
    role: "not-yet",
  });
  // Single open step -> Done closes the whole matter and its to-do; Drop drops it.
  expect(v1?.options.find((o) => o.id === "done")?.closes).toEqual({
    action: "done",
    matter: { id: matterId, name: "Banque Nova arrears" },
    matterOutcome: "closes_matter",
    remainingSteps: 0,
    steps: [{ kind: "todo_item", ref: todo1, text: "Pay Banque Nova arrears" }],
    todoItems: [{ ref: todo1, text: "Pay Banque Nova arrears" }],
  });
  expect(v1?.options.find((o) => o.id === "drop")?.closes?.action).toBe("drop");

  // Add a second open step -> Done now keeps the matter open (matterOutcome flips!) and cardVersion rotates.
  appendJsonl(LEDGER, LedgerEntry, [
    action({
      after: { list: "Home", title: "Send payment receipt" },
      at: "2026-12-18T09:20:00.000Z",
      id: todo2,
      target: "reminder:b02",
    }),
  ]);
  appendMatterEvent({
    at: "2026-12-18T09:21:00.000Z",
    by: "owner",
    kind: "step",
    matterId,
    owes: "owner",
    refs: [{ at: "2026-12-18T09:20:00.000Z", ref: todo2 }],
    stepKind: "todo_item",
    text: "Send payment receipt",
  });

  const v2 = (await readInboxCards()).find(
    (c) => c.ref === `move:${matterId}/${todo1}`
  );
  expect(v2?.cardVersion).not.toBe(v1?.cardVersion);
  expect(v2?.options.find((o) => o.id === "done")?.closes).toEqual({
    action: "done",
    matter: { id: matterId, name: "Banque Nova arrears" },
    matterOutcome: "keeps_matter_open",
    remainingSteps: 1,
    steps: [{ kind: "todo_item", ref: todo1, text: "Pay Banque Nova arrears" }],
    todoItems: [{ ref: todo1, text: "Pay Banque Nova arrears" }],
  });

  // Stale V1 replay for `not-yet` or `done` is rejected with zero side effects.
  await expect(
    call(v1!.ref, { cardVersion: v1!.cardVersion, options: ["not-yet"] })
  ).rejects.toThrow(STALE_OWNER_REQUEST);
  expect(readCorrections()).toEqual([]);

  // Fresh V2 `not-yet` persists `step-not-yet` with `askAgainAt`, keeps step + matter open and due date untouched.
  const res = await call(v2!.ref, {
    cardVersion: v2!.cardVersion,
    options: ["not-yet"],
  });
  expect(res).toMatchObject({
    changed: {
      answer: "not-yet",
      matter: { id: matterId },
      step: todo1,
      until: askAgainAt,
    },
    kind: "your move",
  });
  const after = readMatterById(matterId);
  expect(after?.lifecycle).toBe("open");
  expect(after?.deferredAt).toBeUndefined();
  expect(after?.snoozedUntil).toBeUndefined();
  expect(after?.deadline).toBe("2026-12-18T18:00:00.000Z");
  expect(after?.steps.find((s) => s.refs[0]?.ref === todo1)?.due).toBe(due);
  expect(laterUntilOf(v2!.ref)).toBe(askAgainAt);
});

test("S2 return time validation: refuses askAgainAt after deadline, allows future return time on overdue ending card", async () => {
  const matterId = "matter_200000000002";
  const deadline = "2026-12-18T18:00:00.000Z";
  const askAgainAt = "2026-12-18T16:00:00.000Z";

  seedMatterEvents([
    {
      askAgainAt,
      at: "2026-12-18T09:12:00.000Z",
      deadline,
      goal: "Pay Banque Nova arrears",
      id: matterId,
      matterKey: matterId,
      primary: {
        at: "2026-12-18T09:12:00.000Z",
        quote: "Dernier avis avant saisie. Réglez avant 18h.",
        ref: "msg:sms|s1",
      },
      title: "Banque Nova arrears",
    },
  ]);

  expect(readMatterById(matterId)?.askAgainAt).toBe(askAgainAt);
  const revisedAskAgainAt = "2026-12-18T15:30:00.000Z";
  appendMatterEvent({
    askAgainAt: revisedAskAgainAt,
    at: "2026-12-18T09:15:00.000Z",
    by: "owner",
    kind: "revised",
    matterId,
    refs: [],
  });
  expect(readMatterById(matterId)?.askAgainAt).toBe(revisedAskAgainAt);

  // `submitOwnerRequest` refuses `askAgainAt` at or after `deadline`, and in the past.
  await expect(
    submitOwnerRequest("planner", {
      ask: "Pay bailiff?",
      askAgainAt: "2026-12-18T18:00:00.000Z",
      context: "Due today by 18:00.",
      deadline: "2026-12-18T18:00:00.000Z",
      onSilence: null,
      options: [
        { id: "done", label: "Done" },
        { id: "drop", label: "Drop" },
      ],
      question: "Did you pay the bailiff?",
      recommended: "done",
      title: "Banque Nova arrears",
    })
  ).rejects.toThrow("`askAgainAt` must be before the deadline");

  await expect(
    submitOwnerRequest("planner", {
      ask: "Pay bailiff?",
      askAgainAt: "2026-12-18T09:00:00.000Z",
      context: "Due today by 18:00.",
      deadline: "2026-12-18T18:00:00.000Z",
      onSilence: null,
      options: [
        { id: "done", label: "Done" },
        { id: "drop", label: "Drop" },
      ],
      question: "Did you pay the bailiff?",
      recommended: "done",
      title: "Banque Nova arrears",
    })
  ).rejects.toThrow("`askAgainAt` must be in the future");

  // Overdue ending card: future return time IS allowed, reopens matter, keeps deadline intact.
  const overdueId = "matter_200000000003";
  seedMatterEvents([
    {
      askAgainAt: "2026-12-19T09:00:00.000Z",
      at: "2026-12-10T09:00:00.000Z",
      closingRefs: [{ at: "2026-12-17T09:00:00.000Z", ref: "msg:whatsapp|w2" }],
      deadline: "2026-12-12T23:59:59.000Z",
      goal: "Pay clutch repair",
      id: overdueId,
      matterKey: overdueId,
      primary: {
        at: "2026-12-10T09:00:00.000Z",
        quote: "Due 12 Dec",
        ref: "msg:whatsapp|w1",
      },
      title: "Clutch repair",
    },
  ]);

  const endingBase = {
    about: [],
    askAgainAt: "2026-12-19T09:00:00.000Z",
    asker: "life",
    at: "2026-12-17T10:00:00.000Z",
    clips: [],
    confirm: [],
    context: LIFE_OWNER_REQUESTS.ending.context,
    deadline: "2026-12-12T23:59:59.000Z",
    draft: null,
    goal: null,
    group: "ending" as const,
    kind: "ending" as const,
    lifeLinks: [],
    likelyPeople: [],
    links: [],
    matter: { id: overdueId, name: "Clutch repair" },
    notSent: null,
    onMatters: [],
    onSilence: null,
    options: [...LIFE_OWNER_REQUESTS.ending.options],
    question: "Is this done?",
    ref: overdueId,
    ridesOn: { matterIds: [overdueId], matters: 1, observations: 0, pages: 0 },
    said: null,
    since: null,
    subject: null,
    title: "Clutch repair",
  };
  const endingCard = {
    ...endingBase,
    cardVersion: cardVersionOf(endingBase, {
      askAgainAt: endingBase.askAgainAt,
      endingBasis: "msg:whatsapp|w2",
    }),
  };

  const res = await answerRequestForOwner(
    endingCard,
    { cardVersion: endingCard.cardVersion, options: ["false"] },
    "connector"
  );
  expect(res.done).toHaveLength(2);
  const afterOverdue = readMatterById(overdueId);
  expect(afterOverdue?.lifecycle).toBe("open");
  expect(afterOverdue?.deferredAt).toBeUndefined();
  expect(afterOverdue?.snoozedUntil).toBeUndefined();
  expect(afterOverdue?.deadline).toBe("2026-12-12T23:59:59.000Z");
  expect(laterUntilOf(overdueId)).toBe("2026-12-19T09:00:00.000Z");
  expect(laterUntilOf(`move:${overdueId}/obs_any`)).toBe(
    "2026-12-19T09:00:00.000Z"
  );
  expect(
    laterUntilOf(
      `move:${overdueId}/obs_any`,
      new Date(Date.parse("2026-12-19T09:00:00.000Z") + 1)
    )
  ).toBeUndefined();
  expect(Date.parse(askAgainAt) - NOW.getTime()).toBe(6 * HOUR);
  expect(Date.parse("2026-12-19T09:00:00.000Z") - NOW.getTime()).toBeLessThan(
    DAY
  );
});
