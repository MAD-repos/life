# Incremental verifier approval [REVIEWING]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/approval-receipt-kick

Confirm a saved approval and start the next step immediately. The owner authorized incremental verifier approvals on 17 December. CI and publication checks still cover the whole candidate.

- After the journal append, print the full candidate and the receipt hash already bound in state. Never print the token or receipt. Release the shell lock before the same detached trusted kick as report. Failure and claim never kick.
- Keep the latest independently verified approval and its production base in promoter state when consuming the receipt, before hosted dispatch. Preserve through failure, repair and restart. Revalidate it against the journal. Never derive authority from PR metadata or a journal row alone.
- With unchanged production and A on the first-parent chain of C, use the verifier diff A..C (no rename detection). No delta needs no launch. Otherwise require a fresh exact-C token. List all production..C verifier files, marking unchanged ones already approved at A. Include every delta path even when reverted to production. Reuse no approval across base changes, missing evidence or divergent history. Old states without this evidence start with full review.
- Exercise synthetic repositories only. Check receipt secrecy, lock release, successful and rejected kicks, a failed approved run followed by unchanged and edited verifier files, a revert, restart, missing proof, second-parent ancestry, unrelated candidate and moved production. Keep tests focused in the light lane.

## Milestones

- [x] Plan · Independent review
- [x] Approval · Receipt, kick and incremental review
- [ ] Proof · Rehearsals and strict review
- [ ] Land · Verify remote squash

Independent plan review passed. Bind a narrow request to A and withdraw it if its receipt disappears before consumption. Implemented the confirmation, detached kick and receipt-bound range selection. The light lane passed 20 focused tests with 121 assertions. Next, obtain independent strict review and verify the squash through the merge door.
