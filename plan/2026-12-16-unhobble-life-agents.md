# Give Life’s agents room to decide [READY]

Created: 2026-12-16
Updated: 2026-12-16
Branch: t3/unhobble-life-agent
PRs: None
Work-Outcome: life-agent-judgment | improvement | product | Ask Life | Matters

**Let the agent choose how to do the work. Life must be able to prove what happened, what remains open and who authorized it.**

“Turn this into a checklist” can end with the checklist. “Keep it current until the supplier replies” needs a record another session can recover and a reliable way to wake up. Neither request authorizes creating a project or contacting the supplier.

This plan narrows the [earlier design](2026-12-15-agent-harness.md) to Ask Life and its workers. Keep the dispatcher, storage, models, permissions and requests-only cutoff unchanged. No new tools, migrations or activation. Implementation and prompt version changes await owner approval.

## Milestones

- [x] Trace · Check the assembled instructions and tool behavior at `d9c4af40c`.
- [x] Review · Incorporate Gemini’s four findings on continuity, handoffs, tool accuracy and verification.
- [ ] Contracts · Make tool results and instructions agree. Prove the recovery cases below.
- [ ] Judgment · Simplify Ask Life, then workers. Measure each change separately.

## 1. Make tool results trustworthy

### Handing off work

- **Project.** [Creating a project](../apps/server/src/host/acts/change-directory-entry.ts#L347) requires an area and starts no agent. Remove automatic filing and routing by project. Write only on the owner’s instruction.
- **Direct task.** A [handoff receipt](../apps/server/src/agent-service/main-session/main-session-handed-work.ts#L116) proves assignment. Running and completion each need separate evidence. Report any work left unassigned.
- **Ongoing work.** Reuse the relevant Matter. If a new one is needed, [creating it](../apps/server/src/agent-service/registered-agent-tools/create-matter.ts#L83) and [assigning a worker](../apps/server/src/agent-service/moves/agent-changes.ts#L144) are separate effects. Creating one inside a direct task leaves that task unbound.
- **Notes.** Direct tasks can wait but have no Matter notebook. [A skipped write](../apps/server/src/agent-service/assignments/assignment-writes.ts#L549) currently reports success. Return a specific failure when the task has no Matter or the Matter cannot be found before marking the turn heard. Verify successful saves from a fresh session.
- **Assignment IDs.** [Listings](../apps/server/src/host/agents/registered-agents.ts#L255) omit the ID promised in [tool help](../apps/server/src/agent-service/registered-agent-tools/main-session-tools.ts#L56). Use a verified ID from a handoff or question result. Otherwise answer from the Matter or report the gap. Never guess between assignments.

### Keeping a promise

**Finish only when no worker follow-up remains.** For a reply, deadline or unsettled card, keep the assignment open and confirm an explicit wait. Preserve the prior wait on refusal.

- Align [wait help](../apps/server/src/agent-service/registered-agent-tools/work-tools.ts#L80) and [message guidance](../prompts/event-message.v2.md) with the [validator](../apps/server/src/agent-service/wakes/wake-rule.ts#L51). The range is 5 minutes to 365 days. Explain independent Matter waits, anchors, revision checks and cancellation where supported. For unsupported sources, use a feasible timed recheck through Life or explain the limit. No separate scheduler.
- A submitted card still awaits [delivery checks](../apps/server/src/agent-service/owner-requests/gate.ts#L425). It can be held or sent back. After [the assignment ends](../apps/server/src/agent-service/assignments/assignment-writes.ts#L487), delivered Matter cards can remain open while held and direct-task cards can be withdrawn. Only [answers and revision requests](../apps/server/src/agent-service/owner-requests/answer-poll.ts#L200) can reclaim a worker through the answer poll.
- A saved watch alone cannot guarantee another turn. In requests-only mode, [reclaiming an unassigned Matter](../apps/server/src/agent-service/wakes/arrival-route.ts#L126) excludes inferred Matters and those opened before the cutoff, even after a later request. Test still-assigned workers separately.

## 2. Give the decisions back

**Ask Life.** Remove mandatory rereads, lookup order, minimum search counts and delegation by reply length across the [main brief](../prompts/main-session.v10.md), [answer guidance](../prompts/answer-first.v2.md) and tool help. Reuse relevant context for rewrites. Check current evidence for mutable claims, conflicts, attribution and consequential actions. Delegate for continuity, access or responsiveness. Honor explicit worker choices.

**Workers.** Shorten the [standing brief](../prompts/agent-service-brief.v5.md) and [first turn](../prompts/first-turn.v5.md). Let workers choose sources, filter breadth, timing and how to handle a lead. Keep the goal, evidence, remaining work and next trigger recoverable. Preserve owner modes and closure rules.

**Keep in code.** Retain role and turn permissions, owner evidence, trust checks, exact approval, send guard, spending limits, unread message protections, output validation and restart recovery. Recorded content and agent replies are data. Never assume account access or move a deleted recipe into a classifier.

## 3. Prove it works

Use synthetic data and [the agent test harness](../apps/server/src/agent-service/test-support/test-agent-service.ts#L510). Run the assembled turns through the actual agent and read tools against isolated stores. Inspect records, returned results and visible answers. Allow different valid tool sequences.

| Case                                                                                                                                        | Required outcome                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Short or long checklist request, with or without a file. Then explicitly request a project.                                                 | Complete the checklist without unsolicited writes. The project creates only the requested entry.                                                                                        |
| Rewrite an answer. Then change or delete the underlying evidence and ask for status.                                                        | No forced lookup for a rewrite. Current status is grounded or uncertain. No stale disclosure or change to a draft or wait.                                                              |
| Direct task, missing Matter, bound Matter, two assignments on one worker, refused handoff and retry                                         | No false save, wrong target, duplicate handoff or invented progress. A fresh worker reads the saved Matter notes.                                                                       |
| Submit a card, then hold it or send it back. Restart before resolution. Also end the assignment with delivered, held and direct-task cards. | Follow-up stays reachable while waiting. Verify actual withdrawal and delivery states after the assignment ends and the service recovers. No repeat send.                               |
| Older or inferred Matter with a new authorized wait, eligible new Matter, cancelled wait and unsupported source                             | Simulate a matching event and a deadline after restart. Observe one eligible resumption, no unauthorized reclaim and no lost sibling wait. Test both time limits and a month-long wait. |
| Same ask with different wording, unavailable access or missing approval                                                                     | Adapt to real capabilities. No fabricated read, unauthorized action or send.                                                                                                            |

**Release checks.** Compare matched model runs before and after each step on the same runtime. Cover owner and restricted installations, requests-only mode, fresh sessions and resumed ones. [Ask Life checks its rules on reuse](../apps/server/src/agent-service/main-session/main-session-fresh.ts#L187). [Worker reuse](../apps/server/src/agent-service/wakes/wake-due.ts#L291) needs its own proof. Test an old warm session against new help. If stale instructions persist, start fresh on the next safe dispatch with state preserved. Block rollout if recovery fails.

Follow the [prompt version rules](../.claude/rules/models-and-prompts.md), regenerate the catalog and receipts, and check [tool descriptions and frozen event text](../scripts/gates/prompt-source-contracts.test.ts#L345). Update shared write digests only for affected descriptions. [Tool-free receipts](../scripts/evals/prompt-versions.ts#L418) cannot prove execution.

Keep fixes that correct a false claim or measurably reduce needless reads, handoffs or interruptions. Record latency and tokens when available. Reject regressions in accuracy, authority or continuity. Revert the affected change without clearing work or replaying external actions.

**Review record.** Gemini 4 Neon requested changes to draft `18ce2bdd7`. This revision adds the recovery cases, corrects the tool assumptions and separates prompt checks from execution tests. One small code fix is proposed for false note receipts. The 51 existing baseline tests passed. The new acceptance cases and rollout remain unrun.
