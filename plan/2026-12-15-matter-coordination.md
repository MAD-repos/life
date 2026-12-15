# Who owns the next move when Matters overlap? [DRAFTING]

Created: 2026-12-15
Updated: 2026-12-15
Branch: t3/life-agent-harness-plan
Thread: 997af367-0b09-4340-affd-6058688c9f78
Worktree: t3-894e8a9c-7882db71afb90fc9
PRs: None

This draft follows the [independent proposal](2026-12-15-disposable-agents.md) and [Markdown discussion](2026-12-15-matters-as-markdown.md). It records a change of recommendation and two alternatives from the owner. All are design proposals. No code, prompt, migration, automation, model trial or change to requests-only is authorized here.

**Superseded on waits and daily review.** Use the [current activation plan](2026-12-15-agent-activation.md). Every ongoing wait needs a reasoned fallback. Daily reconciliation belongs in the design. The alternatives below are preserved for comparison.

## Milestones

- [x] Isolation · Resolve the distinction between a Matter's responsibility and a session.
- [x] Coordination · Compare daily reconciliation with direct negotiation between agents.
- [ ] Decision · Challenge the recommendation on concrete overlaps before choosing any implementation.

## One logical agent per Matter

Give every active Matter one accountable owner by default. The Matter itself can supply the identity. Its living document holds the goal, current understanding, original instructions, corrections, evidence, unresolved decisions and commitments. Its subscriptions describe when it needs attention. Its reasoning comes from a replaceable session. A named permanent process is unnecessary.

I previously questioned whether a Matter needed even a logical agent. I underestimated the value of giving each outcome a stable place to receive events. A permissive intake stream would overwhelm a shared conversation and force unrelated work through repeated compaction. Keep context local even when sessions use the same model. A worker can handle several related Matters together where reading the same evidence once improves the decision. Each retains its own instructions, authority, waits, history and way to end. Separate them again when their context or responsibilities diverge.

An agent investigates, updates the document and records what should wake it. It can then disappear. After weeks of silence a new session can recover from the document and relevant evidence. Reuse warm context when useful. A corrected instruction must change the current account as well as the timeline. A stale session must never reinstate an old instruction.

- **Event only.** Wake when the awaited reply arrives. No recurring reasoning to renew interest.
- **Event with fallback.** Wake on a reply, or on Friday if still waiting. Check newer evidence before interrupting.
- **Explicit time.** Honor a requested reminder. Time alone is a reason here.

Preserve the existing wait and wake mechanism. Today's [wait validation](../apps/server/src/agent-service/wakes/wake-rule.ts) requires an explicit assignment wait to end between five minutes and seven days ahead. [Requested work](../apps/server/src/agent-service-reads/requested-work.ts) further limits dispatch. Indefinite event-only waits are a proposed change. A match, an eligible wake, a model turn and an interruption are separate events.

Ask Life handles direct conversation. Discovery examines coherent groups of new evidence and can identify work before a Matter exists. A bounded cross-Matter investigation can follow a connection across projects without receiving the whole stream. None of these requires a permanent global conversation.

## The objections worth keeping

A single exchange can cause duplicate research, conflicting drafts or multiple interruptions. Isolated agents may miss a pattern across unrelated work. Bad grouping can multiply agents or mix unrelated instructions. New opportunities have no incumbent agent. Broad subscriptions can cost more than the work merits. Reconciliation addresses duplication and drift. Discovery and selective cross-Matter reasoning still have distinct jobs.

## The owner's two alternatives

**Daily reconciliation.** A disposable session reviews the current shape of open work. Compare intended outcomes, actual responsibilities, owners, pending actions and waits. Find duplicate obligations, sensible groupings and gaps. Let the model judge whether related work fits comfortably in one context. This is simple, has a natural stopping point and can catch convergence that neither agent noticed. It can arrive too late for today's decision. Reading all documents every night could recreate the global context problem.

**Agent coordination.** At creation, look for relevant work. An agent can take related work, steer an existing owner with the evidence and retire, or stay separate. On later wakes, agents can notice convergence and agree on a handoff. This has the freshest local context and can prevent waste immediately. Repeating a roster check at every wake makes unrelated activity more expensive. Two workers can each defer to the other, both act, or wait for an acknowledgement from a dormant session. A message alone cannot transfer responsibility.

## Recommendation

Use the first approach for cleanup. Borrow a targeted referral from the second. Keep the model free to investigate. Give software the concrete job of ensuring that only one owner can commit the same action.

1. **At discovery**, show plausible existing outcomes alongside new evidence. Reuse a Matter when the same result would settle both. A session can attach evidence and stop once the receiving record has accepted it. No agent conversation is required. When uncertain, keep distinct work visible.
2. **During work**, let agents point out a specific overlap. No compulsory survey of peers. If two Matters need the same reply, make one agent responsible for that reply and link its result to both. Before presenting a competing draft or committing an action, check current ownership, exact pending requests and receipts. Match the actual obligation. Two independent replies to the same person can both be legitimate. A mistaken semantic match remains possible. Defer a disputed action for focused resolution while preserving both responsibilities.
3. **Once a day at most**, reuse the existing night pass to look across a small index of open outcomes, owners, promised moves and waits. Start with changes, compare against all open candidates including quiet ones, and page through untouched groups over time to find older misses. Only open documents where judgment is needed. Skip reasoning when there is no plausible overlap or uncovered work to examine. Closed history stays out of routine review. Retrieve a particular ending or dismissal only if needed to avoid recreating it. Never wake every worker for housekeeping.

The daily review is a maintenance opportunity. It never serves as the mechanism for waking a waiting agent, handling an urgent conflict or keeping a promise on time.

### Distinguish three decisions

- **Merge outcomes** when the same proof satisfies all remaining obligations. Two copies of booking the same repair can become one. Keep old links and provenance.
- **Share a move** when one action advances different outcomes. One email may confirm an appointment and request a refund. Booking confirmation leaves the refund outstanding.
- **Share context** when the same research helps independent decisions. Related Matters can use one session temporarily, or just link the evidence. A shared person alone justifies none of these changes.

Avoid reshuffling ownership for tidiness. Prefer a link when the benefit is unclear. Keep the owner who already holds the outstanding action unless a real constraint requires moving it. Leave the original responsible until the destination has durably accepted the work. A failed or interrupted transfer leaves one accountable owner and cannot strand a wait. Preserve answers in flight, proof, approvals, scope, privacy, holds and dismissals. Never infer broader authority from a merge. Recheck current revisions before applying changes. Do not resend an action whose outcome is unknown.

## What exists today

At `85f02c495`, [candidate retrieval](../apps/server/src/memory/matters/matter-candidates.ts) and the [observer](../prompts/memory-matter-observer.v12.md) already help reuse work at intake. [Night processing](../apps/server/src/host/night/matter-night.ts) calls a [bounded review of due Matters](../apps/server/src/memory/matters/matter-sweep.ts). Its unit of review is a due Matter. These paths do not establish an existing general review of overlapping responsibilities. The [event router](../apps/server/src/agent-service/wakes/event-queue.ts) permits different agents to hear the same event. [Merged links](../apps/server/src/memory/matters/matter-index-reads.ts) and [handover tests](../apps/server/src/agent-service/moves/matter-reassignment.test.ts) provide useful precedent. A working handoff for two overlapping Matters is still unproven.

## How to challenge this choice

On paper, consider a duplicate opened while the original sleeps, two different outcomes sharing one message, a new instruction during transfer, an interrupted handoff, a dismissed outcome resurfacing, and overlapping waits that turn out to be unrelated. Remove every session between steps. Who still owns each obligation? What wakes it? What can no longer happen twice?

Any later authorized comparison should count lost commitments, wrongful merges, duplicate actions, owner interruptions, missed connections, time to useful action and actual model calls. If immediate referrals reliably handle every conflict and the daily pass adds no value, drop the daily model work. If important overlap is repeatedly missed before the review, identify the missing evidence at the decision point before requiring negotiation on every wake.
