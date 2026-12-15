import { describe, expect, test as it } from "bun:test";
import {
  canReuseHostedProof,
  hostedProofFromJobs,
  selectTrustedHostedRun,
} from "./hosted-proof";

const HEAD_SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);

describe("hosted proof consumption", () => {
  it("refuses hosted proof when the diff modifies the workflow or gate harness", () => {
    expect(canReuseHostedProof(["apps/server/src/core/clock.ts"])).toBe(true);
    expect(canReuseHostedProof(null)).toBe(false);
    expect(canReuseHostedProof([".github/workflows/portable.yml"])).toBe(false);
    expect(canReuseHostedProof(["scripts/gates/hosted-check.ts"])).toBe(false);
    expect(canReuseHostedProof(["scripts/gates/check.ts"])).toBe(false);
  });

  it("selects only trusted, unfiltered runs matching the exact commit SHA", () => {
    const filtered = {
      display_title: "Synthetic checks [filtered]",
      event: "workflow_dispatch",
      head_sha: HEAD_SHA,
      id: 101,
      path: ".github/workflows/portable.yml",
      status: "completed",
    };
    const wrongSha = {
      display_title: "Synthetic checks",
      event: "pull_request",
      head_sha: OTHER_SHA,
      id: 102,
      path: ".github/workflows/portable.yml",
      status: "completed",
    };
    const wrongWorkflow = {
      display_title: "Other",
      event: "pull_request",
      head_sha: HEAD_SHA,
      id: 103,
      path: ".github/workflows/other.yml",
      status: "completed",
    };
    const valid = {
      display_title: "Synthetic checks",
      event: "pull_request",
      head_sha: HEAD_SHA,
      id: 104,
      path: ".github/workflows/portable.yml",
      status: "completed",
    };
    expect(
      selectTrustedHostedRun([filtered, wrongSha, wrongWorkflow], HEAD_SHA)
    ).toBeUndefined();
    expect(
      selectTrustedHostedRun(
        [filtered, wrongSha, wrongWorkflow, valid],
        HEAD_SHA
      )?.id
    ).toBe(104);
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
