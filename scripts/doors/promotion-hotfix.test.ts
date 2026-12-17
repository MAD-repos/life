import { describe, expect, it, setDefaultTimeout } from "bun:test";
import {
  advance,
  CASE_TIMEOUT_MS,
  coordinate,
  failNextBatch,
  landHotfix,
  landReviewed,
  rehearsalOf,
  repairs,
  step,
  tip,
} from "./promotion-rehearsal-fixture";
import { claimRepair, reportRepair } from "./promotion-repair";
import { readState, writeState } from "./promotion-state";

setDefaultTimeout(CASE_TIMEOUT_MS);

describe("promotion rehearsal: production moves", () => {
  it("keeps the active claim and attempt counts through an emergency fix", async () => {
    await using r = await rehearsalOf();
    await landReviewed(r, "bad.md", "bad");
    const batch = (await failNextBatch(r)).repair?.batch ?? "";
    await coordinate(r, "first", "unrepaired", [
      { id: "a", status: "unfixed" },
    ]);
    await step(r);
    await claimRepair(r.common, batch, "second", r.clock);
    const before = await readState(r.common);
    const emergency = await landHotfix(r);
    expect((await step(r, true)).repair).toStrictEqual(before.repair);
    const fix = await landReviewed(r, "bad.md", "fixed");
    await reportRepair(r.common, {
      batch,
      by: "second",
      outcome: "repaired",
      causes: JSON.stringify([{ id: "a", status: "fixed", landed: [fix] }]),
    });
    await step(r);
    const pinned = await step(r);
    expect(pinned.base).toBe(emergency);
    expect(pinned.candidate).toBe(tip(r, "main"));
    expect(pinned.repair?.causes[0]).toMatchObject({ attempts: 2, failed: 1 });
    expect(pinned.repair?.rounds).toBe(2);
    expect(repairs(r)).toHaveLength(2);
  });

  it("keeps the interval and retry state across a no-op", async () => {
    await using r = await rehearsalOf();
    advance(r);
    const saved = {
      lastStart: r.clock,
      infra: 1,
      autofixedFrom: tip(r, "main"),
    };
    await writeState(r.common, { ...saved, phase: "idle" }, r.clock);
    expect(await step(r)).toMatchObject(saved);
    await landReviewed(r, "next.md", "next");
    expect((await step(r)).phase).toBe("idle");
    expect(r.runs).toHaveLength(0);
  });
  it("does not start an empty batch after a production-only fold", async () => {
    await using r = await rehearsalOf();
    await landHotfix(r);
    await step(r, true);
    expect((await step(r, true)).note).toBe("nothing to promote");
    expect(r.runs).toHaveLength(0);
  });
});
