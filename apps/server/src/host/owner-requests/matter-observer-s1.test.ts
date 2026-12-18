import {
  afterAll,
  afterEach,
  beforeEach,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { rmSync } from "node:fs";
import { HOUR, iso } from "../../core/clock";
import { writeJson } from "../../core/files";
import { HOME_ARRIVAL } from "../../memory/intake/arrival-home";
import { INSTRUCTIONS } from "../../memory/ledger/instructions";
import {
  matterGateOf,
  readGateMatters,
} from "../../memory/matters/matter-delivery";
import { readMatterById } from "../../memory/matters/matter-index-reads";
import { observeMatter } from "../../memory/matters/matter-observer";
import type { ObserverReaders } from "../../memory/matters/matter-observer-readers";
import { sweepMatters } from "../../memory/matters/matter-sweep";
import { appendMatterEvents } from "../../memory/matters/matter-writer";
import { laterUntilOf } from "../../memory/owner-requests/defer-owner-request";
import {
  CORRECTIONS,
  MATTER_LOG,
  OWNER_REQUESTS,
} from "../../memory/store/memory-paths";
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

  // 4. Partial payment: booked outgoing 200 EUR deposit recorded via `paidBy`; matter stays open with remaining 450 EUR step & due.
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
  expect(partialPayment.rejected).toEqual([]);
  expect(partialPayment.applied[0]?.lifecycle).toBe("open");
  expect(partialPayment.applied[0]?.paidBy).toBe("pay_partial_200");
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
