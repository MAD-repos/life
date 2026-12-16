// The independent approval of verifier changes: a one-time token in the launched approver's brief, a hashed receipt.
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import { clock } from "@life/server/src/core/clock";
import { sha256Hex } from "@life/server/src/core/hash";
import type { PromotionState } from "./promotion-state";
import { readState } from "./promotion-state";

const SHA = /^[0-9a-f]{40}$/u;

const approvalsPath = (common: string): string =>
  join(common, "life-promotion-approvals.jsonl");

const tokenHashOf = (token: string): string => sha256Hex(token);

interface ApprovalEntry {
  candidate?: string;
  receipt?: string;
  reviewer?: string;
}

/**
 * Approved: a receipt for C, the sha256 of the one-time token only the launched approver's brief held. The state keeps
 * only the receipt's own hash, so neither the token nor a receipt can be forged from it; the journal never holds the
 * token, and a token approves once.
 */
const isApproved = async (
  common: string,
  candidate: string | undefined,
  expected: PromotionState["approval"]
): Promise<boolean> => {
  const file = Bun.file(approvalsPath(common));
  if (
    !(await file.exists()) ||
    expected === undefined ||
    expected.candidate !== candidate
  ) {
    return false;
  }
  return (await file.text())
    .split("\n")
    .filter(Boolean)
    .some((line: string): boolean => {
      const entry: ApprovalEntry = JSON.parse(line);
      return (
        entry.candidate === expected.candidate &&
        Boolean(entry.reviewer) &&
        tokenHashOf(entry.receipt ?? "") === expected.tokenHash
      );
    });
};

/**
 * Records the launched independent reviewer's approval of the verifier changes in P..C, bound to C by the one-time
 * token in its brief. A builder without that brief cannot approve its own candidate.
 */
const approve = async (
  common: string,
  args: { candidate: string; note: string; reviewer: string; token: string }
): Promise<void> => {
  const { approval } = await readState(common);
  if (!(SHA.test(args.candidate) && args.reviewer !== "")) {
    throw new Error(
      "Usage: approve <full candidate sha> <reviewer> <token> [note]"
    );
  }
  if (
    approval?.candidate !== args.candidate ||
    tokenHashOf(tokenHashOf(args.token)) !== approval.tokenHash
  ) {
    throw new Error(
      "This approval's token was not issued for this candidate: only the launched approver can approve it"
    );
  }
  if (await isApproved(common, args.candidate, approval)) {
    throw new Error("This approval's token was already used");
  }
  const { token, ...fields } = args;
  await appendFile(
    approvalsPath(common),
    `${JSON.stringify({ at: clock().toISOString(), ...fields, receipt: tokenHashOf(token), thread: approval.thread })}\n`
  );
};

export { approve, isApproved, tokenHashOf };
