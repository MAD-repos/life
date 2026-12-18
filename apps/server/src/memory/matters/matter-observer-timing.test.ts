import { afterEach, describe, expect, it } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import type { MatterNow, RawRef } from "../../records/matter-event";
import { matterNowFixture } from "../../test-data/test-matters";
import { ZONES } from "../store/memory-paths";
import type { BuildOutcome } from "./matter-observer-actions";
import { buildObserverAction, ObserverAction } from "./matter-observer-actions";

const AT = "2026-12-02T10:00:00.000Z";
const source: RawRef = {
  at: AT,
  quote: "Please send the invoice",
  ref: "msg:whatsapp|timing",
};
const build = (
  over: Partial<ObserverAction>,
  existing?: MatterNow
): BuildOutcome =>
  buildObserverAction(
    ObserverAction.parse({
      ...(existing
        ? { action: "revise", id: existing.id }
        : {
            action: "open",
            evidence: "strong",
            goal: "Send the invoice",
            impact: "medium",
            matterKey: "send-invoice",
            steps: [
              { kind: "to_do", ref: source.ref, text: "Send the invoice" },
            ],
            title: "Send invoice",
          }),
      sources: [source],
      ...over,
    }),
    {
      at: AT,
      byId: new Map(existing ? [[existing.id, existing]] : []),
      items: [],
      lookup: [],
      nowMs: Date.parse(AT),
      policyHashOf: () => "test-policy",
      readInRun: new Map([[source.ref, { text: source.quote }]]),
      roundNotes: new Map(),
    }
  );
const nextLook = (
  over: Partial<ObserverAction>,
  existing?: MatterNow
): string | null | undefined => {
  const result = build(over, existing);
  if ("rejection" in result) {
    throw new Error(result.rejection.reason);
  }
  return result.drafts.find((e) => e.kind === "opened" || e.kind === "revised")
    ?.nextLook;
};

describe("observer timing validation", () => {
  it.each(["2026-12-02T09:59:00Z", AT])(
    "matter-deadline-passed: preserve overdue deadline %s without writing a past nextLook",
    (deadline) => {
      const result = build({ deadline });
      if ("rejection" in result) {
        throw new Error(result.rejection.reason);
      }
      const opened = result.drafts.find((e) => e.kind === "opened");
      expect(opened?.deadline).toBe(deadline);
      expect(opened?.nextLook).toBeUndefined();
    }
  );
  it.each(["2026-12-02T09:59:00Z", AT, "2027-01-01T10:01:00Z"])(
    "matter-next-look-bounds: refuse %s",
    (look) => {
      expect(build({ nextLook: look })).toMatchObject({
        rejection: { reason: "next_check_out_of_range" },
      });
    }
  );
  it.each([
    ["2026-12-02T10:01:00Z", "2026-12-02T10:15:00.000Z"],
    ["2027-01-01T10:00:00Z", "2027-01-01T10:00:00.000Z"],
  ])("matter-next-look-bounds: clamp %s to %s", (look, expected) => {
    expect(nextLook({ nextLook: look })).toBe(expected);
  });
});

describe("observer deadline scheduling", () => {
  it.each([
    [
      "2026-12-03T10:00:00Z",
      "2026-12-04T10:00:00Z",
      "2026-12-03T10:00:00.000Z",
    ],
    [
      "2026-12-02T10:05:00Z",
      "2026-12-02T10:01:00Z",
      "2026-12-02T10:05:00.000Z",
    ],
  ])(
    "matter-next-look-deadline-clamp: %s bounds %s",
    (deadline, look, expected) => {
      expect(nextLook({ deadline, nextLook: look })).toBe(expected);
    }
  );
  it.each([
    ["2026-12-05T10:00:00Z", "2026-12-04T10:00:00.000Z"],
    ["2027-03-01T10:00:00Z", "2027-01-01T10:00:00.000Z"],
    ["2026-12-02T10:05:00Z", undefined],
    ["2026-12-03T10:15:00Z", undefined],
  ])("matter-deadline-default-look: %s schedules %s", (deadline, expected) => {
    expect(nextLook({ deadline })).toBe(expected);
  });
});

describe("observer timing on revisions", () => {
  const existing = matterNowFixture({
    deadline: "2026-12-05T10:00:00Z",
    id: "matter_0000000000a1",
    nextLook: "2026-12-03T10:00:00Z",
    primary: source,
    steps: [{ ref: source.ref }],
  });
  it("matter-next-look-deadline-clamp: an existing deadline also bounds a revised look", () => {
    expect(nextLook({ nextLook: "2026-12-06T10:00:00Z" }, existing)).toBe(
      "2026-12-05T10:00:00.000Z"
    );
  });
  it("matter-deadline-passed: an inherited past deadline permits revisions and never clamps a future look", () => {
    const overdue = { ...existing, deadline: "2026-12-01T10:00:00Z" };
    expect(nextLook({}, overdue)).toBeUndefined();
    expect(nextLook({ nextLook: "2026-12-02T10:01:00Z" }, overdue)).toBe(
      "2026-12-02T10:15:00.000Z"
    );
  });
  it("matter-deadline-default-look: clearing a look still leaves the deadline's day-before look", () => {
    const cleared: Partial<ObserverAction> = JSON.parse('{"nextLook":null}');
    expect(nextLook(cleared, existing)).toBe("2026-12-04T10:00:00.000Z");
    expect(
      nextLook({ ...cleared, deadline: "2026-12-02T10:05:00Z" }, existing)
    ).toBeNull();
  });
  it("keeps an active snooze and leaves an unrelated revision's existing look alone", () => {
    expect(nextLook({}, existing)).toBeUndefined();
    expect(
      nextLook(
        { nextLook: "2026-12-02T10:01:00Z" },
        { ...existing, snoozedUntil: "2026-12-04T10:00:00Z" }
      )
    ).toBe("2026-12-04T10:00:00Z");
  });
  describe("date-only deadlines, mistakenly past deadlines, and askAgainAt bounds", () => {
    const originalZones = readFileSync(ZONES, "utf8");
    afterEach(() => {
      writeFileSync(ZONES, originalZones);
    });

    it("normalizes a date-only deadline using zoneAt(primary.at), not zoneNow()", () => {
      // Historical move: Asia/Bangkok (+07:00) on 2026-11-01, later moved to America/New_York (-05:00) on 2026-12-01.
      writeFileSync(
        ZONES,
        [
          JSON.stringify({
            from: "2026-11-01T00:00:00Z",
            schemaVersion: 1,
            source: "photos",
            tz: "Asia/Bangkok",
          }),
          JSON.stringify({
            from: "2026-12-01T00:00:00Z",
            schemaVersion: 1,
            source: "photos",
            tz: "America/New_York",
          }),
        ].join("\n") + "\n"
      );
      const bangkokSource: RawRef = {
        at: "2026-11-15T08:00:00.000Z",
        quote: "Please send the invoice",
        ref: "msg:whatsapp|bangkok-timing",
      };
      const outcome = buildObserverAction(
        ObserverAction.parse({
          action: "open",
          deadline: "2026-12-04",
          evidence: "strong",
          goal: "Send the signed form",
          impact: "medium",
          matterKey: "signed-form-bkk",
          sources: [bangkokSource],
          steps: [
            {
              due: "2026-12-04",
              kind: "to_do",
              ref: bangkokSource.ref,
              text: "Send the signed form",
            },
          ],
          title: "Send the signed form",
        }),
        {
          at: AT,
          byId: new Map(),
          items: [],
          lookup: [],
          nowMs: Date.parse(AT),
          policyHashOf: () => "test-policy",
          readInRun: new Map([
            [bangkokSource.ref, { text: bangkokSource.quote }],
          ]),
          roundNotes: new Map(),
        }
      );
      if ("rejection" in outcome) {
        throw new Error(outcome.rejection.reason);
      }
      const opened = outcome.drafts.find((d) => d.kind === "opened");
      // End of 2026-12-04 in Asia/Bangkok (+07:00) is 2026-12-04T16:59:59.999Z (NOT 2026-12-05T04:59:59.999Z in America/New_York).
      expect(opened?.deadline).toBe("2026-12-04T16:59:59.999Z");
    });

    it("mistakenly past deadline: preserves past deadline without past nextLook, rejects past askAgainAt with recorded reason, accepts soon future askAgainAt", () => {
      const badPast = build({
        askAgainAt: "2026-12-02T09:00:00Z",
        deadline: "2026-11-30T18:00:00Z",
      });
      if ("rejection" in badPast) {
        throw new Error(badPast.rejection.reason);
      }
      const openedBad = badPast.drafts.find((d) => d.kind === "opened");
      expect(openedBad?.deadline).toBe("2026-11-30T18:00:00Z");
      expect(openedBad?.nextLook).toBeUndefined();
      expect(openedBad?.askAgainAt).toBeUndefined();
      expect(badPast.rejections).toContainEqual(
        expect.objectContaining({ reason: "ask_again_out_of_range" })
      );

      const goodFuture = build({
        askAgainAt: "2026-12-02T12:00:00Z",
        deadline: "2026-11-30T18:00:00Z",
      });
      if ("rejection" in goodFuture) {
        throw new Error(goodFuture.rejection.reason);
      }
      const openedGood = goodFuture.drafts.find((d) => d.kind === "opened");
      expect(openedGood?.askAgainAt).toBe("2026-12-02T12:00:00Z");
      expect(goodFuture.rejections).toBeUndefined();
    });

    it("validates askAgainAt against the earliest open step due as well as the matter deadline, recording ask_again_out_of_range on violation", () => {
      const withEarlyStep = matterNowFixture({
        deadline: "2026-12-10T18:00:00Z",
        id: "matter_0000000000a2",
        primary: source,
        steps: [
          {
            due: "2026-12-03T12:00:00Z",
            ref: source.ref,
          },
        ],
      });
      // Between step due (Dec 3 12:00) and matter deadline (Dec 10 18:00) -> rejected with recorded reason!
      const tooLate = build(
        { askAgainAt: "2026-12-04T09:00:00Z" },
        withEarlyStep
      );
      if ("rejection" in tooLate) {
        throw new Error(tooLate.rejection.reason);
      }
      const revisedLate = tooLate.drafts.find((d) => d.kind === "revised");
      expect(revisedLate?.askAgainAt).toBeUndefined();
      expect(tooLate.rejections).toContainEqual(
        expect.objectContaining({
          id: withEarlyStep.id,
          reason: "ask_again_out_of_range",
        })
      );

      // Strictly before earliest open step due (Dec 3 12:00) -> accepted!
      const inTime = build(
        { askAgainAt: "2026-12-03T09:00:00Z" },
        withEarlyStep
      );
      if ("rejection" in inTime) {
        throw new Error(inTime.rejection.reason);
      }
      const revisedInTime = inTime.drafts.find((d) => d.kind === "revised");
      expect(revisedInTime?.askAgainAt).toBe("2026-12-03T09:00:00Z");
      expect(inTime.rejections).toBeUndefined();
    });
  });
});
