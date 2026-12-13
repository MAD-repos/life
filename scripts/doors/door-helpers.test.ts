import { describe, expect, it, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { BuilderCommit } from "./door-helpers";
import {
  checkFocusedReview,
  findUntickedCheckboxes,
  focusedReviewSectionOf,
  parseMarkdown,
  reviewSectionOf,
  unfencedLines,
} from "./door-helpers";

const LOCAL_GRAMMAR = /\b(?:const|let|var)\s+(?:NONE|HEADING|PREFIX)\s*=/u;
const SHA_LEN = 40;
const BASE = "1".repeat(SHA_LEN);
const HEAD = "a".repeat(SHA_LEN);
const BUILDER_COMMIT: BuilderCommit = {
  message:
    "Implement change\n\nAgent-Model: openai/gpt-6.3-astra\nAgent-Thread: builder-session-1 (Build)\nAgent-Step: build",
  sha: HEAD,
};

const validReviewBody = (extra = ""): string =>
  [
    "## Focused review",
    "Reviewer: openai/gpt-6.3-astra",
    "Reviewer session: reviewer-session-2",
    "Target ref: origin/main",
    `Reviewed target: origin/main ${BASE}`,
    `Reviewed base: ${BASE}`,
    `Reviewed head: ${HEAD}`,
    "Checks: bun test scripts/doors/door-helpers.test.ts (pass)",
    "Coverage / Gaps: full diff + callers/tests checked; no gaps",
    "Result: clear",
    ...(extra ? [extra] : []),
  ].join("\n");

// Regression case: merge-door-markdown-hardening
test("merge-door-markdown-hardening: focused review section stops at next H2, ignores fences and rejects duplicates", () => {
  const section = focusedReviewSectionOf(
    unfencedLines(
      "Before\n## Focused review\n### Notes\nResult: clear\n## After\nFollow-up: #7000"
    )
  );
  expect(section.hasReview).toBe(true);
  expect(section.count).toBe(1);
  expect(section.review.map((line) => line.text)).toEqual([
    "### Notes",
    "Result: clear",
  ]);
  expect(section.outside.map((line) => line.text)).toEqual([
    "Before",
    "## After",
    "Follow-up: #7000",
  ]);
  expect(focusedReviewSectionOf(unfencedLines("Summary")).hasReview).toBe(
    false
  );
  expect(
    focusedReviewSectionOf(
      unfencedLines(
        "## Focused review\nResult: blocked\n## Focused review\nResult: clear"
      )
    ).count
  ).toBe(2);

  // Historical reader supports both focused review and legacy debt verdict.
  expect(
    reviewSectionOf(unfencedLines("## Focused review\nResult: clear")).kind
  ).toBe("focused");
  expect(
    reviewSectionOf(unfencedLines("## Debt verdict\nVerdict: debt reduced"))
      .kind
  ).toBe("legacy");
  expect(reviewSectionOf(unfencedLines("Summary")).kind).toBe("none");
});

test("merge-door-markdown-hardening: merge-pr imports its NONE, HEADING and PREFIX grammar", () => {
  const source = readFileSync(
    new URL("./merge-pr.ts", import.meta.url),
    "utf8"
  );
  expect(source).not.toMatch(LOCAL_GRAMMAR);
});

// Regression case: merge-door-bold-bullet-items
test("merge-door-bold-bullet-items: bold bulleted fields and P0-P2 blockers are parsed reliably", () => {
  const boldBody = [
    "## Focused review",
    "- **Reviewer:** openai/gpt-6.3-astra",
    "- **Reviewer session:** reviewer-session-2",
    "- **Target ref:** main",
    `- **Reviewed target:** main ${BASE}`,
    `- **Reviewed base:** ${BASE}`,
    `- **Reviewed head:** ${HEAD}`,
    "- **Checks:** bun run check passed (0 failed)",
    "- **Coverage / Gaps:** full diff, callers and tests checked; gaps: none",
    "- **Result:** clear",
  ].join("\n");
  expect(
    checkFocusedReview(unfencedLines(boldBody), {
      baseOid: BASE,
      baseRefName: "main",
      builderCommits: [BUILDER_COMMIT],
      headRefOid: HEAD,
      mergeBaseOid: BASE,
    }).errors
  ).toEqual([]);

  const withBlocker = validReviewBody("- **P1**: stale guard still reachable");
  expect(
    checkFocusedReview(unfencedLines(withBlocker), {
      baseOid: BASE,
      baseRefName: "main",
      builderCommits: [BUILDER_COMMIT],
      headRefOid: HEAD,
      mergeBaseOid: BASE,
    }).errors.join("\n")
  ).toContain("unresolved blocking finding");

  const withNonBlocking = validReviewBody(
    "- **P3**: tiny cleanup note\nDrift: unrelated.ts:10 — pre-existing"
  );
  expect(
    checkFocusedReview(unfencedLines(withNonBlocking), {
      baseOid: BASE,
      baseRefName: "main",
      builderCommits: [BUILDER_COMMIT],
      headRefOid: HEAD,
      mergeBaseOid: BASE,
    }).errors
  ).toEqual([]);
});

describe("merge-door-mixed-fences", () => {
  it("blocks unfinished issue fences without counting examples in closed blocks", () => {
    for (const fence of ["~~~", "```"]) {
      const body = `- [x] a #1\n${fence}\n- [ ] b`;
      expect(findUntickedCheckboxes(body)).toStrictEqual([
        { line: 2, text: "Unclosed Markdown fence in issue body" },
      ]);
      expect(findUntickedCheckboxes(`${body}\n${fence}`)).toStrictEqual([]);
    }
  });
  it("merge-door-mixed-fences: only a matching closer ends a fenced example", () => {
    for (const [open, other] of [
      ["~~~", "```"],
      ["```", "~~~"],
    ] as const) {
      const body = [open, other, "## Focused review", "Result: clear"].join(
        "\n"
      );
      expect(parseMarkdown(body).hasOpenFence).toBe(true);
      const closed = parseMarkdown(`${body}\n${open}${open}\nvisible`);
      expect(closed.hasOpenFence).toBe(false);
      expect(focusedReviewSectionOf(closed.lines).hasReview).toBe(false);
      expect(closed.lines.map(({ text }) => text)).toStrictEqual(["visible"]);
    }
  });
});
