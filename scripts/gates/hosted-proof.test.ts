import { describe, expect, test as it } from "bun:test";
import type { HostedRunRecord } from "./hosted-proof";
import {
  canReuseHostedProof,
  hostedProofFromJobs,
  selectTrustedHostedRun,
} from "./hosted-proof";

const SHA_LEN = 40;
const HEAD_SHA = "a".repeat(SHA_LEN);
const OTHER_SHA = "b".repeat(SHA_LEN);
const RUN_IDS = {
  filtered: 101,
  scoped: 105,
  valid: 104,
  wrongSha: 102,
  wrongWorkflow: 103,
} as const;
const makeRun = (
  id: number,
  title: string,
  opts?: { event?: string; path?: string; sha?: string }
): HostedRunRecord => ({
  display_title: title,
  event: opts?.event ?? "pull_request",
  head_sha: opts?.sha ?? HEAD_SHA,
  id,
  path: opts?.path ?? ".github/workflows/portable.yml",
  status: "completed",
});

describe("hosted proof consumption", () => {
  it("refuses hosted proof when the diff modifies the workflow or gate harness", () => {
    expect(canReuseHostedProof(["apps/server/src/core/clock.ts"])).toBe(true);
    expect(canReuseHostedProof(null)).toBe(false);
    expect(canReuseHostedProof([".github/workflows/portable.yml"])).toBe(false);
    expect(canReuseHostedProof(["scripts/gates/hosted-check.ts"])).toBe(false);
    expect(canReuseHostedProof(["scripts/gates/hosted-plan.ts"])).toBe(false);
    expect(canReuseHostedProof(["scripts/gates/hosted-digest.ts"])).toBe(false);
    expect(canReuseHostedProof(["scripts/gates/check.ts"])).toBe(false);
  });

  it("selects only trusted, unfiltered runs matching the exact commit SHA", () => {
    const filtered = makeRun(RUN_IDS.filtered, "Synthetic checks [filtered]", {
      event: "workflow_dispatch",
    });
    const wrongSha = makeRun(RUN_IDS.wrongSha, "Synthetic checks", {
      sha: OTHER_SHA,
    });
    const wrongWorkflow = makeRun(RUN_IDS.wrongWorkflow, "Other", {
      path: ".github/workflows/other.yml",
    });
    const valid = makeRun(RUN_IDS.valid, "Synthetic checks");
    expect(
      selectTrustedHostedRun([filtered, wrongSha, wrongWorkflow], HEAD_SHA)
    ).toBeUndefined();
    expect(
      selectTrustedHostedRun(
        [filtered, wrongSha, wrongWorkflow, valid],
        HEAD_SHA
      )?.id
    ).toBe(RUN_IDS.valid);
  });

  it("accepts scoped PR runs only for matching base and non-full checks", () => {
    const scoped = makeRun(RUN_IDS.scoped, "Life CI [scoped:58bee7e8]");
    expect(
      selectTrustedHostedRun([scoped], HEAD_SHA, {
        baseRef: "58bee7e8deadbeef",
        isFull: false,
      })?.id
    ).toBe(scoped.id);
    expect(
      selectTrustedHostedRun([scoped], HEAD_SHA, {
        baseRef: "58bee7e8deadbeef",
        isFull: true,
      })
    ).toBeUndefined();
    expect(
      selectTrustedHostedRun([scoped], HEAD_SHA, {
        baseRef: "99999999deadbeef",
        isFull: false,
      })
    ).toBeUndefined();
  });

  it("maps only successful hosted jobs to their exact synthetic steps and never includes private steps", () => {
    const proof = hostedProofFromJobs(42, [
      {
        conclusion: "success",
        name: "Static checks (Linux)",
        status: "completed",
      },
      {
        conclusion: "success",
        name: "Voice tests (Linux)",
        status: "completed",
      },
      {
        conclusion: "failure",
        name: "Server & script tests (macOS)",
        status: "completed",
      },
      {
        conclusion: "success",
        name: "check (apple, ubuntu-24.04)",
        status: "completed",
      },
    ]);
    expect(proof?.runId).toBe(42);
    expect(proof?.groups).toStrictEqual(["static", "voice"]);
    expect(proof?.steps.has("biome")).toBe(true);
    expect(proof?.steps.has("voice test")).toBe(true);
    expect(proof?.steps.has("test")).toBe(false);
    expect(proof?.steps.has("xcodebuild")).toBe(false);
    expect(proof?.steps.has("scrub")).toBe(false);
    expect(proof?.steps.has("baselines")).toBe(false);
    expect(proof?.steps.has("voice eval")).toBe(false);
  });
});
