# Keep Ask Life working and keep the owner informed [PAUSED]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/ask-life-continuity-plan

Revised after the first independent review. Implementation awaits the owner's go-ahead. This continues the [native agent baseline](2026-12-17-native-agent-baseline.md) after #3435. Compare at the current effort and address conversation continuity before broader context work.

**Success means the owner can give Life a difficult task, leave, return, steer it and get a verified outcome without chasing an agent.** Use T3 with Codex as the reference for interactive work. Life adds reliable memory, durable follow-up and a phone experience that can survive a disconnected conversation.

Keep Life's own memory and separate working folders. Keep Astra at medium effort, existing approval and send checks, read-only turns, per-turn credentials and the current requests-only setting. Leave skill discovery and unrelated runtime changes aside. Measure cost and latency now. Defer cost optimization until continuity works.

## Milestones

- [x] Plan · Record the decisions, current failure modes and acceptance checks.
- [ ] P0 · Keep long work and conversation going together. Include recovery, handoff receipts and delivery before removing the cutoff.
- [ ] P1 · Extend coordination and queue visibility across concurrent Matters.
- [ ] P2 · Let the native runtime manage conversation length and compaction. Independent of P0 and P1.
- [ ] P3 · Supply the context that affects decisions and compare outcomes at equal effort.
- [ ] P4 · Extend the proven behavior to initiative across Matters.

## One case to prove first

Ask Life to compare two fictional supplier offers. One worker is busy. Another can investigate independently. One result needs an owner decision. Correct the deadline and ask “What time is my flight?” while the comparison is running. Close the phone and return after five minutes. Repeat with a helper restart. Also run the comparison directly with all the evidence available and no delegation.

The flight answer arrives while the comparison is still running. The owner can see what has started, what is waiting and why, change the request or stop it. The comparison reflects the corrected deadline and arrives once in the original conversation, even with the phone closed. A lost main turn has the explicit recovery outcome below. No repeated status checks, repeated actions or silent loss of work.

## P0. Keep the conversation usable throughout the work

The [five-minute limit](../apps/server/src/agent-service/main-session/main-turn-limit.ts) was meant to free the next ask. Deleting it alone can leave a refused steer waiting on `running.ended` indefinitely. Prove the following together before removing it. Let the agent choose direct work, native helpers, durable assignments or a combination. Never force delegation by duration, in code or in a prompt.

### Answer while working

Keep one main session, one dispatcher and [steering](2026-12-17-steered-replies.md) by default. An accepted correction reaches the active turn and any affected outstanding work. The agent judges meaning. Give it a way to publish a checked answer to a particular follow-up immediately, linked to that entry and available on replay. Preserve the shared turn's one final answer. The current [steer prompt](../prompts/main-session-steer.v1.md) already asks for an early answer. Verify what actually reaches the phone.

A refused steer must remain independently addressable. Offer **Ask separately** right away on a busy conversation, including before sending when a tool is blocking. For a definitively refused steer, offer it on the pending entry too. The owner's choice claims that entry once, removing it from retry behind the main turn. Use a separate read-only worker turn through the same dispatcher with the owner's question, current scope and priorities. Enforce a read-only ceiling at dispatch and on resume. [Owner-opened assignments](../apps/server/src/agent-service/assignments/assignment-power.ts) normally receive full power, so a separate lookup must use a fresh restricted session even for owner words. Return the checked reply to its own entry. No second main session, write authority, or automatic reclassification of a correction. Keep an unclaimed correction visible and deliver it on the next available steer or turn. Never redispatch a possibly accepted request. An accepted steer still belongs to the running turn.

**Prove it** with a controlled long investigation held open. Test an accepted correction, an accepted independent question, a refused steer and a blocking tool with Ask separately. Require the flight answer on the phone and after reconnect before releasing the investigation. A queued indicator fails. Test refusal racing acceptance, Stop, duplicate input, startup and a busy worker. Ensure capacity for the separate read even when the comparison's worker is occupied. Test an allowed lookup and denied write, handoff and send, including on recovery. No new access to personal tools or other Matters.

### Make a promise Life can keep

At [handoff](../apps/server/src/agent-service/main-session/main-session-handed-work.ts), return the work reference, actual state, known queue reason, next event or credible estimate, and where the outcome will arrive. Acceptance alone proves assignment. Make explicit what can proceed independently. Notify an active parent of results as evidence without polling. A native helper can return directly within its live turn.

If a promise must outlive main, record **one responsible assignment** with the original ask, outstanding dependencies and delivery destination before promising a return. For the comparison, one of the two authorized workers owns the comparison and receives the other's result through a durable wake. It checks both against the latest correction, requests any necessary owner decision, then delivers one verified comparison or explains the blocker. No permanent supervisor. No extra permission. If no eligible assignment accepts responsibility, expose that fact and keep the work with the active agent or report the gap.

Extend the [late reply](../apps/server/src/agent-service/main-session/main-questions.ts) path. Commit the checked follow-up to the original thread once, then notify where permitted. Include it on resumption. Give the active parent visibility without making it a second publisher. Worker results never become owner words or start an unsolicited main turn. Respect requests-only mode. Preserve the pending obligation until delivered, explicitly stopped or superseded.

**Prove it** with main already finished, results arriving in either order, a wait after the first worker turn, a failed handoff, a corrected deadline, an owner decision and a restart between receipt and delivery. Race duplicate delivery, cancellation, deletion and supersession. Check the original thread for one current comparison and no stale reply. A push alone proves nothing.

### Distinguish disconnect, interruption and Stop

- **Phone disconnect.** Work continues. Reattach by ask key. Reuse [public progress and replay](2026-12-16-ask-life-progress.md). Show the last confirmed activity and distinguish working, waiting, disconnected and interrupted. A heartbeat proves connectivity only. Test stream idle handling separately from a long healthy tool, silent provider failure and the question wait that becomes a late reply.
- **Helper restart.** Preserve durable assignments and their return path. For a lost main turn, settle the turn and entry together as interrupted. Show confirmed outcomes, unresolved effects and what is still running. Offer **Continue** in the original conversation. The tap is a fresh owner instruction. Resume the native session where safe, reconcile uncertain actions before retrying and reuse existing assignments. Never automatically replay a possibly dispatched ask. Test crashes before and after each effect and after a handoff, including a lost in-memory question waiter.
- **Stop.** Preserve cancel followed by forced runtime stop if cancellation hangs. Prevent late publication for stopped work. Distinguish stopping the main turn from cancelling an outstanding assignment and show what remains. Test Stop racing completion and a runtime ignoring cancellation.

Change [turn recovery](../apps/server/src/agent-service/agent-turns/recover-agent-turns.ts) for main asks only. Keep compaction's separate caller limit, bounded startup and lost-process detection. Check an unbegun turn, a dead process and productive work well past five minutes. Verify that a pending Mac swap waits for active work and proceeds on settlement. A release must never silently kill a healthy ask.

## P1. Coordinate across Matters

Extend P0's receipt to a shared view for the agent and phone. [Thread reads](../apps/server/src/agent-service-reads/thread-reads.ts) infer running from an absent end. [Timing estimates](../apps/server/src/agent-service-reads/agent-service-turn-reads.ts) can end at the first worker turn even if it only set a wait. Derive accepted, queued, running, waiting, completed, failed and cancelled from existing assignments, queue, turns, waits, requests and outcomes. Avoid a second stored status machine. Label what estimates predict and show unknowns honestly.

**Prove it** with multiple simultaneous Matters, a busy agent, independent work overtaking blocked work and dependent work arriving out of order. Show which work can continue, who owes the next result, what will wake them and which conversation receives it. Verify the same evidence reaches agent and owner without cross-Matter leakage or repeated reads.

## P2. Preserve the conversation

[Life's reset policy](../apps/server/src/agent-service/main-session/main-session-fresh.ts) aimed to avoid foreground compaction and paying to reread cold history. It replaces sessions above 150,000 tokens or above 75,000 after an idle hour, subject to compaction. A fresh start carries three exchanges and clips each answer to 600 characters. Idle compaction is already off in requests-only mode.

Prefer native resume and compaction. Remove size and idle resets, speculative idle compaction and artificial context overrides on the Ask Life path, starting with Codex. Check shared worker settings separately. Keep real provider limits. Releasing a warm process must preserve its conversation. Retain safe recovery for missing sessions, stale rules, deleted history and changed authority. Refresh credentials and standing instructions. Recover outstanding decisions, commitments and evidence from Life when a fresh session is unavoidable.

First check current Codex documentation and probe whether a resumed thread accepts a changed brief without retaining superseded instructions. If unsafe, rebuild from Life's current authorized context, including earlier decisions and corrections. Update the [session rules](../.claude/rules/agent-service.md) with the owner's 17 Dec decision in the same change.

**Prove it** across both old thresholds, idle time, native compaction, process restart, an updated brief and deleted content. An earlier correction outside the last three exchanges still governs the answer. Obsolete permissions and deleted material stay out.

## P3. Give judgment the right inputs

Before the first tool choice, supply active owner instructions with scope and expiry, the current goal, latest correction, relevant commitments, work already underway and what changed. Separate authority from evidence. Keep detailed references available on demand. Test a new ask, a resumed wake and a changed priority. Leave investigation, delegation and presentation to the agent.

Compare matched synthetic tasks in T3 and Life on the same Codex model at medium effort. Include a short lookup, a long investigation, a blocked decision and concurrent Matters. Vary wording and tool availability. Check actual outcomes, time to useful progress, missed or duplicate work, owner interventions, status reads and cost. Record which build ran. A prompt evaluation alone cannot establish parity.

## P4. Initiative

Once requested work passes, use existing Attention, Matter and wake mechanisms to assess which incoming changes merit investigation, further effort, silence or interruption. Test competing priorities and cases where nothing should happen. Leave live activation to a separate owner decision.

## Next action

Keep implementation paused pending owner approval after independent review. Once authorized, reproduce the baseline with synthetic fixtures and prove the busy conversation and result return paths before removing the cutoff. Update affected rules alongside behavior. Seek separate approval for prompt versions or stored-data conversions if needed. Preserve pending work and reconcile side effects on rollback.
