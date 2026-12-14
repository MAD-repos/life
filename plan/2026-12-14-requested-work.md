# Restart on requested work [DONE]

Created: 2026-12-14
Updated: 2026-12-14
Branch: t3/reassess-life-agent-structure
Thread: 997af367-0b09-4340-affd-6058688c9f78
Worktree: t3-894e8a9c-7882db71afb90fc9
PRs: #3175

Goal: Run explicit asks and their follow-ups without paying for a backlog or mixing unrelated work in one session. Keep memory, approval, existing commitments and scheduled waits intact.

## Milestones

- [x] M1 Restart policy · D01. Verify wake sources and independent plan review.
- [x] M2 Dispatch · D02. Test cold start, deliberate work, follow-ups and isolation.
- [ ] M3 Delivery · D03. Check, independent review, merge and verify installation.
- [ ] M4 Activation · D04. Prove quiet restart and the chosen runtime in private.

## Decisions

D01 · Owner approved direct requests and follow-ups first, retiring broad legacy listening, retaining commitments, one selected runtime and medium effort. Preserve old work by suspending its automated wakes. Do not delete assignments, cards, waits or events. No migration or prompt change.
D02 · Opt-in requests-only setting, recorded as a start instant via the settings switch. Hold preexisting worker assignments and automatic work at dispatch, including steering and retries. Disable new automatic assignments and import-triggered work. Keep deliberate asks, answers, and follow-ups on newly requested work. Do not replay old owner events just because intake was offline. Old broad assignments must not become the default destination of fresh work. Keep the normal mode compatible. Reuse a session only for the same assignment and subject, otherwise rebuild from the assignment record. No sibling wake leakage in this mode.
D03 · Use the standard service settings and runtime handover paths. Check delivery before writing any new key. No personal data or operational state in this repository.
D04 · Check existing open cards and commitments first. Exercise a copy of live dispatch inputs offline without providers and check synthetic direct work. Configure the agent service alone. Verify the actual runtime, effort, no backlog turns, and responsiveness. Turn the service back off on unexpected dispatch or a runtime failure. No external acts or manufactured owner asks.

## Amendment A1

Plan review found that receipt time can replay old actions, existing workers own cards, and switching defaults leaves overrides. Keep those workers, suspend old listening before routing and dispatch. Keep poll cursors and the old records. On pre-existing assignments accept only newly authored requests and explicit answers/revisions by original action time, never inferred completion. A new explicit wait after requested work is the only way to hear external follow-ups again. Strip inherited standing filters at that boundary. Filter steering and disable background compaction. New untargeted handoffs get a distinct assignment with deduplication. Resume only an uncontaminated same-subject session. Check provider selection and move deadlines on dormant workers. Verify effective runtime, login, model and effort for all before admitting live work. Exercise guards on fake inputs and the local snapshot, without model calls on the snapshot.

A1 independent recheck passed. A runtime move alone does not count as a requested wait.

## Amendment A2

The focused review found that suspended words could block completion, later assignments could inherit a newly registered worker’s task, and an explicit retry could duplicate a handoff. Apply the same action boundary to refusals. Keep a task-specific brief on its registration assignment only. Reuse the receipt for the returned destination. Tests exercise each path, including the refusal for a genuinely new question.

## Amendment A3

A new handover of an old matter needs its first turn even when the inherited deadline is suspended. Admit only a newly requested, committed move of this assignment until its first turn begins. A runtime switch alone stays quiet. Capture missing message positions before a requested wait becomes visible, without advancing existing positions. Test the move past its timeout and a fast reply before the first listening poll.

## Amendment A4

An unreadable inbox has no reliable end position. Preserve its place for recovery, page through row metadata when it returns and bound message content reads by the requested work. Do not hydrate old attachments or advance past an unread reply. Exercise a failed initial read, a missing source and recovery.

## Amendment A5

Handle his explicit Hand Back, Resume and Re-point as actions with their own times, separate from the clock and runtime changes. Cache the accepted hand-back in the rebuildable matter index. Keep the source log unchanged. Queue one fact per successful directive on the affected assignment, surviving a restart. Do not steer a new subject into the old turn or wake on stale actions. Exercise actual dispatch after reopening the service store.

## Amendment A6

Re-point keeps the assignment ID. Record where the subject changed in the existing service cursors, even when the worker is stopped. Keep the original words, notes and brief off the new task. Require a fresh session and a new wait after the latest change, including a return to a previous matter. Check the actual instructions, polling and wait replacement across restarts.

## Amendment A7

A ledger handoff can precede the next intake. Bind it to the subject at the time of writing and check that binding on intake, dispatch and reads. Keep superseded words in the ledger. Limit origin reads to the current handoff. Only questions admitted for this subject can be read, answered or prevent completion. Exercise an old and new handoff and question across a re-point and restart.

## Amendment A8

Check each returned conversation entry against the same handoff permission as the selected entry. Check the receiving assignment’s event position as well as the ledger destination when reading forwarded work. Exercise actual returned words and a handoff displaced onto another assignment.

## Amendment A9

Supersedes the in-place re-point in A6 for requested work. A worker may serve several matters. Each matter keeps its own assignment, which owns its history, cards and notes. Select an existing assignment for that worker and matter or open a new one. Keep the old assignment open for replies, suspending its prior waits and unhanded instructions. Keep a running turn on its own assignment. Check delayed polling, answers after switching, draft history and resumed context.

## Outcome

Implemented the requests-only switch, scoped event selection, new handoffs and runtime checks. The isolated startup replay retained open cards and assignments and attempted no provider calls through handovers and a second startup. Synthetic tests cover deliberate revisions, deadlines and overlapping waits. Delivery and live activation remain separate checks in the private thread. Install while paused, enable the setting with the chosen runtime, then check each handover. Pause on unexpected work or a provider mismatch. Remove the setting while paused before a downgrade.
