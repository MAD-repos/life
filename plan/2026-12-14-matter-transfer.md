# Complete the transfer to Matters [DONE]

Created: 2026-12-14
Updated: 2026-12-14
Branch: t3/complete-matter-transfer
Thread: 997af367-0b09-4340-affd-6058688c9f78
Worktree: t3-894e8a9c-7882db71afb90fc9
PRs: #3175 (requests-only restart)

## Goal

After the quiet restart the owner asked for full migration. Retire the old general monitoring assignments and their worker profiles, preserving history and actionable work. Retain the explicit requests and follow-ups policy. No new monitoring, synthetic owner instructions, approvals, sends, or model backfill.

## Milestones

- [x] Inventory · D01. Map unresolved work and identify settled or superseded cards.
- [x] Rehearsal · D02. Exercise the complete transfer, retry and card routing on a private copy.
- [x] Transfer · D03. Verify the live result and quiet restart.

## Decisions

D01 · Use existing open matters first. Give each distinct missing outcome a matter backed by its source. Keep actionable decisions, original card ids and reply options. Withdraw stale questions with the normal writer. Keep scoped context and next steps without copying general monitoring instructions. Never mark an unproven action done.

D02 · One private data operation using existing writers, with no change to schemas or shipped software. On a copy, resolve each owner through requestAssignmentsOf, including held and waiting cards. Exercise real answer polling on copied cards. Assert no automatic wakes, no orphaned cards or active general workers, and no change to the standing roles or unrelated work.

D03 · Save a private snapshot. Pause the service without changing the request cutoff, confirm no active turns and take the service and memory locks. Recheck input identities. Append idempotent matter events with appendMatterEvents, then move assignments and card routes in one store transaction via writing, moveAssignment, scoped openAssignment, request_owner and closeOpenAssignment. Use fresh standard worker profiles. Retain historical rows and archived notes. Do not change truth or the archive. On interruption keep the service paused, check committed state, and complete only missing steps using the original source ids. Verify before and after resuming.

## Amendment A1

The existing card pin writer only inserts. Preserve the original asked events, including historical agent, assignment and absent matter. The retained cards have no matter or step subject, draft or action that closes a matter. File each decision as a step citing both a raw source and the card. Keep the inbox card in place. Compare and swap just its request_owner row with runWrite inside writing, requiring exactly one change from its known assignment. Verify requestAssignmentsOf, requestHoldersOf and pendingOwnerRequestsOf before accepting the store commit. The matter step records the pending decision. The original card does not gain a retroactive subject.

Verify the live checkout matches the installed revision for all transfer writers. Turn off dispatch, check the unchanged cutoff, take the service and memory locks, briefly stop only the verified gateway and watch helpers and take their service locks until exit. Leave the archive running. Check the snapshot, input hashes, pending questions, handoffs, events and moves again. Refuse any actionable unprocessed event or incomplete handover. Previously refused changes and runtime-only switches without a turn confer no wake. Preserve scoped assignments and their queues, with no shown-step rows to lose. No new owner-opened work. Use standard profiles with no inherited session. For new assignments set an empty filter list with no effective deadline. Require zero eligible clock, event or listening wakes.

Append the missing matter events in one batch with expected revisions. Check acceptance and the fold. Withdraw stale cards with appendWithdrawals in one batch before closure. Recheck every original card, withdrawal and replacement before closing. Abort on changed answers or refusals. Commit scoped assignment moves, new assignment creation, retained card routes and old closures together. Keep dispatch off on failure. Resume by matching exact events, withdrawals and committed state. Never rewrite history. Verify the live routes before resuming, then check the helpers and turn count.

On a private, network-disabled copy, interruption after each append batch, inside the transaction and immediately after commit recovered with no duplicates. Two reconciliations and six ticks attempted zero provider calls. Each retained card answered on the copy produced one admitted event on the intended assignment after repeated polling. Unrelated cards were unchanged.

## Outcome

Completed the operational transfer and confirmed the live service resumed with the original cutoff. No active general monitoring assignment or card route to one remains. Scoped waits and their historical deadline warnings remain dormant. No unsolicited turn began.

The writer enriched some source references with sender metadata. Verification stopped before withdrawals, matched the persisted events using the same sender lookup and resumed without duplicate steps. A simulated concurrent answer on a copy also stopped the transfer. No private records or operational scripts ship with this plan.
