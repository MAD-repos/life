import { gitOut } from "@life/server/src/core/git";
import { isSwiftFile } from "../gates/check-scope";
import { hasPassedWhole } from "../gates/check-trees";
import { parseScriptArgs } from "../shared/script-cli";
import { parseMarkdown, runGhOrExit, verdictSectionOf } from "./door-helpers";

interface Review {
  baseRefOid: string;
  body: string;
  headRefOid: string;
  number: number;
  state: string;
}

const DETAIL =
  /^(?:Reviewed-by|Head|Plan|Findings|Fixes after review|Tracked issues|Verdict):/u;

const reviewSummaryOf = (
  pr: Review,
  tree: string,
  hasProof: boolean
): string => {
  const { lines, hasOpenFence } = parseMarkdown(pr.body);
  if (hasOpenFence) {
    throw new Error("Unclosed Markdown fence in PR body");
  }
  const { verdict } = verdictSectionOf(lines);
  const details = verdict
    .map(({ text }) => text)
    .filter((line) => DETAIL.test(line));
  return [
    `#${pr.number} ${pr.state} · base ${pr.baseRefOid} · current head ${pr.headRefOid}`,
    `Tree ${tree} · head tree only, base freshness unchecked · whole local proof ${hasProof ? "recorded" : "missing"}`,
    "Reported review only. Verify reviewer identity independently. The door checks listed fixes and rebases.",
    ...(details.length > 0 ? details : ["No review recorded."]),
  ].join("\n");
};

if (import.meta.main) {
  const { positionals } = parseScriptArgs({ allowPositionals: true });
  const [pr] = positionals;
  if (!(pr && /^\d+$/u.test(pr)) || positionals.length !== 1) {
    throw new Error("Usage: tools/sweep.sh --review NUMBER");
  }
  const data: Review = JSON.parse(
    runGhOrExit([
      "pr",
      "view",
      pr,
      "--json",
      "number,state,headRefOid,baseRefOid,body",
    ])
  );
  const tree = gitOut(".", [
    "rev-parse",
    "--verify",
    `${data.headRefOid}^{tree}`,
  ]);
  const files = gitOut(".", [
    "diff",
    "--no-renames",
    "--name-only",
    "-z",
    `${data.baseRefOid}...${data.headRefOid}`,
  ]).split("\0");
  const summary = reviewSummaryOf(
    data,
    tree,
    hasPassedWhole(".", tree, { swift: files.some(isSwiftFile) })
  );
  process.stdout.write(`${summary}\n`);
}

export { reviewSummaryOf };
