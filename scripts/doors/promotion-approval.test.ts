// Unit tests for the promotion approval brief: per-PR review context, non-PR commits, bounded lookups and failure tolerance.
import { describe, expect, it } from "bun:test";
import type { ApprovalContextIo } from "./promotion-approval";
import { approvalBriefOf } from "./promotion-approval";
import { commandOf } from "./promotion-io";

const SHA_LENGTH = 40;
const SHORT_SHA_LENGTH = 12;
const NOW_MS = 1000;
const TOKEN = "11111111-2222-3333-4444-555555555555";
const MERGE_COMMIT_SHA = "merge_commit_sha";
const REPOSITORY = "owner/life";
const PR_TIMEOUT_MAX_MS = 8000;
const GIT_TIMEOUT_MAX_MS = 5000;
const REMAINING_TIMEOUT_MS = 4000;
const CLOCK_STEP_SLOW_MS = 16_000;
const CLOCK_STEP_EXHAUST_MS = 5000;
const REAL_TIMEOUT_MS = 50;
const REAL_TIMEOUT_UPPER_MS = 1000;

const shaOf = (hex: string): string => hex.repeat(SHA_LENGTH);
const BASE = shaOf("a");
const CANDIDATE = shaOf("b");

const commitEntryOf = (sha: string, subject: string, files: string[]): string =>
  `\x1e${sha}\x1f${subject}\n\n${files.join("\n")}\n`;

const prPayloadOf = (fields: {
  body: string;
  headSha: string;
  mergeCommitSha?: string;
}): string =>
  JSON.stringify({
    body: fields.body,
    head: { sha: fields.headSha },
    ...(fields.mergeCommitSha === undefined
      ? {}
      : { [MERGE_COMMIT_SHA]: fields.mergeCommitSha }),
  });

const syntheticPrResponses = (
  reviewedCommit: string,
  reviewedHead: string,
  unreviewedCommit: string,
  unreviewedHead: string
): Map<string, string> =>
  new Map<string, string>([
    [
      `repos/${REPOSITORY}/pulls/101`,
      prPayloadOf({
        body: [
          "Summary.",
          "",
          "## Focused review",
          `Reviewed head: ${reviewedHead}`,
          "Result: clear",
          "Reviewer: independent-opus (neither builder nor coordinator)",
          "Proof: focused tests pass.",
        ].join("\n"),
        headSha: reviewedHead,
        mergeCommitSha: reviewedCommit,
      }),
    ],
    [
      `repos/${REPOSITORY}/pulls/103`,
      prPayloadOf({
        body: [
          "## Focused review",
          `Reviewed head: ${unreviewedHead}`,
          "Result: clear",
          "Proof: local test pass.",
        ].join("\n"),
        headSha: unreviewedHead,
        mergeCommitSha: unreviewedCommit,
      }),
    ],
  ]);

interface SyntheticMetadataFixture {
  ghCalls: { args: string[]; timeoutMs?: number }[];
  gitTimeouts: (number | undefined)[];
  io: ApprovalContextIo;
  reviewedHead: string;
  unreviewedHead: string;
}

const syntheticMetadataIo = (): SyntheticMetadataFixture => {
  const reviewedCommit = shaOf("1");
  const reviewedHead = shaOf("2");
  const unreviewedCommit = shaOf("3");
  const unreviewedHead = shaOf("4");
  const logOutput = [
    commitEntryOf(reviewedCommit, "Harden promotion gate (#101)", [
      ".github/workflows/portable.yml",
      "scripts/release/ota-signing.ts",
      "README.md",
    ]),
    commitEntryOf(shaOf("6"), "Update docs only (#102)", ["docs/notes.md"]),
    commitEntryOf(unreviewedCommit, "Adjust gate test (#103)", [
      "scripts/gates/design-decisions.test.ts",
    ]),
    commitEntryOf(shaOf("5"), "Tune release script (#104)", [
      "tools/release-main.sh",
    ]),
  ].join("");
  const responses = syntheticPrResponses(
    reviewedCommit,
    reviewedHead,
    unreviewedCommit,
    unreviewedHead
  );
  const ghCalls: { args: string[]; timeoutMs?: number }[] = [];
  const gitTimeouts: (number | undefined)[] = [];
  const io: ApprovalContextIo = {
    gh: (args: string[], timeoutMs?: number) => {
      ghCalls.push({ args, timeoutMs });
      const stdout = responses.get(args[1] ?? "");
      return stdout === undefined
        ? { code: 1, stderr: "HTTP 502", stdout: "" }
        : { code: 0, stderr: "", stdout };
    },
    git: (_args: string[], _cwd?: string, timeoutMs?: number): string => {
      gitTimeouts.push(timeoutMs);
      return logOutput;
    },
    now: () => NOW_MS,
    repository: REPOSITORY,
  };
  return { ghCalls, gitTimeouts, io, reviewedHead, unreviewedHead };
};

const failureMatrixIo = (): ApprovalContextIo => {
  const logOutput = [
    commitEntryOf(shaOf("1"), "Timeout PR (#201)", ["scripts/gates/check.ts"]),
    commitEntryOf(shaOf("2"), "Throw PR (#202)", ["scripts/gates/check.ts"]),
    commitEntryOf(shaOf("3"), "Bad JSON PR (#203)", ["scripts/gates/check.ts"]),
    commitEntryOf(shaOf("4"), "Spoofed PR (#204)", ["scripts/gates/check.ts"]),
  ].join("");
  return {
    gh: (args: string[]): { code: number; stderr: string; stdout: string } => {
      const path = args[1] ?? "";
      if (path.endsWith("/pulls/201")) {
        // Real Bun.spawnSync timeout (exitCode is null at runtime).
        return commandOf(["sleep", "5"], undefined, undefined, REAL_TIMEOUT_MS);
      }
      if (path.endsWith("/pulls/202")) {
        throw new Error("spawn failed");
      }
      if (path.endsWith("/pulls/203")) {
        return { code: 0, stderr: "", stdout: "{not-json" };
      }
      return {
        code: 0,
        stderr: "",
        stdout: prPayloadOf({
          body: `## Focused review\nReviewed head: ${shaOf("9")}\nReviewer: trusted-reviewer`,
          headSha: shaOf("9"),
          mergeCommitSha: shaOf("f"),
        }),
      };
    },
    git: (): string => logOutput,
    now: () => NOW_MS,
    repository: REPOSITORY,
  };
};

describe("approvalBriefOf: synthetic PR metadata", () => {
  it("lists reviewed and unreviewed verifier PRs as PR body claims, skips non-verifier PRs, and reports failed lookups as missing", () => {
    const { ghCalls, gitTimeouts, io, reviewedHead, unreviewedHead } =
      syntheticMetadataIo();
    const trust = [
      ".github/workflows/portable.yml",
      "scripts/release/ota-signing.ts",
      "scripts/gates/design-decisions.test.ts",
      "tools/release-main.sh",
    ];
    const brief = approvalBriefOf(io, {
      base: BASE,
      candidate: CANDIDATE,
      token: TOKEN,
      trust,
    });

    expect(brief).toContain(
      `Independently review the verifier changes in Life ${BASE}..${CANDIDATE} (production..main): ${trust.join(", ")}.`
    );
    expect(brief).toContain(
      "An independent review whose Reviewed head equals that PR's landed head is evidence you may reuse: spend your time on verifier changes nobody reviewed, though you still own the verdict and may recheck anything."
    );
    expect(brief).toContain(
      `- #101 (landed head ${reviewedHead}; files: .github/workflows/portable.yml, scripts/release/ota-signing.ts): PR body says: Reviewer: independent-opus (neither builder nor coordinator); Reviewed head: ${reviewedHead}`
    );
    expect(brief).not.toContain("README.md");
    expect(brief).toContain(
      `- #103 (landed head ${unreviewedHead}; files: scripts/gates/design-decisions.test.ts): PR body says: Reviewer: none; Reviewed head: ${unreviewedHead}`
    );
    expect(brief).not.toContain("- #104 ");
    expect(brief).toContain(
      "PR review metadata missing (lookup failed): #104."
    );
    expect(brief).not.toContain("#102");
    expect(brief).not.toContain("Verifier changes with no PR:");
    expect(brief).toContain(`${CANDIDATE} <your model and thread> ${TOKEN}`);
    expect(ghCalls.map((c) => c.args[1])).toStrictEqual([
      `repos/${REPOSITORY}/pulls/101`,
      `repos/${REPOSITORY}/pulls/103`,
      `repos/${REPOSITORY}/pulls/104`,
    ]);
    expect(gitTimeouts).toStrictEqual([GIT_TIMEOUT_MAX_MS]);
    for (const call of ghCalls) {
      expect(call.timeoutMs).toBeGreaterThan(0);
      expect(call.timeoutMs).toBeLessThanOrEqual(PR_TIMEOUT_MAX_MS);
    }
  });
});

describe("approvalBriefOf: commits without a PR", () => {
  it("lists short SHAs of non-PR commits touching verifier paths and ignores non-verifier commits", () => {
    const directPush = shaOf("c");
    const foldMerge = shaOf("d");
    const unrelatedPush = shaOf("e");
    let didCallGh = false;
    const io: ApprovalContextIo = {
      gh: () => {
        didCallGh = true;
        return { code: 0, stderr: "", stdout: "{}" };
      },
      git: (): string =>
        [
          commitEntryOf(directPush, "Emergency hook fix", [
            ".githooks/pre-push",
          ]),
          commitEntryOf(unrelatedPush, "Direct docs edit", ["README.md"]),
          commitEntryOf(foldMerge, "Fold production into main", [
            "tools/promote.sh",
          ]),
        ].join(""),
      now: () => NOW_MS,
      repository: REPOSITORY,
    };

    const brief = approvalBriefOf(io, {
      base: BASE,
      candidate: CANDIDATE,
      token: TOKEN,
      trust: [".githooks/pre-push", "tools/promote.sh"],
    });

    expect(didCallGh).toBe(false);
    expect(brief).not.toContain("PRs touching verifier paths:");
    expect(brief).toContain(
      `Verifier changes with no PR: ${directPush.slice(0, SHORT_SHA_LENGTH)}, ${foldMerge.slice(0, SHORT_SHA_LENGTH)}.`
    );
    expect(brief).not.toContain(unrelatedPush.slice(0, SHORT_SHA_LENGTH));
    expect(brief).toContain(TOKEN);
  });
});

describe("approvalBriefOf: gh lookup failures", () => {
  it("handles real timeouts, throws, bad JSON, and merge_commit_sha mismatches without failing the brief", () => {
    const started = performance.now();
    const brief = approvalBriefOf(failureMatrixIo(), {
      base: BASE,
      candidate: CANDIDATE,
      token: TOKEN,
      trust: ["scripts/gates/check.ts"],
    });

    expect(performance.now() - started).toBeLessThan(REAL_TIMEOUT_UPPER_MS);
    expect(brief).not.toContain("PRs touching verifier paths:");
    expect(brief).not.toContain("trusted-reviewer");
    expect(brief).toContain(
      "PR review metadata missing (lookup failed): #201, #202, #203, #204."
    );
    expect(brief).toContain(TOKEN);
  });
});

describe("approvalBriefOf: git log fallback", () => {
  it("still sends the brief when git log fails or times out", () => {
    let didCallGh = false;
    const io: ApprovalContextIo = {
      gh: () => {
        didCallGh = true;
        return { code: 0, stderr: "", stdout: "{}" };
      },
      git: (): string => {
        throw new Error("git log timed out");
      },
      now: () => NOW_MS,
      repository: REPOSITORY,
    };

    const brief = approvalBriefOf(io, {
      base: BASE,
      candidate: CANDIDATE,
      token: TOKEN,
      trust: ["scripts/gates/check-scope.ts"],
    });

    expect(didCallGh).toBe(false);
    expect(brief).toContain(
      "PR review metadata missing (commit log lookup failed)."
    );
    expect(brief).toContain(TOKEN);
  });
});

describe("approvalBriefOf: empty repository fallback", () => {
  it("skips gh calls when repository name is empty while keeping non-PR commits and missing PRs", () => {
    const directPush = shaOf("c");
    let didCallGh = false;
    const io: ApprovalContextIo = {
      gh: () => {
        didCallGh = true;
        return { code: 0, stderr: "", stdout: "{}" };
      },
      git: (): string =>
        [
          commitEntryOf(shaOf("1"), "No repo (#501)", [
            "scripts/gates/check-scope.ts",
          ]),
          commitEntryOf(directPush, "Direct verifier push", [
            "scripts/gates/check-scope.ts",
          ]),
        ].join(""),
      now: () => NOW_MS,
      repository: "",
    };

    const brief = approvalBriefOf(io, {
      base: BASE,
      candidate: CANDIDATE,
      token: TOKEN,
      trust: ["scripts/gates/check-scope.ts"],
    });

    expect(didCallGh).toBe(false);
    expect(brief).toContain(
      `Verifier changes with no PR: ${directPush.slice(0, SHORT_SHA_LENGTH)}.`
    );
    expect(brief).toContain(
      "PR review metadata missing (lookup failed): #501."
    );
  });
});

describe("approvalBriefOf: lookup budget", () => {
  it("bounds total lookup wait, clamps per-call timeouts, and skips remaining PRs once budget is spent", () => {
    const commit1 = shaOf("1");
    const commit2 = shaOf("2");
    const head1 = shaOf("a");
    const head2 = shaOf("b");
    const logOutput = [
      commitEntryOf(commit1, "First (#301)", ["scripts/gates/a.ts"]),
      commitEntryOf(commit2, "Second (#302)", ["scripts/gates/b.ts"]),
      commitEntryOf(shaOf("3"), "Third (#303)", ["scripts/gates/c.ts"]),
    ].join("");
    let clockMs = NOW_MS;
    const queried: { path: string; timeoutMs?: number }[] = [];
    const io: ApprovalContextIo = {
      gh: (args: string[], timeoutMs?: number) => {
        const path = args[1] ?? "";
        queried.push({ path, timeoutMs });
        const isFirst = path.endsWith("/pulls/301");
        clockMs += isFirst ? CLOCK_STEP_SLOW_MS : CLOCK_STEP_EXHAUST_MS;
        const head = isFirst ? head1 : head2;
        return {
          code: 0,
          stderr: "",
          stdout: prPayloadOf({
            body: `## Focused review\nReviewed head: ${head}\nReviewer: reviewer-${isFirst ? "one" : "two"}`,
            headSha: head,
            mergeCommitSha: isFirst ? commit1 : commit2,
          }),
        };
      },
      git: (): string => logOutput,
      now: () => clockMs,
      repository: REPOSITORY,
    };

    const brief = approvalBriefOf(io, {
      base: BASE,
      candidate: CANDIDATE,
      token: TOKEN,
      trust: ["scripts/gates/a.ts", "scripts/gates/b.ts", "scripts/gates/c.ts"],
    });

    expect(queried).toStrictEqual([
      { path: `repos/${REPOSITORY}/pulls/301`, timeoutMs: PR_TIMEOUT_MAX_MS },
      {
        path: `repos/${REPOSITORY}/pulls/302`,
        timeoutMs: REMAINING_TIMEOUT_MS,
      },
    ]);
    expect(brief).toContain("- #301 ");
    expect(brief).toContain("- #302 ");
    expect(brief).not.toContain("- #303 ");
    expect(brief).toContain(
      "PR review metadata missing (lookup failed): #303."
    );
  });
});

describe("approvalBriefOf: markdown section parsing", () => {
  it("ignores Reviewer and Reviewed head lines outside ## Focused review or inside fenced code blocks", () => {
    const commit = shaOf("7");
    const head = shaOf("8");
    const io: ApprovalContextIo = {
      gh: () => ({
        code: 0,
        stderr: "",
        stdout: prPayloadOf({
          body: [
            "Reviewer: spoofed-outside",
            `Reviewed head: ${shaOf("0")}`,
            "",
            "## Focused review",
            "```md",
            "Reviewer: spoofed-in-fence",
            `Reviewed head: ${shaOf("f")}`,
            "```",
            `Reviewed head: ${head}`,
            "Result: clear",
            "Proof: clean.",
          ].join("\n"),
          headSha: head,
          mergeCommitSha: commit,
        }),
      }),
      git: (): string =>
        commitEntryOf(commit, "Fenced body (#401)", [
          "scripts/gates/check-scope.ts",
        ]),
      now: () => NOW_MS,
      repository: REPOSITORY,
    };

    const brief = approvalBriefOf(io, {
      base: BASE,
      candidate: CANDIDATE,
      token: TOKEN,
      trust: ["scripts/gates/check-scope.ts"],
    });

    expect(brief).toContain(
      `- #401 (landed head ${head}; files: scripts/gates/check-scope.ts): PR body says: Reviewer: none; Reviewed head: ${head}`
    );
    expect(brief).not.toContain("spoofed");
  });
});
