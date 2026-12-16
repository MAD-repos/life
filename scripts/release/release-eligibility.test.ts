import { describe, expect, test as it } from "bun:test";
import { release } from "./release-main-fixture";

/** The tick's waits, in seconds: a quiet main, and the most any due work waits under a stream of landings. */
const QUIET_S = 600;
const STARVE_S = 2700;
const MS_PER_S = 1000;

describe("release-eligibility", () => {
  it.concurrent("release-main-refuses-non-ff: a checkout that is not on main or does not fast-forward to it releases nothing and exits 1", async () => {
    // regression case: release-main-refuses-non-ff
    const result = await release({ diverged: true });
    expect(result.code).toBe(1);
    expect(result.deployed).toBe(false);
    expect(result.read("ff.failed")).toBe(result.head);
    expect(result.read("release.log")).toContain(
      "is not on main or does not fast-forward to it"
    );
  });

  it.concurrent("release-main: a touched target is released and its sha written", async () => {
    const result = await release({ diverged: false, priorRollbacks: 1 });
    expect(result.code).toBe(0);
    expect(result.deployed).toBe(true);
    expect(result.read("relay.released")).toBe(result.head);
    expect(result.read("relay.rollbacks")).toBe("");
    expect(result.calls).not.toContain("fake-fly-token");
  });

  it.concurrent("release-exact-sha-e2e-required: a failing headless check blocks every deploy", async () => {
    const result = await release({ diverged: false, checksFail: true });
    expect(result.deployed).toBe(false);
    expect(result.read("waiting")).toContain("release checks failed");
  });
});

describe("release-cadence", () => {
  it.concurrent("release-mac-busy-retries: an open agent turn holds the Mac swap without marking it failed", async () => {
    // regression case: release-mac-busy-retries
    const result = await release({ diverged: false, macBusy: true });
    expect(result.calls).toContain("build-and-swap");
    expect(result.read("mac.failed")).toBe("");
    expect(result.read("mac.released")).not.toBe(result.head);
    expect(result.read("waiting")).toContain("mac waits for open agent turns");
    expect(result.read("relay.released")).toBe(result.head);
  });

  it.concurrent("release-batches-quiet-main: a landing under 10 min old waits", async () => {
    const now = Math.floor(Date.now() / MS_PER_S);
    const result = await release({
      diverged: false,
      seenAt: now - QUIET_S + 60,
    });
    expect(result.deployed).toBe(false);
    expect(result.read("waiting")).toContain("main moved under 10 min ago");
    expect(Number(result.read("due.since"))).toBeGreaterThanOrEqual(now);
  });

  it.concurrent("release-never-starves: work due for 45 min is released while main keeps moving", async () => {
    // regression case: release-never-starves
    const now = Math.floor(Date.now() / MS_PER_S);
    const result = await release({
      diverged: false,
      seenAt: now,
      dueSince: now - STARVE_S,
    });
    expect(result.deployed).toBe(true);
    expect(result.read("relay.released")).toBe(result.head);
    expect(result.read("due.since")).toBe("");
  });
});
