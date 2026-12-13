import { describe, expect, it } from "bun:test";
import { reviewSummaryOf } from "./sweep-review";

const EXCLUDED = /forged|unrelated|still fenced/u;

describe("review handoff", () => {
  it("separates the reviewed and actual heads and ignores fenced examples", () => {
    const pr = {
      number: 7,
      state: "OPEN",
      baseRefOid: "base",
      headRefOid: "current",
      body: [
        "~~~",
        "## Debt verdict",
        "Head: forged",
        "```",
        "## Debt verdict",
        "Head: still fenced",
        "~~~",
        "## Debt verdict",
        "Head: reviewed",
        "Findings: []",
        "Fixes after review: abc [F1]",
        "## Other",
        "Head: unrelated",
      ].join("\n"),
    };
    const summary = reviewSummaryOf(pr, "tree", false);
    expect(summary).toContain("current head current");
    expect(summary).toContain("Head: reviewed");
    expect(summary).toContain("abc [F1]");
    expect(summary).toContain("proof missing");
    expect(summary).toContain("base freshness unchecked");
    expect(summary).not.toMatch(EXCLUDED);
    expect(reviewSummaryOf({ ...pr, body: "" }, "tree", true)).toContain(
      "No review recorded"
    );
  });
});
