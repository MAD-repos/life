import process from "node:process";
import { git } from "@life/server/src/core/git";
import { execSyncResult, parseScriptArgs } from "../shared/script-cli";

const FENCE = /^\s*(`{3,}(?![^`]*`)|~{3,})(.*)$/;
const BOX = /^\s*(?:>\s*)*(?:[-*+]|\d+\.)\s+\[([ xX])\]\s*(.*)$/;

// --no-prune: with fetch.prune set, git prunes an explicit refspec; +refs/heads/ handles rebased base branches unambiguously.
export const baseFetchOf = (base: string, ...extra: string[]) => [
  "git",
  "fetch",
  "-q",
  "--no-prune",
  "origin",
  `+refs/heads/${base}:refs/remotes/origin/${base}`,
  ...extra,
];

/** Whether `head` already holds `base`: a head that lacks it never ran its landing check on what main becomes. */
export const isBaseInHead = (base: string, head: string, cwd?: string) =>
  git(cwd ?? ".", ["merge-base", "--is-ancestor", base, head]).exitCode === 0;

export function runOrExit(cmd: string[]): string {
  const proc = execSyncResult(cmd);
  if (proc.code !== 0) {
    console.error(proc.stderr.trim() || `${cmd.join(" ")} failed`);
    process.exit(proc.code || 1);
  }
  return proc.stdout;
}

const RATE_LIMIT =
  /HTTP 429|\b429\b|secondary rate limit|abuse detection|rate limit exceeded|submitted too quickly|was throttled/i;

/** Whether `gh` failed due to a transient GitHub burst/secondary rate limit (never plain 403/404). */
export const isRateLimitError = (stderr: string): boolean =>
  RATE_LIMIT.test(stderr);

/** Runs `gh <args>` with jittered exponential backoff on transient rate-limit failures. */
export function execGhWithRetry(
  args: string[],
  opts?: {
    baseDelayMs?: number;
    exec?: (cmd: string[]) => { code: number; stderr: string; stdout: string };
    maxAttempts?: number;
    sleep?: (ms: number) => void;
  }
): { code: number; stderr: string; stdout: string } {
  const maxAttempts = opts?.maxAttempts ?? 4;
  const baseDelayMs = opts?.baseDelayMs ?? 1500;
  const run = opts?.exec ?? execSyncResult;
  const sleep = opts?.sleep ?? ((ms: number) => Bun.sleepSync(ms));
  let res = run(["gh", ...args]);
  for (let attempt = 1; attempt < maxAttempts; attempt += 1) {
    if (res.code === 0 || !isRateLimitError(res.stderr)) {
      return res;
    }
    const jitter = Math.floor(Math.random() * 500);
    sleep(baseDelayMs * 2 ** (attempt - 1) + jitter);
    res = run(["gh", ...args]);
  }
  return res;
}

export function runGhOrExit(args: string[]): string {
  const proc = execGhWithRetry(args);
  if (proc.code !== 0) {
    console.error(proc.stderr.trim() || `gh ${args.join(" ")} failed`);
    process.exit(proc.code || 1);
  }
  return proc.stdout;
}

interface MarkdownLine {
  line: number;
  text: string;
}
export function parseMarkdown(body: string): {
  lines: MarkdownLine[];
  hasOpenFence: boolean;
  fenceLine: number;
} {
  const out: MarkdownLine[] = [];
  let fence = "";
  let fenceLine = 0;
  for (const [i, text] of body.replaceAll("\r\n", "\n").split("\n").entries()) {
    const m = FENCE.exec(text);
    const ticks = m?.[1] ?? "";
    if (fence) {
      if (ticks.startsWith(fence) && !m?.[2]?.trim()) {
        fence = "";
      }
      continue;
    }
    if (ticks) {
      fence = ticks;
      fenceLine = i + 1;
      continue;
    }
    out.push({ line: i + 1, text });
  }
  return { lines: out, hasOpenFence: Boolean(fence), fenceLine };
}

export const unfencedLines = (body: string): MarkdownLine[] =>
  parseMarkdown(body).lines;

export const checkboxesOf = (body: string) => {
  const { lines, hasOpenFence, fenceLine } = parseMarkdown(body);
  const boxes = lines.flatMap(({ line, text }) => {
    const match = BOX.exec(text);
    return match
      ? [{ isTicked: match[1] !== " ", line, text: (match[2] ?? "").trim() }]
      : [];
  });
  if (hasOpenFence) {
    boxes.push({
      isTicked: false,
      line: fenceLine,
      text: "Unclosed Markdown fence in issue body",
    });
  }
  return boxes;
};

export const findUntickedCheckboxes = (body: string) =>
  checkboxesOf(body)
    .filter((box) => !box.isTicked)
    .map(({ line, text }) => ({ line, text }));

export const PREFIX = String.raw`^\s*(?:(?:[-*+]|\d+\.)\s+)?(?:#{2,6}\s+)?(?:\*\*)?`;
export const BULLET = /^\s*(?:[-*+]|\d+\.)\s+/u;
export const NONE = /^(?:none|n\/a|\(none\))\.?$/iu;
export const DEFERRAL_WORDS =
  "(?:Follow[- ]?ups?|Leftovers?|Not done|Deferred|Out[- ]of[- ]scope|Later|Next steps?)";
export const HEADING = /^\s*#{2,6}\s/u;
const FOCUSED_REVIEW_H2 = /^##\s+Focused review\b/iu;
const EXACT_FOCUSED_REVIEW_H2 = /^##\s+Focused review\s*$/iu;
const ANY_H2 = /^##\s+/u;
const LEGACY_VERDICT_H2 = /^##\s+Debt verdict\b/iu;
const LEGACY_NEXT_H2 = /^##\s+(?!(?:Fix now|Track as debt issue)\b)/iu;

const FULL_HEX_SHA = /^[0-9a-f]{40}$/iu;
const SHORT_SHA_LENGTH = 12;
const MIN_TRAILER_PARAGRAPHS = 2;
const MIN_CONCRETE_CHECK_WORDS = 4;
const FIELD_LINE = new RegExp(
  `${PREFIX}(?<name>Reviewer session|Reviewer|Target ref|Reviewed target|Reviewed base|Reviewed head|Checks|Coverage\\s*\\/\\s*Gaps|Result)(?:\\*\\*)?:(?:\\*\\*)?[ \\t]*(?<value>.*)$`,
  "iu"
);
const REVIEWER_MODEL =
  /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._:@+-]*)+(?:\s+\([^)\n]+\))?$/iu;
const SESSION_VALUE = /^(?<id>[a-z0-9][a-z0-9._:/-]{2,})(?:\s+\([^\n]+\))?$/iu;
const SESSION_PREFIX =
  /^(?:(?:t3|thread|session|codex|claude|agy|antigravity|mcp|launch):)+/iu;
const SESSION_PLACEHOLDERS = new Set([
  "anonymous",
  "author",
  "builder",
  "id",
  "local",
  "manual",
  "n/a",
  "na",
  "none",
  "pending",
  "placeholder",
  "same",
  "self",
  "session",
  "tbd",
  "thread",
  "todo",
  "unknown",
  "unverified",
]);
const REVIEWED_TARGET =
  /^(?<ref>\S+)(?:(?:\s+|@)(?<sha>[0-9a-f]{40})|\s+\((?<parenSha>[0-9a-f]{40})\))$/iu;
const RESULT_CLEAR = /^clear$/iu;
const ANGLE_BRACKET = /[<>]/u;
const ZERO_FAILURE_PHRASE =
  /\b(?:0|zero|no)\s+(?:failed|failing|failures?|errors?)\b/giu;
const NO_MISSING_PROOF_PHRASE =
  /\bno\s+missing\s+(?:target\s+)?proof\b|\bmissing\s+(?:target\s+)?proof\s*:\s*(?:none|0|no)\b/giu;
const UNRESOLVED_CHECK =
  /\b(?:tbd|todo|pending|unknown|unverified|unchecked|untested|not\s+run|unrun|skipped|failed|failing|missing\s+(?:target\s+)?proof|blocked)\b/iu;
const GENERIC_CHECK =
  /^(?:ok|pass(?:ed|es)?|green|clean|lgtm|yes|done|checked|verified|all\s+good|looks\s+good|(?:all\s+)?(?:local\s+)?(?:tests?|checks?)\s+pass(?:ed)?)[.!]*$/iu;
const CONCRETE_CHECK_TOKEN =
  /\b(?:bun|tsc|biome|ultracite|fallow|swift|swiftlint|xcodebuild|periphery|python3?|pytest|unittest|jest|vitest|cargo|go|npm|pnpm|yarn|eslint|ruff|mypy|shellcheck|check|scrub|cases|eval|e2e|smoke|merge-pr|publication|sweep|pre-push|lint|typecheck|build|ci)\b|\.(?:ts|tsx|js|py|sh|swift|json)\b|--[a-z0-9-]+/iu;
const FULL_DIFF_MENTION = /\bfull\s+diff\b/iu;
const CALLERS_MENTION = /\bcallers?\b/iu;
const TESTS_MENTION = /\btests?\b/iu;
const NO_GAPS_MENTION =
  /\b(?:no\s+gaps?|gaps?\s*:\s*(?:none|no|0|zero)\b|(?:0|zero)\s+gaps?)\b/iu;
const GAPS_CLAUSE = /\bgaps?\s*:\s*(?<val>[^;.\n]+)/giu;
const EMPTY_GAP_VALUE = /^(?:none|no|0|zero|n\/a|\(none\))$/iu;
const INCOMPLETE_COVERAGE =
  /\b(?:partial(?:ly)?|truncated|incomplete|unreviewed|unchecked|skipped|omitted|missing|unverified|todo|tbd|pending|unknown|except|but|however|caveat|remaining)\b/iu;
const BLOCKING_FINDING =
  /^\s*(?:(?:[-*+]|\d+\.)\s+|#{2,6}\s+)?(?:\*\*|\[)?P[0-2](?:\*\*|\])?(?:\s*[:—–-]|\b\s+[-—–:])/iu;
const PARAGRAPH_BREAK = /\n[ \t]*\n/u;
const TRAILER_LINE = /^(?<key>[A-Za-z][A-Za-z0-9-]*):[ \t]*(?<value>.*)$/u;
const BUILDER_TRAILER_KEY = /^Agent-(?:Thread|Session)$/iu;
const WHITESPACE_SPLIT = /\s+/u;

const REQUIRED_REVIEW_FIELDS = [
  "Reviewer",
  "Reviewer session",
  "Target ref",
  "Reviewed target",
  "Reviewed base",
  "Reviewed head",
  "Checks",
  "Coverage / Gaps",
  "Result",
] as const;

type ReviewFieldName = (typeof REQUIRED_REVIEW_FIELDS)[number];

const CANONICAL_FIELDS: ReadonlyMap<string, ReviewFieldName> = new Map(
  REQUIRED_REVIEW_FIELDS.map((name): [string, ReviewFieldName] => [
    name.toLowerCase().replaceAll(/\s+/gu, " "),
    name,
  ])
);

export interface BuilderCommit {
  message: string;
  sha: string;
}

export interface FocusedReviewContext {
  baseOid: string;
  baseRefName: string;
  builderCommits?: BuilderCommit[];
  headRefOid: string;
  mergeBaseOid: string;
}

interface ParsedSession {
  core: string;
  id: string;
  raw: string;
  tail: string;
}

export const focusedReviewSectionOf = (
  lines: MarkdownLine[]
): {
  count: number;
  hasReview: boolean;
  headingText: string;
  outside: MarkdownLine[];
  review: MarkdownLine[];
} => {
  const starts = lines.flatMap((line, index): number[] =>
    FOCUSED_REVIEW_H2.test(line.text) ? [index] : []
  );
  const [start] = starts;
  if (start === undefined) {
    return {
      count: 0,
      hasReview: false,
      headingText: "",
      outside: lines,
      review: [],
    };
  }
  const end = lines.findIndex((line, i) => i > start && ANY_H2.test(line.text));
  return {
    count: starts.length,
    hasReview: true,
    headingText: lines[start]?.text ?? "",
    outside: [
      ...lines.slice(0, start),
      ...(end === -1 ? [] : lines.slice(end)),
    ],
    review: lines.slice(start + 1, end === -1 ? undefined : end),
  };
};

/** Reads `## Focused review`, or falls back to historical `## Debt verdict` for read-only audit/summary tools. */
export const reviewSectionOf = (
  lines: MarkdownLine[]
): {
  count: number;
  kind: "focused" | "legacy" | "none";
  lines: MarkdownLine[];
  outside: MarkdownLine[];
} => {
  const focused = focusedReviewSectionOf(lines);
  if (focused.hasReview) {
    return {
      count: focused.count,
      kind: "focused",
      lines: focused.review,
      outside: focused.outside,
    };
  }
  const start = lines.findIndex((line) => LEGACY_VERDICT_H2.test(line.text));
  if (start === -1) {
    return { count: 0, kind: "none", lines: [], outside: lines };
  }
  const end = lines.findIndex(
    (line, i) => i > start && LEGACY_NEXT_H2.test(line.text)
  );
  return {
    count: 1,
    kind: "legacy",
    lines: lines.slice(start + 1, end === -1 ? undefined : end),
    outside: [
      ...lines.slice(0, start),
      ...(end === -1 ? [] : lines.slice(end)),
    ],
  };
};

const parseSessionId = (raw: string): ParsedSession | undefined => {
  const trimmed = raw.trim();
  if (!trimmed || ANGLE_BRACKET.test(trimmed) || NONE.test(trimmed)) {
    return undefined;
  }
  const id = SESSION_VALUE.exec(
    trimmed.replace(/%3a/giu, ":")
  )?.groups?.id?.toLowerCase();
  const core = id?.replace(SESSION_PREFIX, "") ?? "";
  if (
    !(id && core) ||
    SESSION_PLACEHOLDERS.has(id) ||
    SESSION_PLACEHOLDERS.has(core)
  ) {
    return undefined;
  }
  const colonTail = id.split(":").at(-1) ?? id;
  return {
    core,
    id,
    raw: trimmed,
    tail: colonTail.length >= SHORT_SHA_LENGTH ? colonTail : "",
  };
};

const isSameSession = (a: ParsedSession, b: ParsedSession): boolean =>
  a.id === b.id || a.core === b.core || (a.tail !== "" && a.tail === b.tail);

const matchesTargetRef = (value: string, baseRefName: string): boolean => {
  const trimmed = value.trim();
  return (
    trimmed === baseRefName ||
    trimmed === `origin/${baseRefName}` ||
    trimmed === `refs/heads/${baseRefName}` ||
    trimmed === `refs/remotes/origin/${baseRefName}`
  );
};

const parseFieldEntry = (
  text: string
): [ReviewFieldName, string] | undefined => {
  const groups = FIELD_LINE.exec(text)?.groups;
  if (!groups) {
    return undefined;
  }
  const key = (groups.name ?? "")
    .toLowerCase()
    .replaceAll(/\s*\/\s*/gu, " / ")
    .replaceAll(/\s+/gu, " ");
  const canonical = CANONICAL_FIELDS.get(key);
  return canonical ? [canonical, (groups.value ?? "").trim()] : undefined;
};

const extractReviewFields = (
  review: MarkdownLine[]
): { duplicates: ReviewFieldName[]; values: Map<ReviewFieldName, string> } => {
  const counts = new Map<ReviewFieldName, number>();
  const values = new Map<ReviewFieldName, string>();
  const parsed = review
    .map(({ text }) => parseFieldEntry(text))
    .filter((entry): entry is [ReviewFieldName, string] => entry !== undefined);
  for (const [canonical, value] of parsed) {
    counts.set(canonical, (counts.get(canonical) ?? 0) + 1);
    if (!values.has(canonical)) {
      values.set(canonical, value);
    }
  }
  return {
    duplicates: REQUIRED_REVIEW_FIELDS.filter(
      (name): boolean => (counts.get(name) ?? 0) > 1
    ),
    values,
  };
};

const fieldErrorsOf = (
  duplicates: ReviewFieldName[],
  values: Map<ReviewFieldName, string>
): string[] => {
  const errors: string[] = [];
  for (const name of duplicates) {
    errors.push(
      `## Focused review has duplicate \`${name}:\` fields (ambiguous)`
    );
  }
  for (const name of REQUIRED_REVIEW_FIELDS) {
    if (!values.has(name)) {
      errors.push(`## Focused review must contain \`${name}:\``);
    }
  }
  return errors;
};

const checkReviewedTargetField = (
  reviewedTarget: string | undefined,
  ctx: FocusedReviewContext
): string[] => {
  if (reviewedTarget === undefined) {
    return [];
  }
  if (!FULL_HEX_SHA.test(ctx.baseOid)) {
    return ["could not resolve full 40-char target tip SHA"];
  }
  const m = REVIEWED_TARGET.exec(reviewedTarget);
  const ref = m?.groups?.ref ?? "";
  const sha = (m?.groups?.sha ?? m?.groups?.parenSha ?? "").toLowerCase();
  if (!(ref && sha)) {
    return [
      "## Focused review `Reviewed target:` must contain `<target ref> <40-char tip SHA>`",
    ];
  }
  if (!matchesTargetRef(ref, ctx.baseRefName)) {
    return [
      `## Focused review \`Reviewed target:\` ref (${ref}) does not match PR target \`${ctx.baseRefName}\``,
    ];
  }
  return sha === ctx.baseOid.toLowerCase()
    ? []
    : [
        `## Focused review \`Reviewed target:\` tip (${sha}) != current \`${ctx.baseRefName}\` tip (${ctx.baseOid.toLowerCase()}) — target moved; refresh and re-review`,
      ];
};

const checkExactShaField = (
  label: "Reviewed base" | "Reviewed head",
  value: string | undefined,
  expected: string,
  kind: { missing: string; mismatch: string; short: string }
): string[] => {
  if (value === undefined) {
    return [];
  }
  if (!FULL_HEX_SHA.test(expected)) {
    return [kind.missing];
  }
  if (!FULL_HEX_SHA.test(value)) {
    return [`## Focused review \`${label}:\` must be a ${kind.short}`];
  }
  return value.toLowerCase() === expected.toLowerCase()
    ? []
    : [
        `## Focused review \`${label}:\` (${value}) != ${kind.mismatch} (${expected.toLowerCase()})`,
      ];
};

const checkReviewedRefs = (
  values: ReadonlyMap<ReviewFieldName, string>,
  ctx: FocusedReviewContext
): string[] => {
  const targetRef = values.get("Target ref");
  const targetRefErrs =
    targetRef === undefined || matchesTargetRef(targetRef, ctx.baseRefName)
      ? []
      : [
          `## Focused review \`Target ref:\` (${targetRef || "empty"}) does not match PR target \`${ctx.baseRefName}\``,
        ];
  return [
    ...targetRefErrs,
    ...checkReviewedTargetField(values.get("Reviewed target"), ctx),
    ...checkExactShaField(
      "Reviewed base",
      values.get("Reviewed base"),
      ctx.mergeBaseOid,
      {
        mismatch: "current merge-base — base moved; re-review required",
        missing: "could not resolve full 40-char merge-base SHA",
        short: "full 40-char merge-base SHA",
      }
    ),
    ...checkExactShaField(
      "Reviewed head",
      values.get("Reviewed head"),
      ctx.headRefOid,
      {
        mismatch: "PR head — head changed; fresh review required",
        missing: "could not resolve full 40-char PR head SHA",
        short: "full 40-char head SHA",
      }
    ),
  ];
};

const checkChecksField = (raw: string): string[] => {
  const value = raw.trim();
  if (!value || ANGLE_BRACKET.test(value) || NONE.test(value)) {
    return [
      "## Focused review `Checks:` must name concrete observed checks (not empty or placeholder)",
    ];
  }
  const sanitized = value
    .replace(ZERO_FAILURE_PHRASE, "")
    .replace(NO_MISSING_PROOF_PHRASE, "");
  if (UNRESOLVED_CHECK.test(sanitized)) {
    return [
      `## Focused review \`Checks:\` reports unresolved, skipped or failing checks: ${value}`,
    ];
  }
  const words = value.split(WHITESPACE_SPLIT).filter(Boolean);
  return GENERIC_CHECK.test(value) ||
    (!CONCRETE_CHECK_TOKEN.test(value) &&
      words.length < MIN_CONCRETE_CHECK_WORDS)
    ? [
        `## Focused review \`Checks:\` must name concrete checks (not generic "${value}")`,
      ]
    : [];
};

const COVERAGE_REQUIREMENTS: readonly [RegExp, string][] = [
  [FULL_DIFF_MENTION, "full diff"],
  [CALLERS_MENTION, "callers"],
  [TESTS_MENTION, "tests"],
  [NO_GAPS_MENTION, "no gaps"],
];

const checkCoverageField = (raw: string): string[] => {
  const value = raw.trim();
  if (!value || ANGLE_BRACKET.test(value) || NONE.test(value)) {
    return [
      "## Focused review `Coverage / Gaps:` must attest full diff, callers, tests and no gaps",
    ];
  }
  const hasGap = [...value.matchAll(GAPS_CLAUSE)].some(
    (m) => !EMPTY_GAP_VALUE.test((m.groups?.val ?? "").trim())
  );
  if (hasGap) {
    return [
      `## Focused review \`Coverage / Gaps:\` reports unresolved gaps: ${value}`,
    ];
  }
  const missing = COVERAGE_REQUIREMENTS.filter(([re]) => !re.test(value)).map(
    ([, label]) => label
  );
  if (missing.length > 0) {
    return [
      `## Focused review \`Coverage / Gaps:\` is incomplete (must confirm ${missing.join(", ")})`,
    ];
  }
  return INCOMPLETE_COVERAGE.test(value)
    ? [
        `## Focused review \`Coverage / Gaps:\` indicates partial or incomplete coverage: ${value}`,
      ]
    : [];
};

const extractBuilderTrailers = (message: string): string[] => {
  const paragraphs = message
    .replaceAll("\r\n", "\n")
    .trim()
    .split(PARAGRAPH_BREAK)
    .map((p: string): string => p.trim())
    .filter(Boolean);
  if (paragraphs.length < MIN_TRAILER_PARAGRAPHS) {
    return [];
  }
  const trailerLines = (paragraphs.at(-1) ?? "")
    .split("\n")
    .map((l: string): string => l.trim())
    .filter(Boolean);
  const parsed = trailerLines.map((line) => TRAILER_LINE.exec(line)?.groups);
  if (parsed.some((groups) => groups === undefined)) {
    return [];
  }
  return parsed
    .filter((groups): boolean => BUILDER_TRAILER_KEY.test(groups?.key ?? ""))
    .map((groups): string => (groups?.value ?? "").trim());
};

const checkCommitAttribution = (
  commit: BuilderCommit,
  reviewerSession: ParsedSession | undefined
): string[] => {
  const short = commit.sha.slice(0, SHORT_SHA_LENGTH);
  const trailers = extractBuilderTrailers(commit.message);
  if (trailers.length === 0) {
    return [
      `commit ${short} in base..head lacks builder session trailer (\`Agent-Thread:\` or \`Agent-Session:\`)`,
    ];
  }
  return trailers.flatMap((raw): string[] => {
    const builderSession = parseSessionId(raw);
    if (!builderSession) {
      return [
        `commit ${short} in base..head has invalid builder session trailer: ${raw || "empty"}`,
      ];
    }
    return reviewerSession && isSameSession(reviewerSession, builderSession)
      ? [
          `## Focused review \`Reviewer session:\` (${reviewerSession.raw}) matches builder commit ${short} trailer (${builderSession.raw}); independent reviewer session required`,
        ]
      : [];
  });
};

const checkBuilderIndependence = (
  reviewerSession: ParsedSession | undefined,
  builderCommits: BuilderCommit[] | undefined
): string[] => {
  if (builderCommits === undefined) {
    return [
      "could not read commits in base..head to verify reviewer session independence",
    ];
  }
  if (builderCommits.length === 0) {
    return ["no commits in base..head to verify builder session attribution"];
  }
  return builderCommits.flatMap((commit) =>
    checkCommitAttribution(commit, reviewerSession)
  );
};

const checkReviewScalarFields = (
  values: ReadonlyMap<ReviewFieldName, string>
): { errors: string[]; reviewerSession: ParsedSession | undefined } => {
  const reviewer = values.get("Reviewer");
  const sessionRaw = values.get("Reviewer session");
  const reviewerSession =
    sessionRaw === undefined ? undefined : parseSessionId(sessionRaw);
  const resultVal = values.get("Result");
  const checksVal = values.get("Checks");
  const coverageVal = values.get("Coverage / Gaps");
  return {
    errors: [
      ...(reviewer !== undefined &&
      (ANGLE_BRACKET.test(reviewer) || !REVIEWER_MODEL.test(reviewer))
        ? ["## Focused review `Reviewer:` must be `<provider>/<model>`"]
        : []),
      ...(sessionRaw !== undefined && !reviewerSession
        ? [
            "## Focused review `Reviewer session:` must be a concrete non-placeholder session ID",
          ]
        : []),
      ...(checksVal === undefined ? [] : checkChecksField(checksVal)),
      ...(coverageVal === undefined ? [] : checkCoverageField(coverageVal)),
      ...(resultVal === undefined || RESULT_CLEAR.test(resultVal)
        ? []
        : [
            `## Focused review \`Result:\` must be \`clear\` (got \`${resultVal || "empty"}\`)`,
          ]),
    ],
    reviewerSession,
  };
};

/**
 * Validates the PR body's single `## Focused review` section against current target ref, tip SHA,
 * merge-base SHA, head SHA and all `base..head` builder trailers. Note: git trailers and PR body
 * text are self-attested; this verifies internal consistency, not host-level isolation.
 */
export const checkFocusedReview = (
  lines: MarkdownLine[],
  ctx: FocusedReviewContext
): { errors: string[]; outside: MarkdownLine[] } => {
  const section = focusedReviewSectionOf(lines);
  if (!section.hasReview) {
    return {
      errors: ["missing ## Focused review section in PR body"],
      outside: lines,
    };
  }
  if (section.count > 1) {
    return {
      errors: ["ambiguous: multiple ## Focused review sections in PR body"],
      outside: section.outside,
    };
  }
  const { duplicates, values } = extractReviewFields(section.review);
  const scalar = checkReviewScalarFields(values);
  const blocking = section.review
    .filter((line) => BLOCKING_FINDING.test(line.text))
    .map(
      (line) =>
        `## Focused review line ${line.line} lists an unresolved blocking finding (P0–P2): ${line.text.trim()}`
    );
  return {
    errors: [
      ...(EXACT_FOCUSED_REVIEW_H2.test(section.headingText)
        ? []
        : [
            `## Focused review heading must be exact (\`## Focused review\`, got \`${section.headingText.trim()}\`)`,
          ]),
      ...fieldErrorsOf(duplicates, values),
      ...scalar.errors,
      ...checkReviewedRefs(values, ctx),
      ...blocking,
      ...checkBuilderIndependence(scalar.reviewerSession, ctx.builderCommits),
    ],
    outside: section.outside,
  };
};

export const readRepository = () =>
  runGhOrExit([
    "repo",
    "view",
    "--json",
    "nameWithOwner",
    "--jq",
    ".nameWithOwner",
  ]).trim();

export const readPrFiles = (pr: number, repository: string) =>
  runGhOrExit([
    "api",
    "--paginate",
    `repos/${repository}/pulls/${pr}/files`,
    "--jq",
    ".[] | .filename, (.previous_filename // empty)",
  ])
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

export function reportDoorResult(
  verb: string,
  label: string,
  errors: string[],
  checkOnly: boolean
): boolean {
  if (errors.length > 0) {
    console.error(
      [`Refusing to ${verb} ${label}:`, ...errors.map((e) => `  - ${e}`)].join(
        "\n"
      )
    );
    process.exit(1);
  }
  if (checkOnly) {
    console.log(`OK: ${label} passes ${verb} checks`);
    return true;
  }
  return false;
}

const failMergeUsage = (reason: string): never => {
  console.error(reason);
  process.exit(2);
};

export const parseMergeArgs = (): {
  checkOnly: boolean;
  ignoreBase: boolean;
  pr: string;
} => {
  const usage = "Usage: tools/merge-pr.sh <pr> [--check-only [--ignore-base]]";
  const parsed = parseScriptArgs({
    allowPositionals: true,
    options: {
      "check-only": { type: "boolean" },
      "ignore-base": { type: "boolean" },
    },
    usage,
  });
  const { "check-only": checkOnly = false, "ignore-base": ignoreBase = false } =
    parsed.values;
  const [pr, ...extra] = parsed.positionals;
  // The door writes the squash commit itself: a caller's --body or a branch commit can't carry a closing keyword.
  if (!pr || pr.startsWith("-") || extra.length > 0) {
    return failMergeUsage(usage);
  }
  if (ignoreBase && !checkOnly) {
    return failMergeUsage("--ignore-base is only allowed with --check-only");
  }
  return { checkOnly, ignoreBase, pr };
};
