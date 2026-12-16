// The promotion rehearsal's repair cases: autofix, one coordinator per batch, rounds, attribution, launches, infrastructure.
import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  advance,
  CASE_TIMEOUT_MS,
  CLAIM_WAIT_MINUTES,
  coordinate,
  failNextBatch,
  failRecheck,
  fakeSha,
  finishRun,
  landReviewed,
  promoteNextBatch,
  RUN_LOOKUP_WAIT_MINUTES,
  rehearsalOf,
  repairs,
  SILENT_COORDINATOR_MINUTES,
  step,
  tip,
} from "./promotion-rehearsal-fixture";
import { claimRepair, reportRepair } from "./promotion-repair";
import { readState } from "./promotion-state";

setDefaultTimeout(CASE_TIMEOUT_MS);

describe("promotion rehearsal: repair", () => {
  it("retries a runner fault once, then collects evidence and launches one coordinator a duplicate cannot claim", async () => {
    await using r = await rehearsalOf();
    r.autofixPatch = "diff --git a/bad.md b/bad.md\n";
    await landReviewed(r, "bad.md", "bad");
    advance(r);
    await step(r);
    // A runner fault reruns the missing jobs once, without a model.
    finishRun(r, "cancelled", "Voice tests (Linux)");
    expect((await step(r)).rerun).toBe(true);
    finishRun(r, "failure", "Server & script tests (Linux)");
    const failed = await step(r);
    expect(failed.phase).toBe("repairing");
    expect(failed.repair?.batch).toBe(failed.candidate);
    expect(repairs(r)).toHaveLength(1);
    expect(repairs(r)[0]).toContain("[coordinate]");
    const evidence = failed.repair?.evidence ?? "";
    expect(await Bun.file(join(evidence, "failure.md")).exists()).toBe(true);
    expect(await Bun.file(join(evidence, "autofix.patch")).text()).toContain(
      "bad.md"
    );
    // The coordinator claims; a duplicate coordinator is refused.
    const batch = failed.repair?.batch ?? "";
    await claimRepair(r.common, batch, "thread-1", r.clock);
    await expect(claimRepair(r.common, batch, "thread-dup")).rejects.toThrow(
      "already claimed"
    );
    expect(r.mails).toHaveLength(0);
  });
});

describe("promotion rehearsal: repair pinned batch", () => {
  it("keeps the failed batch pinned while main moves, runs one coordinator and promotes one combined recheck", async () => {
    await using r = await rehearsalOf();
    const before = tip(r, "production");
    await landReviewed(r, "bad.md", "bad");
    const failed = await failNextBatch(r);
    const batch = failed.repair?.batch ?? "";
    await claimRepair(r.common, batch, "thread-1", r.clock);
    // Builders keep landing; the promoter starts nothing new and counts nothing.
    const runs = r.runs.length;
    await landReviewed(r, "feature.md", "unrelated feature");
    advance(r);
    const waiting = await step(r);
    expect(waiting.phase).toBe("repairing");
    expect(waiting.repair?.rounds).toBe(0);
    expect(r.runs).toHaveLength(runs);
    expect(repairs(r)).toHaveLength(1);
    // The coordinator lands a fix through main and reports.
    const fix = await landReviewed(r, "bad.md", "fixed");
    const report = {
      batch,
      by: "thread-1",
      causes: JSON.stringify([
        { id: "server-test", landed: [fix], status: "fixed", workers: ["w-1"] },
      ]),
      outcome: "repaired",
    };
    await reportRepair(r.common, report);
    // A repeated identical report (a lost response) changes nothing; another report or reporter is refused.
    await reportRepair(r.common, report);
    await expect(
      reportRepair(r.common, { ...report, outcome: "unrepaired" })
    ).rejects.toThrow("already reported");
    await expect(
      reportRepair(r.common, { ...report, by: "thread-dup" })
    ).rejects.toThrow("Only the coordinator that claimed");
    expect(
      (await readState(r.common)).repair?.causes[0]?.workers
    ).toStrictEqual(["w-1"]);
    // One combined recheck at once (no interval wait), including the later feature.
    await step(r);
    const recheck = await step(r);
    expect(recheck.phase).toBe("hosted");
    expect(recheck.candidate).toBe(tip(r, "main"));
    expect(r.runs).toHaveLength(runs + 1);
    finishRun(r, "success");
    const promoted = await step(r);
    expect(promoted.phase).toBe("idle");
    expect(promoted.repair).toBeUndefined();
    expect(tip(r, "production")).toBe(fix);
    expect(tip(r, "production")).not.toBe(before);
    expect(r.mails).toHaveLength(0);
  });
});

describe("promotion rehearsal: repair escalation", () => {
  it("escalates once after two unsuccessful attempts and resumes after a real fix", async () => {
    await using r = await rehearsalOf();
    const before = tip(r, "production");
    await landReviewed(r, "bad.md", "bad");
    await failNextBatch(r);
    const attempt = await landReviewed(r, "try.md", "attempt one");
    await coordinate(r, "thread-1", "repaired", [
      { id: "server-test", landed: [attempt], status: "fixed" },
    ]);
    const second = await failRecheck(r);
    expect(second.phase).toBe("repairing");
    expect(second.repair?.rounds).toBe(1);
    expect(repairs(r)).toHaveLength(2);
    expect(repairs(r)[1]).toContain("round 2");
    // The same cause recurred and the second coordinator gives up on it: two failed attempts stop the loop once.
    await coordinate(r, "thread-2", "unrepaired", [
      { id: "server-test", status: "unfixed" },
    ]);
    const stopped = await step(r);
    expect(stopped.phase).toBe("escalated");
    expect(r.mails).toHaveLength(1);
    advance(r);
    await step(r);
    expect(repairs(r)).toHaveLength(2);
    expect(r.mails).toHaveLength(1);
    expect(tip(r, "production")).toBe(before);
    // Resumed after a real fix, the batch includes the fix and everything after it.
    await writeFile(
      join(r.common, "life-promotion.json"),
      JSON.stringify({
        ...(await readState(r.common)),
        phase: "idle",
        repair: undefined,
      })
    );
    const fixed = await landReviewed(r, "bad.md", "fixed");
    const resumed = await promoteNextBatch(r);
    expect(tip(r, "production")).toBe(fixed);
    expect(resumed.repair).toBeUndefined();
  });
});

describe("promotion rehearsal: repair attribution", () => {
  it("counts attempts per cause: unrelated failures in later work never stop the loop, and an unlanded fix fails", async () => {
    await using r = await rehearsalOf();
    await landReviewed(r, "bad.md", "bad");
    await failNextBatch(r);
    // Round 1 claims a fix that never reached main: that cause failed once, and a new round starts.
    await coordinate(r, "thread-1", "repaired", [
      { id: "a", landed: [fakeSha("d")], status: "fixed" },
    ]);
    const unlanded = await step(r);
    expect(unlanded.repair?.causes[0]).toMatchObject({
      failed: 1,
      status: "unfixed",
    });
    expect(repairs(r)).toHaveLength(2);
    // Round 2 fixes A; the recheck fails on new work (cause B); round 3 fixes B; the recheck then passes.
    const fixA = await landReviewed(r, "bad.md", "fixed");
    await coordinate(r, "thread-2", "repaired", [
      { id: "a", landed: [fixA], status: "fixed" },
    ]);
    await landReviewed(r, "new.md", "new work breaks something else");
    await failRecheck(r);
    const fixB = await landReviewed(r, "new.md", "fixed too");
    await coordinate(r, "thread-3", "repaired", [
      { id: "b", landed: [fixB], status: "fixed" },
    ]);
    await step(r);
    await step(r);
    finishRun(r, "success");
    await step(r);
    expect(tip(r, "production")).toBe(fixB);
    expect(r.mails).toHaveLength(0);
  });

  it("relaunches a claimed coordinator that never reports", async () => {
    await using r = await rehearsalOf();
    await landReviewed(r, "bad.md", "bad");
    const failed = await failNextBatch(r);
    await claimRepair(
      r.common,
      failed.repair?.batch ?? "",
      "thread-1",
      r.clock
    );
    advance(r, SILENT_COORDINATOR_MINUTES);
    const relaunched = await step(r);
    expect(relaunched.repair?.launches).toBe(2);
    expect(relaunched.repair?.claimedBy).toBeUndefined();
    expect(repairs(r)).toHaveLength(2);
  });
});

describe("promotion rehearsal: deterministic autofix", () => {
  it("lands the formatters' fix and rechecks before any model, once per lineage", async () => {
    await using r = await rehearsalOf();
    await landReviewed(r, "style.ts", "unformatted");
    r.autofixFile = "style.ts";
    const fixed = await failNextBatch(r);
    expect(fixed.phase).toBe("idle");
    expect(fixed.autofixedFrom).toBeDefined();
    // The recheck pins main at once and passes: no model ran.
    await step(r);
    finishRun(r, "success");
    await step(r);
    expect(tip(r, "production")).toBe(tip(r, "main"));
    expect(r.agents).toHaveLength(0);
  });

  it("hands a failure the formatters could not fix to one coordinator", async () => {
    await using r = await rehearsalOf();
    await landReviewed(r, "style.ts", "unformatted");
    r.autofixFile = "style.ts";
    await failNextBatch(r);
    const still = await failRecheck(r);
    expect(still.phase).toBe("repairing");
    expect(repairs(r)).toHaveLength(1);
  });
});

describe("promotion rehearsal: repair launches", () => {
  it("retries an unclaimed or failed coordinator launch without duplicating it, then escalates", async () => {
    await using r = await rehearsalOf();
    await landReviewed(r, "bad.md", "bad");
    r.agentFailures = 1;
    const down = await failNextBatch(r);
    expect(down.phase).toBe("repairing");
    expect(down.repair?.launches).toBe(1);
    expect(repairs(r)).toHaveLength(0);
    // Restarts before the claim window: no relaunch.
    await step(r);
    await step(r);
    expect(repairs(r)).toHaveLength(0);
    advance(r, CLAIM_WAIT_MINUTES);
    const relaunched = await step(r);
    expect(relaunched.repair?.launches).toBe(2);
    expect(repairs(r)).toHaveLength(1);
    // That launch was lost (never claims): one more, then escalate.
    advance(r, CLAIM_WAIT_MINUTES);
    await step(r);
    expect(repairs(r)).toHaveLength(2);
    advance(r, CLAIM_WAIT_MINUTES);
    expect((await step(r)).phase).toBe("escalated");
    expect(repairs(r)).toHaveLength(2);
    expect(r.mails).toHaveLength(1);
  });
});

describe("promotion rehearsal: repair infrastructure", () => {
  it("retries infrastructure failures on the same snapshot without a model", async () => {
    await using r = await rehearsalOf();
    await landReviewed(r, "j.md", "j");
    advance(r);
    const started = await step(r);
    // The run never appears (lost dispatch): retry the same candidate.
    r.runs.length = 0;
    advance(r, RUN_LOOKUP_WAIT_MINUTES);
    const retry = await step(r);
    expect(retry.phase).toBe("approval");
    expect(retry.infra).toBe(1);
    const again = await step(r);
    expect(again.phase).toBe("hosted");
    expect(again.candidate).toBe(started.candidate);
    finishRun(r, "success");
    await step(r);
    expect(tip(r, "production")).toBe(started.candidate ?? "");
    expect(r.agents).toHaveLength(0);
  });
});
