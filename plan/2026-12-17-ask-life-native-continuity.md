# Keep Ask Life working and keep the owner informed [PAUSED]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/ask-life-continuity-plan

Planning complete. Implementation awaits the owner's go-ahead. This continues the [native agent baseline](2026-12-17-native-agent-baseline.md) after #3435. Compare at the current effort and address conversation continuity before broader context work.

**Success means the owner can give Life a difficult task, leave, return, steer it and get a verified outcome without chasing an agent.** Use T3 with Codex as the reference for interactive work. Life adds reliable memory, durable follow-up and a phone experience that can survive a disconnected conversation.

Keep Life's own memory and separate working folders. Keep Astra at medium effort, existing approval and send checks, read-only turns, per-turn credentials and the current requests-only setting. Leave skill discovery and unrelated runtime changes aside. Measure cost and latency now. Defer cost optimization until continuity works.

## Milestones

- [x] Plan · Record the decisions, current failure modes and acceptance checks.
- [ ] P0 · Keep long asks visible, steerable and stoppable without a wall-clock cutoff.
- [ ] P1 · Make delegation, queue state and result delivery reliable for both agent and owner.
- [ ] P2 · Let the native runtime manage conversation length and compaction.
- [ ] P3 · Supply the context that affects decisions and compare outcomes at equal effort.
- [ ] P4 · Extend the proven behavior to initiative across Matters.

## One case to prove first

Use a synthetic request to compare two supplier offers. One worker is busy. A second can investigate independently. One result needs an owner decision. The owner corrects the deadline, closes the phone, then returns after five minutes. Restart the helper in a separate run.

The owner can see what has started, what is waiting and why, change the request or stop it, and receive the result in the original conversation. Each result accounts for the corrected deadline. Nothing is silently dropped or repeated. The agent can handle an equivalent request directly when all evidence is already available.

## P0. Keep working without going silent

The [five-minute limit](../apps/server/src/agent-service/main-session/main-turn-limit.ts) was meant to free the next ask. It cancels productive work too. Remove that cutoff. Preserve [steering](2026-12-17-steered-replies.md), explicit Stop and prompt handling of new asks. A refused steer must leave the new request visible and recoverable.

Reuse [public progress and replay](2026-12-16-ask-life-progress.md). Show the last confirmed activity and distinguish working, waiting, disconnected and interrupted. Keep quick answers direct. A connection heartbeat proves connectivity only. When the owner leaves, deliver a useful result, blocker or decision through the existing thread and permitted notifications. Avoid repetitive updates and private reasoning.

Change [turn recovery](../apps/server/src/agent-service/agent-turns/recover-agent-turns.ts) with the cutoff. It currently skips watched asks on the assumption the caller will end them. Keep bounded startup, provider failure detection, cancellation and lost-process recovery. A quiet tool can still be healthy. Reconcile uncertain actions before retrying. Settle the turn and thread entry together, once.

**Prove it** with a controlled clock past five minutes, a long tool, a dead runtime, Stop racing completion, a steer during startup and a phone reconnect. Check the phone's stream idle timeout separately. A dropped connection must neither cancel the work nor start it again.

## P1. Give the agent a dependable handoff

This is the main design investment. Native helpers remain available within a turn. Life assignments carry work that must outlive it. Let the agent choose. Keep one dispatcher.

For example, the owner could see “One quote is ready. The second check is queued because the assigned agent is busy. You can leave this conversation. The comparison will appear here.” Only promise that return when Life has recorded who will finish the comparison and how the result will reach the owner.

1. **Make status truthful.** [The thread read](../apps/server/src/agent-service-reads/thread-reads.ts) treats a handoff without an end as running. [The timing estimate](../apps/server/src/agent-service-reads/agent-service-turn-reads.ts) can end at the first worker turn, even if the worker only set a wait. Derive shared status from the assignment, queue, actual turns, waits, requests and outcome. Distinguish accepted, queued, running, waiting, completed, failed and cancelled. Label estimates by what they predict. Show unknowns honestly.
2. **Make the receipt useful immediately.** Return the work reference, current state, known queue reason, expected next event or credible timing, what can continue independently and where the result will arrive. Surface changes to the agent and phone from the same evidence. Allow independent work to proceed. Preserve ordering for dependent work and isolate simultaneous Matters.
3. **Deliver results without polling.** Extend the existing [handoff](../apps/server/src/agent-service/main-session/main-session-handed-work.ts) and [late reply](../apps/server/src/agent-service/main-session/main-questions.ts) paths. Notify a relevant active turn with evidence. Otherwise persist the result against the original ask, show it in the thread and include it on resumption. Use authorized worker wakes for outstanding follow-up. A worker result never impersonates the owner or starts an unsolicited main turn.

**Prove it** with a busy worker, out-of-order results, a wait after the first turn, a failed handoff, a late answer, restart between receipt and delivery, duplicate delivery and a stopped or superseded request. No repeated status reads should be necessary. A result reaches its intended recipient once. A notification alone never proves completion.

## P2. Preserve the conversation

[Life's reset policy](../apps/server/src/agent-service/main-session/main-session-fresh.ts) aimed to avoid foreground compaction and paying to reread cold history. It replaces sessions above 150,000 tokens or above 75,000 after an idle hour, subject to compaction. A fresh start carries three exchanges and clips each answer to 600 characters. Idle compaction is already off in requests-only mode.

Prefer native resume and compaction. Remove size and idle resets, speculative idle compaction and artificial context overrides on the Ask Life path, starting with Codex. Check shared worker settings separately. Keep real provider limits. Releasing a warm process must preserve its conversation. Retain safe recovery for missing sessions, stale rules, deleted history and changed authority. Refresh credentials and standing instructions. Recover outstanding decisions, commitments and evidence from Life when a fresh session is unavoidable.

**Prove it** across both old thresholds, idle time, native compaction, process restart, an updated brief and deleted content. An earlier correction outside the last three exchanges still governs the answer. Obsolete permissions and deleted material stay out.

## P3. Give judgment the right inputs

Before the first tool choice, supply active owner instructions with scope and expiry, the current goal, latest correction, relevant commitments, work already underway and what changed. Separate authority from evidence. Keep detailed references available on demand. Test a new ask, a resumed wake and a changed priority. Leave investigation, delegation and presentation to the agent.

Compare matched synthetic tasks in T3 and Life on the same Codex model at medium effort. Include a short lookup, a long investigation, a blocked decision and concurrent Matters. Vary wording and tool availability. Check actual outcomes, time to useful progress, missed or duplicate work, owner interventions, status reads and cost. Record which build ran. A prompt evaluation alone cannot establish parity.

## P4. Initiative

Once requested work passes, use existing Attention, Matter and wake mechanisms to assess which incoming changes merit investigation, further effort, silence or interruption. Test competing priorities and cases where nothing should happen. Leave live activation to a separate owner decision.

## Next action

Before implementation, review the plan independently and reproduce the long ask and busy-worker case on the current baseline. Land the visible progress and recovery changes with removal of the cutoff. Then prioritize handoff status and result delivery. Use synthetic fixtures throughout. Seek separate approval for prompt versions or stored-data conversions if needed. Preserve pending work and reconcile side effects on rollback.
