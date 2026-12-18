import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { rmSync } from "node:fs";
import { DAY, HOUR, iso } from "../../core/clock";
import { writeJson } from "../../core/files";
import { logEvents, logFileOf } from "../../core/log";
import { NO_DELETIONS } from "../../memory/corrections/deletions";
import { HOME_ARRIVAL } from "../../memory/intake/arrival-home";
import { INSTRUCTIONS } from "../../memory/ledger/instructions";
import { screenChunk } from "../../memory/matters/matter-arrival";
import {
  matterGateOf,
  readGateMatters,
} from "../../memory/matters/matter-delivery";
import {
  emptyMatterFold,
  foldMatterEvents,
  uncarriedOpenMattersOf,
} from "../../memory/matters/matter-events";
import { readMatterById } from "../../memory/matters/matter-index-reads";
import { observeMatter } from "../../memory/matters/matter-observer";
import type { ObserverReaders } from "../../memory/matters/matter-observer-readers";
import {
  dueAtOf,
  dueMatters,
  quietSteplessClosuresOf,
  sweepMatters,
} from "../../memory/matters/matter-sweep";
import {
  appendMatterEvent,
  appendMatterEvents,
  projectMatterDrafts,
} from "../../memory/matters/matter-writer";
import { laterUntilOf } from "../../memory/owner-requests/defer-owner-request";
import {
  CORRECTIONS,
  MATTER_LOG,
  OWNER_REQUESTS,
} from "../../memory/store/memory-paths";
import { deadlineInstantMsOf } from "../../memory/time/deadlines";
import { answerWithResult } from "./answer-result";
import { readPendingOwnerRequests } from "./inbox";

// End-to-end Vertical 1 S1 + #3560 home-Later matter-snooze proof (all made-up people, banks, amounts, and refs):
// 1. Bank/bailiff demand "avant 18h" -> exact ISO datetime `due` + `deadline` + model-chosen `askAgainAt` flow
//    through observeMatter -> matter-log -> readPendingOwnerRequests (your move card) -> Not yet persists `askAgainAt`.
// 2. Overdue demand ("avant 18h" read at 18:30) stays open with overdue `deadline` + future `askAgainAt`.
// 3. Structured `paidBy` invariant (no regex/cent heuristics):
//    - second reminder cited as `paidBy` (not labeled receipt) -> refused;
//    - "Avery paid the bailiff €420" with a real booked outgoing payment -> accepted;
//    - "Facture payée" without proof -> close refused; invalid `paidBy` on revise drops only that claim (keeps revise);
//    - partial payment keeps matter open with remaining-balance step & due;
//    - "Check if the payment was made" stays a valid open step;
//    - multi-amount text accepted cleanly.
// 4. `askAgainAt` invalid values record `ask_again_out_of_range` (never silently dropped) and check earliest open step due.
// 5. After a "when I'm home" Later on a matter card, arrival lifts both the card hold AND the matter snooze in
//    `readGateMatters` (`matterGateOf`, `matter-sweep.ts`, and `nextLookOf`), while leaving independent snoozes intact.

const cleanup = () => {
  rmSync(MATTER_LOG, { force: true });
  rmSync(`${MATTER_LOG}.sqlite`, { force: true });
  rmSync(`${MATTER_LOG}.sqlite-wal`, { force: true });
  rmSync(`${MATTER_LOG}.sqlite-shm`, { force: true });
  rmSync(CORRECTIONS, { force: true });
  rmSync(INSTRUCTIONS, { force: true });
  rmSync(OWNER_REQUESTS, { force: true });
  rmSync(HOME_ARRIVAL, { force: true });
};

const emptyReaders = (
  over: Partial<ObserverReaders> = {}
): ObserverReaders => ({
  appointments: () =>
    Promise.resolve({
      fresh: {},
      payload: [],
      request: { kind: "appointments" },
      status: "ok",
    }),
  openSteps: () => Promise.resolve(new Map()),
  payments: (req) =>
    Promise.resolve({ fresh: {}, payload: [], request: req, status: "ok" }),
  projects: () => Promise.resolve([]),
  search: (req) =>
    Promise.resolve({ fresh: {}, payload: "", request: req, status: "ok" }),
  source: () => Promise.resolve(undefined),
  unit: (req) =>
    Promise.resolve({ fresh: {}, request: req, status: "unavailable" }),
  ...over,
});

const readCards = async () => {
  const res = await readPendingOwnerRequests(50, { his: true });
  if ("unchanged" in res) {
    throw new Error("expected full inbox");
  }
  return res.requestsForOwner;
};

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  setSystemTime();
  cleanup();
});

afterAll(() => {
  setSystemTime();
  cleanup();
});

test("S1 bank demand avant 18h: exact due time and model-chosen askAgainAt reach your move card and persist on Not yet", async () => {
  const now = new Date("2026-12-18T12:00:00.000Z");
  setSystemTime(now);
  const dueAt = "2026-12-18T18:00:00.000Z";
  const askAgainAt = "2026-12-18T15:30:00.000Z";
  const demandRef = "msg:gmail|synth-bailiff-18h";
  const demandQuote =
    "Mise en demeure (dossier 2026-9914): merci de régler 450 EUR avant 18h00 aujourd'hui.";

  const observed = await observeMatter(
    {
      items: [
        {
          at: "2026-12-18T11:00:00.000Z",
          channel: "gmail",
          people: [],
          ref: demandRef,
          text: `North Coast Bailiffs: ${demandQuote}`,
        },
      ],
      matters: [],
    },
    {
      ask: () =>
        Promise.resolve({
          actions: [
            {
              action: "open",
              askAgainAt,
              deadline: dueAt,
              delivery: "offer",
              evidence: "strong",
              goal: "North Coast Bailiffs 450 EUR demand is paid",
              impact: "high",
              matterKey: "north-coast-bailiffs-9914",
              primary: demandRef,
              sources: [
                {
                  at: "2026-12-18T11:00:00.000Z",
                  channel: "gmail",
                  quote: demandQuote,
                  ref: demandRef,
                },
              ],
              steps: [
                {
                  askAgainAt,
                  due: dueAt,
                  kind: "to_do",
                  ref: demandRef,
                  text: "Pay 450 EUR to North Coast Bailiffs before 18:00",
                },
              ],
              title: "Pay North Coast Bailiffs 450 EUR",
            },
          ],
        }),
      now,
      readers: emptyReaders(),
    }
  );
  expect(observed.rejected).toEqual([]);
  expect(observed.applied).toHaveLength(1);
  appendMatterEvents(observed.events, { evidence: observed.readInRun });

  const matter = observed.applied[0];
  if (!matter) {
    throw new Error("expected opened matter");
  }
  expect(matter.deadline).toBe(dueAt);
  expect(matter.askAgainAt).toBe(askAgainAt);
  expect(matter.steps[0]?.due).toBe(dueAt);
  expect(matter.steps[0]?.askAgainAt).toBe(askAgainAt);

  // Dismiss the new-matter offer so the your-move card surfaces with the exact due time and askAgainAt.
  const cardsBefore = await readCards();
  const offer = cardsBefore.find(
    (c) => c.group === "new matter" && c.ref === matter.id
  );
  if (offer) {
    await answerWithResult(
      offer.ref,
      { cardVersion: offer.cardVersion, options: ["no"] },
      {
        answerKey: "dismiss-offer",
        isHisPhone: true,
        reader: { clientId: "phone", kind: "app" as const },
        report: () => undefined,
      }
    );
  }

  const cards = await readCards();
  const moveCard = cards.find(
    (c) => c.group === "your move" && c.matter?.id === matter.id
  );
  expect(moveCard).toBeDefined();
  expect(moveCard?.deadline).toBe(dueAt);
  expect(moveCard?.askAgainAt).toBe(askAgainAt);
  expect(moveCard?.options.find((o) => o.id === "not-yet")?.askAgainAt).toBe(
    askAgainAt
  );

  // Tapping "Not yet" with no explicit `until` feeds S1's `askAgainAt` into S2's persisted return time.
  if (!moveCard) {
    throw new Error("expected move card");
  }
  await answerWithResult(
    moveCard.ref,
    { cardVersion: moveCard.cardVersion, options: ["not-yet"] },
    {
      answerKey: "tap-not-yet",
      isHisPhone: true,
      reader: { clientId: "phone", kind: "app" as const },
      report: () => undefined,
    }
  );
  expect(laterUntilOf(moveCard.ref, now)).toBe(askAgainAt);
  expect(readMatterById(matter.id)?.steps[0]?.due).toBe(dueAt);
});

test("S1 overdue demand: a past due time stays open on the step with overdue deadline and soon future askAgainAt", async () => {
  const now = new Date("2026-12-18T18:30:00.000Z");
  setSystemTime(now);
  const overdueAt = "2026-12-18T18:00:00.000Z";
  const askAgainAt = "2026-12-18T19:30:00.000Z";
  const demandRef = "msg:gmail|synth-bailiff-overdue";
  const demandQuote =
    "Dernier avis: régler 450 EUR avant 18h00 aujourd'hui (18 décembre 2026).";

  const observed = await observeMatter(
    {
      items: [
        {
          at: "2026-12-18T17:00:00.000Z",
          channel: "gmail",
          people: [],
          ref: demandRef,
          text: `North Coast Bailiffs: ${demandQuote}`,
        },
      ],
      matters: [],
    },
    {
      ask: () =>
        Promise.resolve({
          actions: [
            {
              action: "open",
              askAgainAt,
              deadline: overdueAt,
              delivery: "offer",
              evidence: "strong",
              goal: "North Coast Bailiffs 450 EUR demand is paid",
              impact: "high",
              matterKey: "north-coast-bailiffs-overdue",
              primary: demandRef,
              sources: [
                {
                  at: "2026-12-18T17:00:00.000Z",
                  channel: "gmail",
                  quote: demandQuote,
                  ref: demandRef,
                },
              ],
              steps: [
                {
                  askAgainAt,
                  due: overdueAt,
                  kind: "to_do",
                  ref: demandRef,
                  text: "Pay 450 EUR to North Coast Bailiffs",
                },
              ],
              title: "Pay North Coast Bailiffs 450 EUR",
            },
          ],
        }),
      now,
      readers: emptyReaders(),
    }
  );
  expect(observed.rejected).toEqual([]);
  expect(observed.applied).toHaveLength(1);
  appendMatterEvents(observed.events, { evidence: observed.readInRun });

  const matter = observed.applied[0];
  if (!matter) {
    throw new Error("expected overdue matter");
  }
  const offer = (await readCards()).find(
    (c) => c.group === "new matter" && c.ref === matter.id
  );
  if (offer) {
    await answerWithResult(
      offer.ref,
      { cardVersion: offer.cardVersion, options: ["no"] },
      {
        answerKey: "dismiss-overdue-offer",
        isHisPhone: true,
        reader: { clientId: "phone", kind: "app" as const },
        report: () => undefined,
      }
    );
  }
  const moveCard = (await readCards()).find(
    (c) => c.group === "your move" && c.matter?.id === matter.id
  );
  expect(moveCard?.deadline).toBe(overdueAt);
  expect(Date.parse(moveCard?.deadline ?? "")).toBeLessThan(now.getTime());
  expect(moveCard?.askAgainAt).toBe(askAgainAt);
  expect(moveCard?.openingPart).toBe("now");
});

test("S1 structured paidBy guard: reminder/unproved claims refused without dropping open/revise; real payment, partial payment, verification step, and multi-amount text accepted", async () => {
  const now = new Date("2026-12-18T15:00:00.000Z");
  setSystemTime(now);
  const demandRef = "msg:gmail|synth-bailiff-claim";
  const demandQuote =
    "Total 650 EUR: 200 EUR deposit, 450 EUR balance due to North Coast Bailiffs before 18:00.";
  const reminderRef = "msg:gmail|synth-bailiff-reminder-2";
  const reminderQuote =
    "Dernier rappel: 450 EUR restent dus avant 18h00 aujourd'hui.";

  // 1. Open payment matter with multi-amount text + "Check if the payment was made" open step -> accepted cleanly.
  const opened = await observeMatter(
    {
      items: [
        {
          at: "2026-12-18T11:00:00.000Z",
          channel: "gmail",
          people: [],
          ref: demandRef,
          text: `North Coast Bailiffs: ${demandQuote}`,
        },
      ],
      matters: [],
    },
    {
      ask: () =>
        Promise.resolve({
          actions: [
            {
              action: "open",
              deadline: "2026-12-18T18:00:00.000Z",
              delivery: "offer",
              evidence: "strong",
              goal: "North Coast Bailiffs 450 EUR balance is paid",
              impact: "high",
              isPayment: true,
              matterKey: "north-coast-bailiffs-open",
              primary: demandRef,
              sources: [
                {
                  at: "2026-12-18T11:00:00.000Z",
                  channel: "gmail",
                  quote: demandQuote,
                  ref: demandRef,
                },
              ],
              steps: [
                {
                  due: "2026-12-18T18:00:00.000Z",
                  kind: "to_do",
                  ref: demandRef,
                  text: "Check if the payment was made and pay remaining 450 EUR",
                },
              ],
              title: "Pay North Coast Bailiffs 450 EUR",
            },
          ],
        }),
      now,
      readers: emptyReaders(),
    }
  );
  expect(opened.rejected).toEqual([]);
  const existing = opened.applied[0];
  if (!existing) {
    throw new Error("expected open matter");
  }
  expect(existing.isPayment).toBe(true);
  expect(existing.steps[0]?.text).toBe(
    "Check if the payment was made and pay remaining 450 EUR"
  );

  // 2. Second reminder cited as `paidBy` (not a booked outgoing payment and not labeled `receipt: true`) -> close refused.
  const reminderClose = await observeMatter(
    {
      items: [
        {
          at: "2026-12-18T14:00:00.000Z",
          channel: "gmail",
          people: [],
          ref: reminderRef,
          text: `North Coast Bailiffs: ${reminderQuote}`,
        },
      ],
      matters: [existing],
    },
    {
      ask: () =>
        Promise.resolve({
          actions: [
            {
              action: "close",
              ending: "done",
              id: existing.id,
              paidBy: reminderRef,
              refs: [
                {
                  at: "2026-12-18T14:00:00.000Z",
                  channel: "gmail",
                  quote: reminderQuote,
                  ref: reminderRef,
                },
              ],
            },
          ],
        }),
      now,
      readers: emptyReaders(),
    }
  );
  expect(reminderClose.applied).toEqual([]);
  expect(reminderClose.rejected).toContainEqual(
    expect.objectContaining({ reason: "unsupported_payment_claim" })
  );

  // 3. "Facture payée" without proof:
  //    (a) close on a payment matter without `paidBy` -> refused;
  const unprovedClose = await observeMatter(
    {
      items: [
        {
          at: "2026-12-18T14:15:00.000Z",
          channel: "gmail",
          people: [],
          ref: "msg:gmail|synth-note",
          text: "Facture payée selon le suivi",
        },
      ],
      matters: [existing],
    },
    {
      ask: () =>
        Promise.resolve({
          actions: [
            {
              action: "close",
              ending: "done",
              id: existing.id,
              refs: [
                {
                  at: "2026-12-18T14:15:00.000Z",
                  channel: "gmail",
                  quote: "Facture payée selon le suivi",
                  ref: "msg:gmail|synth-note",
                },
              ],
            },
          ],
        }),
      now,
      readers: emptyReaders(),
    }
  );
  expect(unprovedClose.applied).toEqual([]);
  expect(unprovedClose.rejected).toContainEqual(
    expect.objectContaining({ reason: "unsupported_payment_claim" })
  );

  //    (b) revise citing the demand itself as `paidBy` (even with `receipt: true`) drops ONLY the invalid `paidBy` claim
  //        with a recorded rejection; the revise itself is NOT dropped.
  const invalidRevisePaidBy = await observeMatter(
    {
      items: [
        {
          at: "2026-12-18T14:20:00.000Z",
          channel: "gmail",
          people: [],
          ref: reminderRef,
          text: `North Coast Bailiffs: ${reminderQuote}`,
        },
      ],
      matters: [existing],
    },
    {
      ask: () =>
        Promise.resolve({
          actions: [
            {
              action: "revise",
              askAgainAt: "2026-12-18T16:30:00.000Z",
              body: "Facture payée? Still waiting for proof.",
              id: existing.id,
              paidBy: demandRef,
              sources: [
                {
                  at: "2026-12-18T11:00:00.000Z",
                  channel: "gmail",
                  quote: demandQuote,
                  receipt: true,
                  ref: demandRef,
                },
                {
                  at: "2026-12-18T14:20:00.000Z",
                  channel: "gmail",
                  quote: reminderQuote,
                  ref: reminderRef,
                },
              ],
            },
          ],
        }),
      now,
      readers: emptyReaders(),
    }
  );
  expect(invalidRevisePaidBy.applied).toHaveLength(1);
  expect(invalidRevisePaidBy.applied[0]?.paidBy).toBeUndefined();
  expect(invalidRevisePaidBy.applied[0]?.askAgainAt).toBe(
    "2026-12-18T16:30:00.000Z"
  );
  expect(invalidRevisePaidBy.rejected).toContainEqual(
    expect.objectContaining({
      id: existing.id,
      reason: "unsupported_payment_claim",
    })
  );

  // 4. Partial payment: booked outgoing 200 EUR deposit recorded via `isPartialPayment: true` + `paidBy`;
  //    stored in `partialPaidBy` (not `paidBy`), keeps matter open with remaining 450 EUR step & due,
  //    and CANNOT be reused to end the remaining-balance step or close `"done"`.
  const partialDue = "2026-12-19T18:00:00.000Z";
  const partialPayment = await observeMatter(
    { items: [], matters: [existing] },
    {
      ask: (_input, round) =>
        Promise.resolve(
          round === 1
            ? { need: [{ kind: "payments", query: "North Coast" }] }
            : {
                actions: [
                  {
                    action: "revise",
                    askAgainAt: "2026-12-18T16:00:00.000Z",
                    body: "Avery paid 200 EUR deposit toward North Coast Bailiffs; 450 EUR balance remains due.",
                    id: existing.id,
                    isPartialPayment: true,
                    paidBy: "pay_partial_200",
                    sources: [
                      {
                        at: "2026-12-18T13:30:00.000Z",
                        channel: "payments",
                        ref: "pay_partial_200",
                      },
                    ],
                    steps: [
                      {
                        askAgainAt: "2026-12-18T16:00:00.000Z",
                        due: partialDue,
                        kind: "to_do",
                        ref: "pay_partial_200",
                        text: "Pay remaining 450 EUR balance to North Coast Bailiffs",
                      },
                    ],
                  },
                ],
              }
        ),
      now,
      readers: emptyReaders({
        payments: (req) =>
          Promise.resolve({
            fresh: {
              pay_partial_200: {
                payment: {
                  amount: -200,
                  at: "2026-12-18T13:30:00.000Z",
                  currency: "EUR",
                  id: "pay_partial_200",
                  merchant: "NORTH COAST BAILIFFS",
                  signed: true,
                },
                record: "raw",
                text: "2026-12-18 NORTH COAST BAILIFFS -200 EUR",
              },
            },
            payload: [],
            request: req,
            status: "ok",
          }),
      }),
    }
  );
  const afterPartial = partialPayment.applied[0];
  expect(partialPayment.rejected).toEqual([]);
  expect(afterPartial?.lifecycle).toBe("open");
  expect(afterPartial?.paidBy).toBeUndefined();
  expect(afterPartial?.partialPaidBy).toEqual(["pay_partial_200"]);
  if (!afterPartial) {
    throw new Error("expected partial-payment matter");
  }
  // Reusing the partial-payment ref (or omitting paidBy) to close "done" or end the remaining-balance step "done" is refused.
  const partialReuseClose = await observeMatter(
    { items: [], matters: [afterPartial] },
    {
      ask: (_input, round) =>
        Promise.resolve(
          round === 1
            ? { need: [{ kind: "payments", query: "North Coast" }] }
            : {
                actions: [
                  {
                    action: "close",
                    ending: "done",
                    id: afterPartial.id,
                    paidBy: "pay_partial_200",
                    refs: [
                      {
                        at: "2026-12-18T13:30:00.000Z",
                        channel: "payments",
                        ref: "pay_partial_200",
                      },
                    ],
                  },
                ],
              }
        ),
      now,
      readers: emptyReaders({
        payments: (req) =>
          Promise.resolve({
            fresh: {
              pay_partial_200: {
                payment: {
                  amount: -200,
                  at: "2026-12-18T13:30:00.000Z",
                  currency: "EUR",
                  merchant: "NORTH COAST BAILIFFS",
                  signed: true,
                },
                record: "raw",
                text: "2026-12-18 NORTH COAST BAILIFFS -200 EUR",
              },
            },
            payload: [],
            request: req,
            status: "ok",
          }),
      }),
    }
  );
  expect(partialReuseClose.applied).toEqual([]);
  expect(partialReuseClose.rejected).toContainEqual(
    expect.objectContaining({
      id: afterPartial.id,
      reason: "unsupported_payment_claim",
    })
  );

  const partialReuseStep = await observeMatter(
    { items: [], matters: [afterPartial] },
    {
      ask: (_input, round) =>
        Promise.resolve(
          round === 1
            ? { need: [{ kind: "payments", query: "North Coast" }] }
            : {
                actions: [
                  {
                    action: "revise",
                    id: afterPartial.id,
                    sources: [
                      {
                        at: "2026-12-18T13:30:00.000Z",
                        channel: "payments",
                        ref: "pay_partial_200",
                      },
                    ],
                    steps: [
                      {
                        ending: "done",
                        kind: "to_do",
                        paidBy: "pay_partial_200",
                        ref: "pay_partial_200",
                      },
                    ],
                  },
                ],
              }
        ),
      now,
      readers: emptyReaders({
        payments: (req) =>
          Promise.resolve({
            fresh: {
              pay_partial_200: {
                payment: {
                  amount: -200,
                  at: "2026-12-18T13:30:00.000Z",
                  currency: "EUR",
                  merchant: "NORTH COAST BAILIFFS",
                  signed: true,
                },
                record: "raw",
                text: "2026-12-18 NORTH COAST BAILIFFS -200 EUR",
              },
            },
            payload: [],
            request: req,
            status: "ok",
          }),
      }),
    }
  );
  expect(partialReuseStep.rejected).toContainEqual(
    expect.objectContaining({
      id: afterPartial.id,
      partial: true,
      reason: "unsupported_payment_claim",
    })
  );
  expect(partialReuseStep.applied[0]?.lifecycle).toBe("open");

  // A fresh payment ref (distinct from the partial ref) closes the remainder cleanly.
  const freshRemainderClose = await observeMatter(
    { items: [], matters: [afterPartial] },
    {
      ask: (_input, round) =>
        Promise.resolve(
          round === 1
            ? { need: [{ kind: "payments", query: "North Coast" }] }
            : {
                actions: [
                  {
                    action: "close",
                    ending: "done",
                    id: afterPartial.id,
                    paidBy: "pay_balance_450",
                    refs: [
                      {
                        at: "2026-12-18T15:00:00.000Z",
                        channel: "payments",
                        ref: "pay_balance_450",
                      },
                    ],
                  },
                ],
              }
        ),
      now,
      readers: emptyReaders({
        payments: (req) =>
          Promise.resolve({
            fresh: {
              pay_balance_450: {
                payment: {
                  amount: -450,
                  at: "2026-12-18T15:00:00.000Z",
                  currency: "EUR",
                  merchant: "NORTH COAST BAILIFFS",
                  signed: true,
                },
                record: "raw",
                text: "2026-12-18 NORTH COAST BAILIFFS -450 EUR",
              },
            },
            payload: [],
            request: req,
            status: "ok",
          }),
      }),
    }
  );
  expect(freshRemainderClose.rejected).toEqual([]);
  expect(freshRemainderClose.applied[0]?.lifecycle).toBe("closed");
  expect(freshRemainderClose.applied[0]?.closed?.paidBy).toBe(
    "pay_balance_450"
  );
  expect(
    partialPayment.applied[0]?.steps.find((s) => s.due === partialDue)?.text
  ).toBe("Pay remaining 450 EUR balance to North Coast Bailiffs");

  // 5. "Avery paid the bailiff €420" with a real booked outgoing payment -> accepted (model judges amount/fees/currency, not cent-exact code).
  const paid420 = await observeMatter(
    { items: [], matters: [existing] },
    {
      ask: (_input, round) =>
        Promise.resolve(
          round === 1
            ? { need: [{ kind: "payments", query: "North Coast" }] }
            : {
                actions: [
                  {
                    action: "close",
                    ending: "done",
                    id: existing.id,
                    paidBy: "pay_bailiff_420",
                    refs: [
                      {
                        at: "2026-12-18T14:00:00.000Z",
                        channel: "payments",
                        ref: "pay_bailiff_420",
                      },
                    ],
                  },
                ],
              }
        ),
      now,
      readers: emptyReaders({
        payments: (req) =>
          Promise.resolve({
            fresh: {
              pay_bailiff_420: {
                payment: {
                  amount: -420,
                  at: "2026-12-18T14:00:00.000Z",
                  currency: "EUR",
                  id: "pay_bailiff_420",
                  merchant: "NORTH COAST BAILIFFS",
                  signed: true,
                },
                record: "raw",
                text: "2026-12-18 NORTH COAST BAILIFFS -420 EUR (Avery paid the bailiff €420)",
              },
            },
            payload: [],
            request: req,
            status: "ok",
          }),
      }),
    }
  );
  expect(paid420.rejected).toEqual([]);
  expect(paid420.applied[0]?.lifecycle).toBe("closed");
  expect(paid420.applied[0]?.closed?.ending).toBe("done");
  expect(paid420.applied[0]?.closed?.paidBy).toBe("pay_bailiff_420");

  // 6. Booked inflow (+420 signed) cited as `paidBy` -> refused (only outgoing payments prove payment).
  const inflowClose = await observeMatter(
    { items: [], matters: [existing] },
    {
      ask: (_input, round) =>
        Promise.resolve(
          round === 1
            ? { need: [{ kind: "payments", query: "North Coast" }] }
            : {
                actions: [
                  {
                    action: "close",
                    ending: "done",
                    id: existing.id,
                    paidBy: "pay_inflow_420",
                    refs: [
                      {
                        at: "2026-12-18T14:00:00.000Z",
                        channel: "payments",
                        ref: "pay_inflow_420",
                      },
                    ],
                  },
                ],
              }
        ),
      now,
      readers: emptyReaders({
        payments: (req) =>
          Promise.resolve({
            fresh: {
              pay_inflow_420: {
                payment: {
                  amount: 420,
                  at: "2026-12-18T14:00:00.000Z",
                  currency: "EUR",
                  id: "pay_inflow_420",
                  merchant: "NORTH COAST BAILIFFS",
                  signed: true,
                },
                record: "raw",
                text: "2026-12-18 NORTH COAST BAILIFFS +420 EUR",
              },
            },
            payload: [],
            request: req,
            status: "ok",
          }),
      }),
    }
  );
  expect(inflowClose.applied).toEqual([]);
  expect(inflowClose.rejected).toContainEqual(
    expect.objectContaining({ reason: "unsupported_payment_claim" })
  );
});

test("#3560 follow-up: arrival home lifts a matter's home-Later snooze in readGateMatters and sweep while keeping independent snoozes intact", async () => {
  const start = new Date("2026-12-18T10:00:00.000Z");
  setSystemTime(start);
  const srcRef = "msg:whatsapp|home-later-matter";
  const observed = await observeMatter(
    {
      items: [
        {
          at: "2026-12-18T09:00:00.000Z",
          channel: "whatsapp",
          people: [],
          ref: srcRef,
          text: "Sam: Remember to check the parcel code before 2026-12-20.",
        },
      ],
      matters: [],
    },
    {
      ask: () =>
        Promise.resolve({
          actions: [
            {
              action: "open",
              deadline: "2026-12-20T18:00:00.000Z",
              delivery: "offer",
              evidence: "strong",
              goal: "Parcel code checked",
              impact: "high",
              matterKey: "parcel-code-home",
              primary: srcRef,
              sources: [
                {
                  at: "2026-12-18T09:00:00.000Z",
                  channel: "whatsapp",
                  quote: "check the parcel code",
                  ref: srcRef,
                },
              ],
              steps: [
                {
                  due: "2026-12-20",
                  kind: "to_do",
                  ref: srcRef,
                  text: "Check the parcel code",
                },
              ],
              title: "Check parcel code",
            },
          ],
        }),
      now: start,
      readers: emptyReaders(),
    }
  );
  appendMatterEvents(observed.events, { evidence: observed.readInRun });
  const matter = observed.applied[0];
  if (!matter) {
    throw new Error("expected matter");
  }

  // Dismiss the new-matter offer so the your move card appears.
  const offer = (await readCards()).find(
    (c) => c.group === "new matter" && c.ref === matter.id
  );
  if (offer) {
    await answerWithResult(
      offer.ref,
      { cardVersion: offer.cardVersion, options: ["no"] },
      {
        answerKey: "dismiss-home-offer",
        isHisPhone: true,
        reader: { clientId: "phone", kind: "app" as const },
        report: () => undefined,
      }
    );
  }

  // Set a "when I'm home" later instruction on this matter via `applyInstruction`, then tap Later on the your-move card.
  const moveCard = (await readCards()).find(
    (c) => c.group === "your move" && c.matter?.id === matter.id
  );
  if (!moveCard) {
    throw new Error("expected move card");
  }
  const { applyInstruction } = await import(
    "../../memory/ledger/apply-instruction"
  );
  await applyInstruction(
    {
      about: `matter:${matter.id}`,
      effect: "later",
      said: "remind me when I'm home",
      scope: `matter ${matter.id}`,
      text: "remind me when I'm home",
    },
    { dismiss: () => undefined, readOpen: () => [] }
  );
  await answerWithResult(
    moveCard.ref,
    { cardVersion: moveCard.cardVersion, options: ["later"] },
    {
      answerKey: "home-later-tap",
      isHisPhone: true,
      reader: { clientId: "phone", kind: "app" as const },
      report: () => undefined,
    }
  );

  // Before arrival home: both the card hold AND the matter's snooze hide it.
  const beforeArrival = new Date(start.getTime() + 1 * HOUR);
  setSystemTime(beforeArrival);
  expect(laterUntilOf(moveCard.ref, beforeArrival)).toBeDefined();
  const gatedBefore = readGateMatters(undefined, undefined, MATTER_LOG, {
    now: beforeArrival,
  }).find((m) => m.id === matter.id);
  expect(gatedBefore?.snoozedUntil).toBeDefined();
  expect(
    gatedBefore ? matterGateOf(gatedBefore, beforeArrival) : "missing"
  ).toBe("hidden");

  // Arrive home 2 hours later: BOTH card hold AND matter snooze lift (readGateMatters + matterGateOf + sweep).
  const arrivedAt = new Date(start.getTime() + 2 * HOUR);
  setSystemTime(arrivedAt);
  writeJson(HOME_ARRIVAL, { at: arrivedAt.toISOString() });
  const afterArrival = new Date(start.getTime() + 2 * HOUR + 60_000);
  setSystemTime(afterArrival);
  expect(laterUntilOf(moveCard.ref, afterArrival)).toBeUndefined();
  const gatedAfter = readGateMatters(undefined, undefined, MATTER_LOG, {
    now: afterArrival,
  }).find((m) => m.id === matter.id);
  expect(gatedAfter?.snoozedUntil).toBeUndefined();
  expect(gatedAfter ? matterGateOf(gatedAfter, afterArrival) : "missing").toBe(
    undefined
  );

  // Sweep AND `observeMatter` (`nextLookOf`) see no lingering snooze and do not re-pin `nextLook` to tomorrow's lifted snooze.
  const swept = await sweepMatters({
    ask: () => Promise.resolve({ actions: [] }),
    now: afterArrival,
    persist: true,
    readers: emptyReaders(),
  });
  const afterSweep = readMatterById(matter.id);
  expect(swept.failed).toEqual([]);
  expect(afterSweep?.nextLook).not.toBe(gatedBefore?.snoozedUntil);

  const rawStoredAfterArrival = readMatterById(matter.id);
  if (!rawStoredAfterArrival) {
    throw new Error("expected stored matter");
  }
  const revisedAfterArrival = await observeMatter(
    { items: [], matters: [rawStoredAfterArrival] },
    {
      ask: () =>
        Promise.resolve({
          actions: [
            {
              action: "revise",
              id: matter.id,
              nextLook: iso(afterArrival.getTime() + 2 * HOUR),
              sources: [
                {
                  at: "2026-12-18T09:00:00.000Z",
                  channel: "whatsapp",
                  quote: "check the parcel code",
                  ref: srcRef,
                },
              ],
            },
          ],
        }),
      now: afterArrival,
      readers: emptyReaders(),
    }
  );
  expect(revisedAfterArrival.rejected).toEqual([]);
  expect(revisedAfterArrival.applied[0]?.nextLook).toBe(
    iso(afterArrival.getTime() + 2 * HOUR)
  );

  // Independent snooze set to a DIFFERENT time is NOT lifted by the earlier arrival home.
  const otherSnooze = iso(start.getTime() + 36 * HOUR);
  appendMatterEvents([
    {
      action: "snooze",
      at: afterArrival.toISOString(),
      by: "owner",
      kind: "control",
      matterId: matter.id,
      until: otherSnooze,
    },
  ]);
  const gatedOther = readGateMatters(undefined, undefined, MATTER_LOG, {
    now: afterArrival,
  }).find((m) => m.id === matter.id);
  expect(gatedOther?.snoozedUntil).toBe(otherSnooze);
  expect(gatedOther ? matterGateOf(gatedOther, afterArrival) : "missing").toBe(
    "hidden"
  );
});

test("S1 fold-close guard: dropping Pay 450 and ending the waiting step done without paidBy never closes a payment matter; revise-level paidBy or closing.paidBy works", async () => {
  const now = new Date("2026-12-18T15:00:00.000Z");
  setSystemTime(now);
  const demandRef = "msg:gmail|bailiff-450-demand";
  const waitRef = "msg:gmail|bailiff-450-wait";
  const reminderRef = "msg:gmail|bailiff-450-reminder";
  const opened = await observeMatter(
    {
      items: [
        {
          at: "2026-12-18T08:00:00.000Z",
          channel: "gmail",
          people: [],
          ref: demandRef,
          text: "North Coast Bailiffs: Pay 450 EUR before 2026-12-20.",
        },
        {
          at: "2026-12-18T08:05:00.000Z",
          channel: "gmail",
          people: [],
          ref: waitRef,
          text: "North Coast Bailiffs: We will confirm once received.",
        },
      ],
      matters: [],
    },
    {
      ask: () =>
        Promise.resolve({
          actions: [
            {
              action: "open",
              deadline: "2026-12-20",
              delivery: "offer",
              evidence: "strong",
              goal: "450 EUR bailiff fee paid",
              impact: "high",
              isPayment: true,
              matterKey: "bailiff-450-fold-probe",
              primary: demandRef,
              sources: [
                {
                  at: "2026-12-18T08:00:00.000Z",
                  channel: "gmail",
                  quote: "Pay 450 EUR before 2026-12-20",
                  ref: demandRef,
                },
                {
                  at: "2026-12-18T08:05:00.000Z",
                  channel: "gmail",
                  quote: "We will confirm once received",
                  ref: waitRef,
                },
              ],
              steps: [
                {
                  due: "2026-12-20",
                  kind: "to_do",
                  ref: demandRef,
                  text: "Pay 450 EUR",
                },
                {
                  kind: "waiting_on_someone",
                  ref: waitRef,
                  text: "Wait for bailiff confirmation",
                },
              ],
              title: "Pay 450 EUR to North Coast Bailiffs",
            },
          ],
        }),
      now,
      readers: emptyReaders(),
    }
  );
  const matter = opened.applied[0];
  if (!matter) {
    throw new Error("expected payment matter");
  }
  // Date-only step due is normalized via zoneAt (same instant as the matter deadline).
  const expectedDueMs = deadlineInstantMsOf("2026-12-20", {
    at: "2026-12-18T08:00:00.000Z",
  });
  expect(matter.steps[0]?.due).toBe(
    expectedDueMs === undefined
      ? undefined
      : new Date(expectedDueMs).toISOString()
  );

  // Reviewer's probe: drop "Pay 450" and end the waiting step "done" citing only a reminder (no paidBy).
  const probe = await observeMatter(
    {
      items: [
        {
          at: "2026-12-18T14:30:00.000Z",
          channel: "gmail",
          people: [],
          ref: reminderRef,
          text: "North Coast Bailiffs: Reminder, 450 EUR still unpaid.",
        },
      ],
      matters: [matter],
    },
    {
      ask: () =>
        Promise.resolve({
          actions: [
            {
              action: "revise",
              id: matter.id,
              sources: [
                {
                  at: "2026-12-18T14:30:00.000Z",
                  channel: "gmail",
                  quote: "Reminder, 450 EUR still unpaid.",
                  ref: reminderRef,
                },
              ],
              steps: [
                { ending: "dropped", kind: "to_do", ref: demandRef },
                { ending: "done", kind: "waiting_on_someone", ref: waitRef },
              ],
            },
          ],
        }),
      now,
      readers: emptyReaders(),
    }
  );
  expect(probe.rejected).toContainEqual(
    expect.objectContaining({
      id: matter.id,
      partial: true,
      reason: "unsupported_payment_claim",
    })
  );
  expect(probe.applied[0]?.lifecycle).toBe("open");
  expect(
    probe.applied[0]?.steps.find((s) => s.kind === "waiting_on_someone")?.ending
  ).toBeUndefined();

  // Stored historical replay vs new-write guard:
  // 1. Replaying a stored historical unproved `closed` "done" event (or step fold-close) keeps the matter closed
  //    (never reinterpreting historical logs on rebuild) and emits zero rejection logs.
  const replayLogsBefore = logEvents<{
    matter?: string;
    reason: string;
    rejectionKind?: string;
  }>(logFileOf(now.toISOString()), "matter.observer_rejected").filter(
    (e) => e.rejectionKind === "fold"
  ).length;
  const historicalFold = emptyMatterFold();
  foldMatterEvents(
    historicalFold,
    [
      {
        at: "2026-12-18T08:00:00.000Z",
        by: "model",
        evidence: "strong",
        goal: "450 EUR paid",
        id: "mev_0000000000a1",
        impact: "high",
        isPayment: true,
        kind: "opened",
        matterId: "matter_0000000000a1",
        matterKey: "historical-unproved-payment",
        origin: "inferred",
        people: [],
        primary: { at: "2026-12-18T08:00:00.000Z", ref: demandRef },
        projects: [],
        title: "Historical payment",
      },
      {
        at: "2026-12-18T14:30:00.000Z",
        by: "model",
        ending: "done",
        id: "mev_0000000000a2",
        kind: "closed",
        matterId: "matter_0000000000a1",
        refs: [{ at: "2026-12-18T14:30:00.000Z", ref: reminderRef }],
      },
    ],
    () => undefined,
    NO_DELETIONS
  );
  expect(historicalFold.byId.get("matter_0000000000a1")?.lifecycle).toBe(
    "closed"
  );
  expect(historicalFold.refused).toEqual([]);

  // 2. Under `enforcePaymentProof: true` (new writes / projectMatterDrafts), raw `step_ended` events cannot fold-close
  //    a payment matter without `paidBy`, and pure fold/draft projection emits zero logs.
  const directFold = emptyMatterFold();
  foldMatterEvents(
    directFold,
    [
      {
        at: "2026-12-18T08:00:00.000Z",
        by: "model",
        evidence: "strong",
        goal: "450 EUR paid",
        id: "mev_000000000001",
        impact: "high",
        isPayment: true,
        kind: "opened",
        matterId: matter.id,
        matterKey: "bailiff-450-fold-probe",
        origin: "inferred",
        people: [],
        primary: { at: "2026-12-18T08:00:00.000Z", ref: demandRef },
        projects: [],
        title: "Pay 450 EUR",
      },
      {
        at: "2026-12-18T08:00:00.000Z",
        by: "model",
        id: "mev_000000000002",
        kind: "step",
        matterId: matter.id,
        owes: "owner",
        refs: [{ at: "2026-12-18T08:00:00.000Z", ref: demandRef }],
        stepKind: "to_do",
        text: "Pay 450 EUR",
      },
      {
        at: "2026-12-18T08:05:00.000Z",
        by: "model",
        id: "mev_000000000003",
        kind: "step",
        matterId: matter.id,
        owes: "life",
        refs: [{ at: "2026-12-18T08:05:00.000Z", ref: waitRef }],
        stepKind: "waiting_on_someone",
        text: "Wait for confirmation",
      },
      {
        at: "2026-12-18T14:30:00.000Z",
        by: "model",
        ending: "dropped",
        id: "mev_000000000004",
        kind: "step_ended",
        matterId: matter.id,
        refs: [{ at: "2026-12-18T14:30:00.000Z", ref: reminderRef }],
        step: "mev_000000000002",
      },
      {
        at: "2026-12-18T14:30:00.000Z",
        by: "model",
        ending: "done",
        id: "mev_000000000005",
        kind: "step_ended",
        matterId: matter.id,
        refs: [{ at: "2026-12-18T14:30:00.000Z", ref: reminderRef }],
        step: "mev_000000000003",
      },
    ],
    () => undefined,
    NO_DELETIONS,
    { enforcePaymentProof: true }
  );
  expect(directFold.byId.get(matter.id)?.lifecycle).toBe("open");
  expect(directFold.refused).toContain("mev_000000000005");
  projectMatterDrafts(matter, [
    {
      at: "2026-12-18T14:30:00.000Z",
      by: "model",
      ending: "done",
      kind: "closed",
      matterId: matter.id,
      refs: [{ at: "2026-12-18T14:30:00.000Z", ref: reminderRef }],
    },
  ]);
  const foldLogsAfterPure = logEvents<{
    matter?: string;
    reason: string;
    rejectionKind?: string;
  }>(logFileOf(now.toISOString()), "matter.observer_rejected").filter(
    (e) => e.rejectionKind === "fold"
  ).length;
  expect(foldLogsAfterPure).toBe(replayLogsBefore);

  // 3. The writer path (`appendMatterEvent`) enforces the guard and logs the fold refusal ONCE.
  appendMatterEvents(opened.events, { evidence: opened.readInRun });
  const refusedWrite = appendMatterEvent(
    {
      at: "2026-12-18T14:30:00.000Z",
      by: "model",
      ending: "done",
      kind: "closed",
      matterId: matter.id,
      refs: [{ at: "2026-12-18T14:30:00.000Z", ref: reminderRef }],
    },
    {
      evidence: new Map([
        [reminderRef, { record: "raw", text: "Dernier rappel: 450 EUR." }],
      ]),
    }
  );
  expect(refusedWrite).toEqual({ refused: "not_accepted" });
  const foldLogged = logEvents<{
    at: string;
    matter?: string;
    reason: string;
    rejectionKind?: string;
  }>(logFileOf(now.toISOString()), "matter.observer_rejected").filter(
    (e) => e.rejectionKind === "fold" && e.matter === matter.id
  );
  expect(foldLogged).toHaveLength(1);
  expect(foldLogged[0]).toMatchObject({
    matter: matter.id,
    reason: "unsupported_payment_claim",
    rejectionKind: "fold",
  });

  // 4. Reviewer's 4-step scenario past QUIET_DAYS (+10 days): even when an unproved payment matter sits with every
  //    step ended and no watch/nextLook, `quietSteplessClosuresOf` and `sweepMatters` at +10 days NEVER close it "done"
  //    (nor "dropped"). Instead, `dueAtOf` and `dueMatters` keep it due for sweep re-review at its deadline and
  //    `uncarriedOpenMattersOf` treats it as carried rather than silent/uncarried.
  const steplessUnproved = {
    ...matter,
    nextLook: null,
    steps: matter.steps.map((s) => ({
      ...s,
      endedBy: "model" as const,
      ending: "dropped" as const,
    })),
    watch: undefined,
  };
  expect(uncarriedOpenMattersOf([steplessUnproved], () => false)).toEqual([]);
  expect(dueAtOf(steplessUnproved)).toBe(
    deadlineInstantMsOf(
      steplessUnproved.deadline as string,
      steplessUnproved.lastEventAt
    ) as number
  );
  const tenDaysLater = new Date(now.getTime() + 10 * DAY);
  expect(
    dueMatters([steplessUnproved], {
      now: tenDaysLater,
      policyHashFor: () => steplessUnproved.policyHash,
    }).map((m) => m.id)
  ).toEqual([matter.id]);
  expect(quietSteplessClosuresOf([steplessUnproved], tenDaysLater)).toEqual([]);
  appendMatterEvents(probe.events, { evidence: probe.readInRun });
  setSystemTime(tenDaysLater);
  const quietSweep = await sweepMatters({
    ask: () => Promise.resolve({ actions: [] }),
    now: tenDaysLater,
    persist: true,
    readers: emptyReaders(),
  });
  expect(quietSweep.failed).toEqual([]);
  expect(readMatterById(matter.id)?.lifecycle).toBe("open");
  setSystemTime(now);

  // Accepting `paidBy` from the revise action itself fold-closes the payment matter cleanly when the steps end done.
  const revisePaid = await observeMatter(
    { items: [], matters: [matter] },
    {
      ask: (_input, round) =>
        Promise.resolve(
          round === 1
            ? { need: [{ kind: "payments", query: "North Coast" }] }
            : {
                actions: [
                  {
                    action: "revise",
                    id: matter.id,
                    paidBy: "pay_bailiff_450",
                    sources: [
                      {
                        at: "2026-12-18T14:40:00.000Z",
                        channel: "payments",
                        ref: "pay_bailiff_450",
                      },
                    ],
                    steps: [
                      { ending: "done", kind: "to_do", ref: demandRef },
                      {
                        ending: "done",
                        kind: "waiting_on_someone",
                        ref: waitRef,
                      },
                    ],
                  },
                ],
              }
        ),
      now,
      readers: emptyReaders({
        payments: (req) =>
          Promise.resolve({
            fresh: {
              pay_bailiff_450: {
                payment: {
                  amount: -450,
                  at: "2026-12-18T14:40:00.000Z",
                  currency: "EUR",
                  merchant: "NORTH COAST BAILIFFS",
                  signed: true,
                },
                record: "raw",
                text: "2026-12-18 NORTH COAST BAILIFFS -450 EUR",
              },
            },
            payload: [],
            request: req,
            status: "ok",
          }),
      }),
    }
  );
  expect(revisePaid.rejected).toEqual([]);
  expect(revisePaid.applied[0]?.lifecycle).toBe("closed");
  expect(revisePaid.applied[0]?.closed?.ending).toBe("done");
  expect(revisePaid.applied[0]?.closed?.paidBy).toBe("pay_bailiff_450");

  // `closing.paidBy` is preserved in the closing fold.
  const closingRes = await observeMatter(
    {
      items: [
        {
          at: "2026-12-18T14:45:00.000Z",
          channel: "gmail",
          people: [],
          ref: "msg:gmail|bailiff-receipt-closing",
          text: "North Coast Bailiffs: Receipt #991 — payment of 450 EUR received.",
        },
      ],
      matters: [matter],
    },
    {
      ask: () =>
        Promise.resolve({
          actions: [
            {
              action: "closing",
              ask: true,
              id: matter.id,
              paidBy: "msg:gmail|bailiff-receipt-closing",
              refs: [
                {
                  at: "2026-12-18T14:45:00.000Z",
                  channel: "gmail",
                  quote: "Receipt #991 — payment of 450 EUR received.",
                  receipt: true,
                  ref: "msg:gmail|bailiff-receipt-closing",
                },
              ],
            },
          ],
        }),
      now,
      readers: emptyReaders(),
    }
  );
  expect(closingRes.rejected).toEqual([]);
  expect(closingRes.applied[0]?.lifecycle).toBe("closing");
  expect(closingRes.applied[0]?.paidBy).toBe(
    "msg:gmail|bailiff-receipt-closing"
  );
});

test("S1 unit-ref remapping for paidBy, partial rejection arrival handling, and observer rejection logs", async () => {
  const now = new Date("2026-12-18T15:00:00.000Z");
  setSystemTime(now);
  const demandRef = "msg:gmail|unit-remap-demand";
  const unitId = "unit_000000000099";
  const rawReceiptRef = "msg:gmail|unit-remap-receipt";

  // 1. Partial rejection (out-of-range askAgainAt on an otherwise valid open) logs `matter.observer_rejected`
  //    AND marks the arrival batch seen so it is NOT retried endlessly.
  const partialChunk = await screenChunk(
    [
      {
        at: "2026-12-18T10:00:00.000Z",
        channel: "gmail",
        people: [],
        ref: demandRef,
        text: "Harbor Clinic: Invoice #77 for 120 EUR due 2026-12-18T18:00:00Z.",
      },
    ],
    MATTER_LOG,
    (r) => r,
    {
      now,
      observerAsk: () =>
        Promise.resolve({
          actions: [
            {
              action: "open",
              askAgainAt: "2026-12-19T09:00:00.000Z",
              deadline: "2026-12-18T18:00:00.000Z",
              delivery: "offer",
              evidence: "strong",
              goal: "Harbor Clinic invoice paid",
              impact: "high",
              isPayment: true,
              matterKey: "harbor-clinic-77",
              primary: demandRef,
              sources: [
                {
                  at: "2026-12-18T10:00:00.000Z",
                  channel: "gmail",
                  quote: "Invoice #77 for 120 EUR due 2026-12-18T18:00:00Z.",
                  ref: demandRef,
                },
              ],
              steps: [
                {
                  due: "2026-12-18T18:00:00.000Z",
                  kind: "to_do",
                  ref: demandRef,
                  text: "Pay Harbor Clinic 120 EUR",
                },
              ],
              title: "Pay Harbor Clinic 120 EUR",
            },
          ],
        }),
      readers: emptyReaders(),
    }
  );
  expect(partialChunk.applied).toBe(1);
  expect(partialChunk.isSeen).toBe(true);

  const openedMatter = readGateMatters(undefined, undefined, MATTER_LOG, {
    now,
  }).find((m) => m.matterKey === "harbor-clinic-77");
  if (!openedMatter) {
    throw new Error("expected opened Harbor Clinic matter");
  }

  // 2. Whole-action rejection (close without paidBy) still keeps `isSeen: false` so arrival can retry.
  const wholeChunk = await screenChunk(
    [
      {
        at: "2026-12-18T14:00:00.000Z",
        channel: "gmail",
        people: [],
        ref: "msg:gmail|harbor-reminder",
        text: "Harbor Clinic: Reminder for invoice #77.",
      },
    ],
    MATTER_LOG,
    (r) => r,
    {
      now,
      observerAsk: () =>
        Promise.resolve({
          actions: [
            {
              action: "close",
              ending: "done",
              id: openedMatter.id,
              refs: [
                {
                  at: "2026-12-18T14:00:00.000Z",
                  channel: "gmail",
                  quote: "Reminder for invoice #77.",
                  ref: "msg:gmail|harbor-reminder",
                },
              ],
            },
          ],
        }),
      readers: emptyReaders(),
    }
  );
  expect(wholeChunk.applied).toBe(0);
  expect(wholeChunk.isSeen).toBe(false);

  // Both rejection reasons were logged to derived/log as `matter.observer_rejected` (never silent).
  const loggedRejections = logEvents<{
    at: string;
    matter?: string;
    partial?: boolean;
    reason: string;
  }>(logFileOf(now.toISOString()), "matter.observer_rejected");
  expect(loggedRejections).toContainEqual(
    expect.objectContaining({
      matter: openedMatter.id,
      partial: true,
      reason: "ask_again_out_of_range",
    })
  );
  expect(loggedRejections).toContainEqual(
    expect.objectContaining({
      matter: openedMatter.id,
      reason: "unsupported_payment_claim",
    })
  );

  // 3. `citeUnitRefs` + `rewriteActionRefs` remaps `paidBy` from a cited `unit_...` to the resolved raw message ref.
  const unitRemappedClose = await observeMatter(
    { items: [], matters: [openedMatter] },
    {
      ask: (_input, round) =>
        Promise.resolve(
          round === 1
            ? { need: [{ kind: "unit", unitId }] }
            : {
                actions: [
                  {
                    action: "close",
                    ending: "done",
                    id: openedMatter.id,
                    paidBy: unitId,
                    refs: [
                      {
                        at: "2026-12-18T14:30:00.000Z",
                        channel: "gmail",
                        quote: "Receipt #77-paid: 120 EUR received",
                        receipt: true,
                        ref: unitId,
                      },
                    ],
                  },
                ],
              }
        ),
      now,
      readers: emptyReaders({
        unit: (req) =>
          Promise.resolve({
            fresh: {
              [rawReceiptRef]: {
                record: "raw",
                text: "Harbor Clinic: Receipt #77-paid: 120 EUR received.",
              },
            },
            payload: {
              text: "Harbor Clinic: Receipt #77-paid: 120 EUR received.",
              unitId: req.unitId,
            },
            request: req,
            status: "ok",
          }),
      }),
    }
  );
  expect(unitRemappedClose.rejected).toEqual([]);
  expect(unitRemappedClose.applied[0]?.lifecycle).toBe("closed");
  expect(unitRemappedClose.applied[0]?.closed?.ending).toBe("done");
  expect(unitRemappedClose.applied[0]?.closed?.paidBy).toBe(rawReceiptRef);

  // 4. Step-level `paidBy` remap: citing `unitId` on a step ending `"done"` remaps `steps[].paidBy` to `rawReceiptRef`.
  const unitRemappedStep = await observeMatter(
    { items: [], matters: [openedMatter] },
    {
      ask: (_input, round) =>
        Promise.resolve(
          round === 1
            ? { need: [{ kind: "unit", unitId }] }
            : {
                actions: [
                  {
                    action: "revise",
                    id: openedMatter.id,
                    sources: [
                      {
                        at: "2026-12-18T14:30:00.000Z",
                        channel: "gmail",
                        quote: "Receipt #77-paid: 120 EUR received",
                        receipt: true,
                        ref: unitId,
                      },
                    ],
                    steps: [
                      {
                        ending: "done",
                        kind: "to_do",
                        paidBy: unitId,
                        ref: demandRef,
                      },
                    ],
                  },
                ],
              }
        ),
      now,
      readers: emptyReaders({
        unit: (req) =>
          Promise.resolve({
            fresh: {
              [rawReceiptRef]: {
                record: "raw",
                text: "Harbor Clinic: Receipt #77-paid: 120 EUR received.",
              },
            },
            payload: {
              text: "Harbor Clinic: Receipt #77-paid: 120 EUR received.",
              unitId: req.unitId,
            },
            request: req,
            status: "ok",
          }),
      }),
    }
  );
  expect(unitRemappedStep.rejected).toEqual([]);
  expect(unitRemappedStep.applied[0]?.lifecycle).toBe("closed");
  expect(unitRemappedStep.applied[0]?.closed?.paidBy).toBe(rawReceiptRef);
  expect(unitRemappedStep.applied[0]?.steps[0]?.paidBy).toBe(rawReceiptRef);
});
