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
// 3. Unsupported "has paid" claim citing only the demand, or a mismatched booked payment (wrong amount/currency/payee/date),
//    is rejected with `unsupported_payment_claim`; a matched booked payment via shared `payment-match.ts` is accepted.
// 4. After a "when I'm home" Later on a matter card, arrival lifts both the card hold AND the matter snooze in
//    `readGateMatters` (`matterGateOf` and `matter-sweep.ts`), while leaving any independent snooze untouched.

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

test("S1 payment proof guard: unsupported 'has paid' claim citing only the demand or a mismatched payment is rejected; matched booked payment passes", async () => {
  const now = new Date("2026-12-18T15:00:00.000Z");
  setSystemTime(now);
  const demandRef = "msg:gmail|synth-bailiff-claim";
  const demandQuote =
    "Please pay 450 EUR to North Coast Bailiffs before 18:00.";

  // 1. Unsupported "has paid" claim whose only evidence is the demand itself -> rejected.
  const unsupportedOpen = await observeMatter(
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
              body: "Avery has paid the 450 EUR bailiff demand.",
              delivery: "private",
              evidence: "strong",
              goal: "North Coast Bailiffs demand settled",
              impact: "high",
              matterKey: "north-coast-bailiffs-claim",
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
                  kind: "to_do",
                  ref: demandRef,
                  text: "Confirm North Coast Bailiffs receipt",
                },
              ],
              title: "North Coast Bailiffs 450 EUR",
            },
          ],
        }),
      now,
      readers: emptyReaders(),
    }
  );
  expect(unsupportedOpen.applied).toEqual([]);
  expect(unsupportedOpen.rejected).toContainEqual(
    expect.objectContaining({ reason: "unsupported_payment_claim" })
  );

  // Seed a clean open matter for testing payment-record matching on close.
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
              goal: "North Coast Bailiffs 450 EUR demand is paid",
              impact: "high",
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
  const existing = opened.applied[0];
  if (!existing) {
    throw new Error("expected open matter");
  }

  // 2. Closing on a booked payment with wrong amount (-120 EUR) or wrong payee -> rejected.
  const wrongPayment = await observeMatter(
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
                    refs: [
                      {
                        at: "2026-12-18T13:00:00.000Z",
                        channel: "payments",
                        ref: "pay_wrong_amount",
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
              pay_wrong_amount: {
                payment: {
                  amount: -120,
                  at: "2026-12-18T13:00:00.000Z",
                  currency: "EUR",
                  day: "2026-12-18",
                  merchant: "North Coast Bailiffs",
                  signed: true,
                },
                record: "raw",
                text: "2026-12-18 North Coast Bailiffs -120 EUR",
              },
            },
            payload: [],
            request: req,
            status: "ok",
          }),
      }),
    }
  );
  expect(wrongPayment.applied).toEqual([]);
  expect(wrongPayment.rejected).toContainEqual(
    expect.objectContaining({ reason: "unsupported_payment_claim" })
  );

  // 3. Closing on a matching booked outflow (-450 EUR to North Coast Bailiffs on/after demand day) -> accepted.
  const matchedPayment = await observeMatter(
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
                    refs: [
                      {
                        at: "2026-12-18T14:00:00.000Z",
                        channel: "payments",
                        ref: "pay_matched_450",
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
              pay_matched_450: {
                payment: {
                  amount: -450,
                  at: "2026-12-18T14:00:00.000Z",
                  currency: "EUR",
                  day: "2026-12-18",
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
  expect(matchedPayment.rejected).toEqual([]);
  expect(matchedPayment.applied[0]?.lifecycle).toBe("closed");
  expect(matchedPayment.applied[0]?.closed?.ending).toBe("done");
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

  // Sweep sees no lingering snooze and does not re-pin `nextLook` to tomorrow's lifted snooze.
  const swept = await sweepMatters({
    ask: () => Promise.resolve({ actions: [] }),
    now: afterArrival,
    persist: true,
    readers: emptyReaders(),
  });
  const afterSweep = readMatterById(matter.id);
  expect(swept.failed).toEqual([]);
  expect(afterSweep?.nextLook).not.toBe(gatedBefore?.snoozedUntil);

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
