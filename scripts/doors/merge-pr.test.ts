import { describe, expect, it, test } from "bun:test";
import { checkRetiringMerge } from "../gates/retiring";
import { execGhWithRetry, isRateLimitError } from "./door-helpers";
import type { PrMergeInput } from "./merge-pr";
import { checkPrForMerge, isOpenIssueJson } from "./merge-pr";

const SHORT_LEN = 12;
const BASE = "1111111111111111111111111111111111111111";
const HEAD = "abcdef1234567890abcdef1234567890abcdef12";
const OTHER_SHA = "2222222222222222222222222222222222222222";
const ALL_OPEN = () => true;
const BUILDER_SESSION = "fixture-builder-session";
const REVIEWER_SESSION = "fixture-reviewer-session";

const DEFAULT_COMMITS = [
  {
    message: `Implement change\n\nAgent-Model: openai/gpt-6.3-astra (effort: medium)\nAgent-Thread: ${BUILDER_SESSION} (Build PR)\nAgent-Step: build`,
    sha: HEAD,
  },
];

const OMIT = Symbol("omit");
type FieldOpt = string | typeof OMIT;

interface ReviewOverrides {
  checks?: FieldOpt;
  coverage?: FieldOpt;
  result?: FieldOpt;
  reviewedBase?: FieldOpt;
  reviewedHead?: FieldOpt;
  reviewedTarget?: FieldOpt;
  reviewer?: FieldOpt;
  reviewerSession?: FieldOpt;
  targetRef?: FieldOpt;
}

const validReview = (overrides: ReviewOverrides = {}, extra = ""): string => {
  const entries: [string, FieldOpt][] = [
    ["Reviewer", overrides.reviewer ?? "openai/gpt-6.3-astra"],
    ["Reviewer session", overrides.reviewerSession ?? REVIEWER_SESSION],
    ["Target ref", overrides.targetRef ?? "origin/main"],
    ["Reviewed target", overrides.reviewedTarget ?? `origin/main ${BASE}`],
    ["Reviewed base", overrides.reviewedBase ?? BASE],
    ["Reviewed head", overrides.reviewedHead ?? HEAD],
    ["Checks", overrides.checks ?? "bun run check passed"],
    [
      "Coverage / Gaps",
      overrides.coverage ?? "full diff + callers/tests checked; no gaps",
    ],
    ["Result", overrides.result ?? "clear"],
  ];
  return [
    "## Focused review",
    ...entries
      .filter((entry): entry is [string, string] => entry[1] !== OMIT)
      .map(([name, value]) => `${name}: ${value}`),
    ...(extra ? [extra] : []),
  ].join("\n");
};

const validBody = (
  before = "",
  overrides: ReviewOverrides = {},
  extra = ""
): string =>
  `${before ? `${before}\n\n` : ""}Summary.\n\n${validReview(overrides, extra)}\n`;

const check = (body: string, opts: Partial<Omit<PrMergeInput, "body">> = {}) =>
  checkPrForMerge({
    baseOid: opts.baseOid ?? BASE,
    baseRefName: opts.baseRefName ?? "main",
    body,
    builderCommits:
      "builderCommits" in opts ? opts.builderCommits : DEFAULT_COMMITS,
    closingIssues: opts.closingIssues,
    files: opts.files ?? ["apps/server/src/a.ts"],
    headRefOid: opts.headRefOid ?? HEAD,
    isOpenIssue: opts.isOpenIssue ?? ALL_OPEN,
    issueBody: opts.issueBody,
    mergeBaseOid: opts.mergeBaseOid ?? BASE,
    retiringIssues: opts.retiringIssues,
    title: opts.title,
  });

describe("merge-door-mixed-fences", () => {
  it("rejects a closing reference with hidden work", () => {
    expect(
      check(validBody("Closes #2900"), {
        issueBody: () => "- [x] a #1\n~~~\n- [ ] b",
      })[0]
    ).toContain("has unticked checkboxes");
  });
  it("merge-door-mixed-fences: an unfinished block cannot hide review or deferral text", () => {
    for (const fence of ["~~~", "```"]) {
      expect(
        check(validBody("", {}, `${fence}\nFollow-up: unlinked`))
      ).toContain("Unclosed Markdown fence in PR body");
    }
  });
});

describe("focused review", () => {
  // Regression case: epic-guards-merge-verdict
  it("passes when complete and independent; same model OK; non-production skips review", () => {
    expect(check(validBody())).toEqual([]);
    expect(
      check(
        validBody("", {
          reviewedTarget: `main@${BASE}`,
          targetRef: "main",
        })
      )
    ).toEqual([]);
    expect(
      check(
        validBody("", {
          reviewedTarget: `refs/heads/main (${BASE})`,
          targetRef: "refs/heads/main",
        })
      )
    ).toEqual([]);
    expect(
      check(validBody(), {
        builderCommits: [
          {
            message: `First\n\nAgent-Thread: ${BUILDER_SESSION}`,
            sha: OTHER_SHA,
          },
          {
            message: "Second\n\nAgent-Session: codex:builder-second-222222",
            sha: HEAD,
          },
        ],
      })
    ).toEqual([]);
    expect(
      check("Updated mockups.", {
        files: ["docs/design/home/v1.html", "assets/brand/tokens.css"],
      })
    ).toEqual([]);
    expect(
      check("Updated workflow and gating scripts.", {
        files: [
          "AGENTS.md",
          ".githooks/pre-commit",
          ".claude/rules/agent-service.md",
        ],
      })
    ).toEqual([]);
  });
});

describe("release-protected paths", () => {
  it("allows omitted review but validates claims for release-protected paths", () => {
    for (const file of [
      ".githooks/pre-push",
      "tools/merge-pr.sh",
      "tools/push-main.sh",
      "scripts/doors/merge-pr.ts",
      "scripts/doors/door-helpers.ts",
      "scripts/doors/merge-trace.ts",
      "scripts/gates/baselines.ts",
      "scripts/gates/check-trees.ts",
      "scripts/gates/exemptions.ts",
      "scripts/gates/retiring.ts",
      "scripts/doors/publication.py",
      ".github/workflows/release.yml",
      ".github/actions/build/action.yml",
      "scripts/release/release.ts",
    ]) {
      expect(
        check("Docs and tooling", { files: ["README.md", file] })
      ).toStrictEqual([]);
      expect(
        check(validBody("", { reviewedHead: OTHER_SHA }), {
          files: ["README.md", file],
        }).join()
      ).toContain("head changed");
    }
  });
});
describe("issue JSON", () => {
  it("parses open issue JSON", () => {
    expect(
      isOpenIssueJson(
        '{"state":"OPEN","url":"https://github.com/o/r/issues/1"}'
      )
    ).toBe(true);
    expect(
      isOpenIssueJson(
        '{"state":"open","url":"https://api.github.com/repos/o/r/issues/1"}'
      )
    ).toBe(true);
    expect(
      isOpenIssueJson(
        '{"state":"open","url":"https://api.github.com/repos/o/r/issues/1","pull_request":{"url":"https://api.github.com/repos/o/r/pulls/1"}}'
      )
    ).toBe(false);
    expect(
      isOpenIssueJson('{"state":"OPEN","url":"https://github.com/o/r/pull/1"}')
    ).toBe(false);
    expect(
      isOpenIssueJson(
        '{"state":"CLOSED","url":"https://github.com/o/r/issues/1"}'
      )
    ).toBe(false);
    expect(
      isOpenIssueJson(
        '{"state":"closed","url":"https://api.github.com/repos/o/r/issues/1"}'
      )
    ).toBe(false);
  });
});
test("gh retry handles rate limits with backoff and skips plain 403/404", () => {
  expect(isRateLimitError("gh: You have exceeded a secondary rate limit")).toBe(
    true
  );
  expect(isRateLimitError("HTTP 429 Too Many Requests")).toBe(true);
  expect(isRateLimitError("HTTP 404 Not Found")).toBe(false);
  expect(isRateLimitError("HTTP 403 Resource not accessible")).toBe(false);

  const delays: number[] = [];
  let calls = 0;
  const ok = execGhWithRetry(["pr", "merge", "1"], {
    baseDelayMs: 100,
    exec: () => {
      calls += 1;
      return calls < 3
        ? {
            code: 1,
            stderr: "You have exceeded a secondary rate limit",
            stdout: "",
          }
        : { code: 0, stderr: "", stdout: "merged" };
    },
    maxAttempts: 4,
    sleep: (ms) => delays.push(ms),
  });
  expect(ok.code).toBe(0);
  expect(calls).toBe(3);
  expect(delays.length).toBe(2);

  let nonRetryCalls = 0;
  const fail = execGhWithRetry(["api", "repos/o/r/issues/9"], {
    exec: () => {
      nonRetryCalls += 1;
      return { code: 1, stderr: "HTTP 404 Not Found", stdout: "" };
    },
    sleep: () => undefined,
  });
  expect(fail.code).toBe(1);
  expect(nonRetryCalls).toBe(1);
});

test("--ignore-base is refused without --check-only", () => {
  const res = Bun.spawnSync(
    ["bun", "scripts/doors/merge-pr.ts", "7", "--ignore-base"],
    { stderr: "pipe", stdout: "pipe" }
  );
  expect(res.exitCode).toBe(2);
  expect(res.stderr.toString()).toContain("--check-only");
});

describe("focused review rejections", () => {
  it("preserves attribution and blockers without a review", () => {
    expect(check("Summary")).toStrictEqual([]);
    expect(check("Summary", { builderCommits: [] }).join()).toContain(
      "no commits"
    );
    expect(check("- [P1] unresolved").join()).toContain(
      "unresolved blocking finding"
    );
  });
  it("validates indented review claims and varied heading spacing", () => {
    const claim: (fields: ReviewOverrides) => string = (
      fields: ReviewOverrides
    ): string =>
      check(
        validReview(fields).replace(
          "## Focused review",
          "  ##  Focused\treview"
        )
      ).join();
    expect(claim({ result: "blocked" })).toContain("must be `clear`");
    expect(claim({ reviewedHead: OTHER_SHA })).toContain("head changed");
    expect(claim({ reviewerSession: BUILDER_SESSION })).toContain(
      "matches builder commit"
    );
  });
  it("refuses missing fields and duplicate sections or fields", () => {
    const cases: [string, string][] = [
      [
        `${validReview()}\n\n${validReview()}`,
        "multiple ## Focused review sections",
      ],
      [
        validBody().replace("## Focused review", "## Focused review (round 1)"),
        "heading must be exact",
      ],
      [validBody("", {}, "Result: blocked"), "duplicate `Result:` fields"],
      [validBody("", { reviewer: OMIT }), "must contain `Reviewer:`"],
      [
        validBody("", { reviewerSession: OMIT }),
        "must contain `Reviewer session:`",
      ],
      [validBody("", { targetRef: OMIT }), "must contain `Target ref:`"],
      [
        validBody("", { reviewedTarget: OMIT }),
        "must contain `Reviewed target:`",
      ],
      [validBody("", { reviewedBase: OMIT }), "must contain `Reviewed base:`"],
      [validBody("", { reviewedHead: OMIT }), "must contain `Reviewed head:`"],
      [validBody("", { checks: OMIT }), "must contain `Checks:`"],
      [validBody("", { coverage: OMIT }), "must contain `Coverage / Gaps:`"],
      [validBody("", { result: OMIT }), "must contain `Result:`"],
    ];
    for (const [body, expected] of cases) {
      expect(check(body).join("\n")).toContain(expected);
    }
  });

  it("refuses stale, short, wrong or unresolved target, base and head refs", () => {
    const cases: [string, string][] = [
      [validBody("", { targetRef: "develop" }), "does not match PR target"],
      [
        validBody("", {
          reviewedTarget: `origin/main ${BASE.slice(0, SHORT_LEN)}`,
        }),
        "<40-char tip SHA>",
      ],
      [
        validBody("", { reviewedTarget: `develop ${BASE}` }),
        "does not match PR target",
      ],
      [
        validBody("", { reviewedTarget: `origin/main ${OTHER_SHA}` }),
        "target moved",
      ],
      [
        validBody("", { reviewedBase: BASE.slice(0, SHORT_LEN) }),
        "full 40-char merge-base SHA",
      ],
      [validBody("", { reviewedBase: OTHER_SHA }), "base moved"],
      [
        validBody("", { reviewedHead: HEAD.slice(0, SHORT_LEN) }),
        "full 40-char head SHA",
      ],
      [validBody("", { reviewedHead: OTHER_SHA }), "head changed"],
    ];
    for (const [body, expected] of cases) {
      expect(check(body).join("\n")).toContain(expected);
    }
    expect(check(validBody(), { mergeBaseOid: "" }).join("\n")).toContain(
      "could not resolve full 40-char merge-base SHA"
    );
  });

  it("refuses placeholders, non-concrete checks, incomplete coverage and blocked results", () => {
    const cases: [string, string][] = [
      [
        validBody("", { reviewer: "<provider>/<model>" }),
        "`Reviewer:` must be",
      ],
      [validBody("", { reviewer: "claude" }), "`Reviewer:` must be"],
      [
        validBody("", { reviewerSession: "self" }),
        "non-placeholder session ID",
      ],
      [
        validBody("", { reviewerSession: "<id>" }),
        "non-placeholder session ID",
      ],
      [validBody("", { checks: "pass" }), "concrete checks"],
      [validBody("", { checks: "LGTM" }), "concrete checks"],
      [validBody("", { checks: "TBD" }), "concrete checks"],
      [validBody("", { checks: "bun test failed" }), "concrete checks"],
      [
        validBody("", { checks: "bun test passed; missing target proof" }),
        "concrete checks",
      ],
      [
        validBody("", { coverage: "full diff checked; no gaps" }),
        "is incomplete",
      ],
      [
        validBody("", { coverage: "full diff + callers/tests checked" }),
        "no gaps",
      ],
      [
        validBody("", {
          coverage: "full diff + callers/tests checked; gaps: missed sweep",
        }),
        "is incomplete",
      ],
      [
        validBody("", {
          coverage: "partial diff + callers/tests checked; no gaps",
        }),
        "is incomplete",
      ],
      [validBody("", { result: "blocked" }), "must be `clear`"],
      [validBody("", { result: "clear (with caveats)" }), "must be `clear`"],
      [validBody("", {}, "P1: broken check"), "unresolved blocking finding"],
    ];
    for (const [body, expected] of cases) {
      expect(check(body).join("\n")).toContain(expected);
    }
  });
});

describe("affirmative review evidence", () => {
  it("rejects negative coverage, reported failures and unresolved findings", () => {
    for (const checks of [
      "bun test 1 pass, 1 fail",
      "everything looks fine here",
    ]) {
      expect(check(validBody("", { checks })).join()).toContain(
        "concrete checks"
      );
    }
    expect(
      check(
        validBody("", {
          coverage: "full diff, callers and tests not reviewed, no gaps",
        })
      ).join()
    ).toContain("incomplete");
    for (const severity of [
      "- [P1] Release loses data",
      "P2 failure",
      "Follow-up: [P1] data loss",
      "- [ ] [P1] broken",
    ]) {
      expect(check(validBody("", {}, severity)).join()).toContain(
        "unresolved blocking finding"
      );
    }
    for (const tracker of [
      "#7001",
      "https://github.com/eric-edouard/life/issues/7001",
      "\n- #7001",
    ]) {
      expect(
        check(validBody("", {}, `Tracked issues: ${tracker}`), {
          isOpenIssue: () => false,
        }).join()
      ).toContain("not an open issue");
    }
  });

  it("rejects blocking findings anywhere outside fenced examples", () => {
    for (const note of [
      "## Follow-ups\n- [ ] [P1] data loss",
      "## Remaining work\nFollow-up: [P1] data loss",
      "Deferred: P2 regression",
      "## Follow-ups\n- **Follow-up:** P1 data loss",
      "| P1 | Data loss |",
    ]) {
      expect(check(`${validBody()}\n${note}`).join()).toContain(
        "unresolved blocking finding"
      );
    }
    expect(check(validBody("~~~\n[P1] sample only\n~~~"))).toStrictEqual([]);
  });
});

describe("delegated sessions", () => {
  it("recognizes encoded T3 delegate IDs and prevents reuse of the same session", () => {
    const id = "fixture-session-123";
    const encoded = `thread:delegated-task:command%3Amcp%3Atest%3Adelegate-task%3A${id}`;
    const builderCommits = [
      { message: `Build\n\nAgent-Thread: ${encoded}`, sha: HEAD },
    ];
    expect(check(validBody(), { builderCommits })).toStrictEqual([]);
    expect(
      check(validBody("", { reviewerSession: id }), { builderCommits }).join()
    ).toContain("matches builder commit");
  });
});

describe("reviewer session independence", () => {
  it("checks reviewer session independence against all base..head builder trailers", () => {
    expect(
      check(
        validBody("", {
          reviewer: "anthropic/claude-opus-4-6",
          reviewerSession: BUILDER_SESSION,
        })
      ).join("\n")
    ).toContain("matches builder commit");
    expect(
      check(validBody("", { reviewerSession: `t3:${BUILDER_SESSION}` })).join(
        "\n"
      )
    ).toContain("matches builder commit");

    const earlierId = "earlier-session-id";
    expect(
      check(validBody("", { reviewerSession: earlierId }), {
        builderCommits: [
          {
            message: `Earlier build\n\nAgent-Thread: mcp:launch:${earlierId} (First change)\nAgent-Step: build`,
            sha: OTHER_SHA,
          },
          {
            message: `Later fix\n\nAgent-Thread: ${BUILDER_SESSION}\nAgent-Step: fix-1`,
            sha: HEAD,
          },
        ],
      }).join("\n")
    ).toContain("matches builder commit");
  });

  it("refuses missing, invalid or unreadable builder trailers", () => {
    expect(
      check(validBody(), {
        builderCommits: [
          ...DEFAULT_COMMITS,
          { message: "Sneaky unattributed commit", sha: OTHER_SHA },
        ],
      }).join("\n")
    ).toContain("lacks builder session trailer");
    expect(
      check(validBody(), {
        builderCommits: [
          { message: `Agent-Thread: ${BUILDER_SESSION}`, sha: HEAD },
        ],
      }).join("\n")
    ).toContain("lacks builder session trailer");
    expect(
      check(validBody(), {
        builderCommits: [
          { message: "Commit\n\nAgent-Thread: unknown", sha: HEAD },
        ],
      }).join("\n")
    ).toContain("invalid builder session trailer");
    expect(
      check(validBody(), { builderCommits: undefined }).join("\n")
    ).toContain("could not read commits");
    expect(check(validBody(), { builderCommits: [] }).join("\n")).toContain(
      "no commits in base..head"
    );
  });
});

// Regression case: epic-guards-unlinked-deferral
test("follow-ups need no ticket, but claimed trackers must be valid", () => {
  for (const label of [
    "Follow-up: x",
    "Follow up: x",
    "- **Followups**: x",
    "Leftover: x",
    "* Leftovers: x",
    "Not done: x",
    "Deferred: x",
    "Out of scope: x",
    "Out-of-scope: x",
    "Later: x",
    "Next step: x",
    "Next steps: x",
  ]) {
    expect(check(validBody(label))).toEqual([]);
  }
  expect(
    check(
      validBody(
        "The matter's next step now shows on the card.\nWe can revisit later.\n## Follow-up\n```txt\nFollow-up: fenced\n```\nFollow-up: tracked (#2901)"
      ),
      { isOpenIssue: (id) => id === "2901" }
    )
  ).toEqual([]);
  expect(
    check(validBody("Follow-up: x (#2901)"), { isOpenIssue: () => false })[0]
  ).toContain("not an open issue");
  expect(
    check(
      validBody("Follow-up: https://board.madworks.ai/life/issue/LIFE-247"),
      { isOpenIssue: () => false }
    )
  ).toEqual([]);
});

test("every closing form is guarded, and an unreadable closed issue refuses", () => {
  const guarded = { retiringIssues: new Set([2881]) };
  for (const body of [
    "Fixes acme/life#2881",
    "Closes https://github.com/acme/life/issues/2881",
  ]) {
    expect(check(validBody(body), guarded)[0]).toContain("retiring.json");
  }
  expect(
    check(validBody(), { ...guarded, closingIssues: ["2881"] })[0]
  ).toContain("retiring.json");
  expect(
    check(validBody(), { ...guarded, title: "Fixes acme/life#2881: step 3" })[0]
  ).toContain("retiring.json");
  expect(
    check(validBody("Fixes #2900"), { issueBody: () => null })[0]
  ).toContain("could not be read");
});

test("closing keywords refuse guarded epics, count as parent refs, and retiring merge guards max", () => {
  for (const kw of ["Closes #2881", "Fixes #2881", "Resolves #2881"]) {
    const boxErr = check(validBody(`${kw}\nNot done: E2 (#2881)`), {
      issueBody: () => "- [ ] E2",
    });
    expect(boxErr).toHaveLength(2);
    expect(boxErr[0]).toContain("has unticked checkboxes");
    expect(boxErr[1]).toContain("cites parent epic");
    expect(
      check(validBody(kw), { retiringIssues: new Set([2881]) })[0]
    ).toContain("scripts/gates/retiring.json");
  }
  expect(
    check(validBody("Fixes #2900"), {
      issueBody: () => "- [x] Done",
      retiringIssues: new Set([2881]),
    })
  ).toEqual([]);
  const mk = (max: number) =>
    JSON.stringify([
      {
        args: ["oldHelper", "apps/server/src"],
        due: "2026-12-31",
        issue: 2881,
        max,
        until: "#2881 closes",
      },
    ]);
  const retiring = (head: string) =>
    checkRetiringMerge(
      (side) => (side === "base" ? mk(5) : head),
      (_args, side) => ({
        matches: Array.from(
          { length: side === "base" ? 5 : (JSON.parse(head)[0]?.max ?? 0) },
          () => "hit"
        ),
      }),
      ALL_OPEN
    ).errors;
  expect(retiring(mk(3))).toEqual([]);
  // A raised max is scripts/gates/baselines.ts's (baselines.test.ts).
  expect(retiring("[]")[0]).toContain("removed entry");
  expect(
    checkRetiringMerge(
      () => {
        throw new Error("retiring.json was deleted");
      },
      () => ({ matches: [] }),
      ALL_OPEN
    ).errors[0]
  ).toContain("was deleted");
});
