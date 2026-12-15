# Let Life pick up fresh work without replaying the backlog [DRAFTING]

Created: 2026-12-15
Updated: 2026-12-15
Branch: t3/life-agent-harness-plan
Thread: 997af367-0b09-4340-affd-6058688c9f78
Worktree: t3-894e8a9c-7882db71afb90fc9
PRs: None

**Planning only.** The proposed first release gives one isolated worker a new, evidenced reason to help. It can investigate, prepare a useful decision or quietly wait for a relevant event. No global restart, implementation, model trial, prompt change, migration or activation is approved by this draft. Keep the current requests-only boundary and its original timestamp intact. No change to capture, memory extraction, paused jobs or provider choice.

## Milestones

- [x] Assessment · Trace the current path and check operating state privately.
- [x] Scope · Select one useful end-to-end case and identify what to retire.
- [ ] Requested work · Prove the same session can reason freely, preserve a draft and resume from a short document after losing its history.
- [ ] Initiative · Admit new evidence through the existing dispatcher with bounded authority and consumption. Prove recovery offline.
- [ ] Pilot · Only after approval, verify installation and try a small amount of real proactive work.
- [ ] Expansion · Decide what to remove or widen from observed benefits and misses.

## First useful outcome

A contractor offers a replacement appointment and needs an answer by noon. Life notices a new, unanswered request, checks the relevant exchange, finds an earlier constraint and prepares one useful response. If the owner has already replied, it stays quiet. A question in the Matter gets a direct answer and leaves the draft alone. If the owner asks Life to wait for confirmation, a reply resumes that responsibility after a restart. A fresh agent can distinguish an offer, an unsent draft, an approved action and a confirmed booking.

This exercises [the repair flows](../scripts/gen/product-view/repair.json) with one real product goal. A worker starting, a receipt in the conversation or a new card alone does not establish success.

## Assessment at 418917da5

The installed service and settings were checked separately from the source. Live counts, personal content and identifiers stay outside the repository. A status read establishes neither dispatch eligibility nor real provider usage.

| Existing path | Decision |
| --- | --- |
| [Intake and candidate matching](../apps/server/src/memory/matters/matter-candidates.ts), [night review](../apps/server/src/host/night/matter-night.ts) and the [Matter writer](../apps/server/src/memory/matters/matter-writer.ts) | Reuse. Observe where new obligations are missed. Leave storage, history, indexing and discovery unchanged for this release. |
| [Agent service phases](../apps/server/src/agent-service/agent-service-cycle.ts), [arrival routing](../apps/server/src/agent-service/wakes/arrival-route.ts) and [requested work](../apps/server/src/agent-service-reads/requested-work.ts) | The current switch couples automatic allocation, intentions, import work, background compaction, cleanup, event filtering and session isolation. Clearing it changes all of them. Preserve its safety properties. |
| [Automatic selection](../apps/server/src/agent-service/wakes/assign-next-matters.ts) and [concurrency](../apps/server/src/agent-service/wakes/automatic-matter-assignment.ts) | Today's ranking can refill from existing eligible work. The limit of three assignments in initial work is neither a daily limit nor a limit on all subsequent turns. Opening an assignment alone cannot authorize its first turn under requests-only. |
| [Matter conversation](../apps/server/src/agent-service/main-session/main-session-handed-work.ts) and [main instructions](../apps/server/src/agent-service/main-session/main-session-prompt.ts) | Retire automatic redrafting based on worker or draft presence and the obligation to mutate a Matter. Preserve explicit edit and approval controls. |
| [Card selection](../apps/server/src/memory/owner-requests/owner-request-model.ts) and [packet records](../apps/server/src/agent-service/assignments/packet-records.ts) | The Matter view uses links while the worker also sees assignment-owned requests. Resolve valid ownership once across views. A dormant or ended record requires careful treatment. Never infer a live action from an old route. |
| [Fresh session](../apps/server/src/agent-service/assignments/agent-packet.ts), [resumption](../apps/server/src/agent-service/assignments/packet-records.ts) and [notes](../apps/server/src/agent-service/assignments/assignment-writes.ts) | The fresh and resumed paths already assemble different accounts. Reuse the existing assignment NOTES.md for the editable narrative. It is replaceable and assignment-scoped. It cannot by itself carry a Matter across reassignment. |
| [Wait conditions](../apps/server/src/agent-service/wakes/wake-rule.ts), [Matter watches](../apps/server/src/records/matter-event.ts) and [routing](../apps/server/src/agent-service/wakes/event-queue.ts) | Keep subscriptions. Explicit assignment waits currently require an expiry within seven days. A default wait lasts a day. Overlap can reach different agents. Prevent artificial clock renewals and duplicate decisions. |
| [Usage](../apps/server/src/agent-service/runtimes/codex/codex-turn-watch.ts), [runtime](../apps/server/src/agent-service/runtimes/codex/codex-app-runtime.ts) and [spending controls](../apps/server/src/agent-service/owner-requests/spending-stop.ts) | A missing prior cumulative total on resume can inflate the first delta. Existing spending gates serve a different purpose from a daily pilot limit. Owner-runtime access is broad. Prove the actual permissions and accounting before unattended use. |

## 1. Make one Matter work on request

Use the existing requests-only path to exercise the target experience first. Keep one logical owner per Matter by default. Use isolated, disposable sessions. Let Ask Life answer directly, search and investigate, or hand off work that must continue. Screen context identifies what the owner means. It grants no authority.

Give both entry paths one short Markdown account with editable prose and trusted facts from their existing sources. Show the owner's words, origin and scope, what changed, who owes what, any open decision, the true wait and source links. Keep raw history, large records, spending and other projects retrievable on demand. A short errand needs only a few lines. Preserve the reasons for consequential decisions. A correction updates the current account immediately. Stale notes cannot override a takeover or grant permission. Prove the account survives a worker change without copying unrelated context. Leave no silent truncation of outstanding obligations.

Replace the duplicate brief assembly for this path. Remove obligatory rereads, instructions to use unavailable identifiers, and compulsory forwarding. Keep references, legal tool boundaries, source attribution, approval, delivery and recovery. Let the model choose its investigation. No new classifier, specialist hierarchy, direct filesystem access or competing writable copy of the Matter log.

Use the same repair case with no worker, an active worker and an unsent draft. Check actual persisted state after a question, a revision, an owner takeover and a cancellation. Include an assignment-owned card without a display link. Verify that an old, merged or repointed assignment cannot leak a different subject's draft. Compare time to a useful answer, correctness, tool calls and context against the current path. Reuse existing evidence. A prompt change needs separate approval and representative measurement.

## 2. Admit one new cause for work while preserving the original cutoff

For a first pilot, accept only a genuinely new inbound request needing an answer, attached by discovery to one open Matter. Require a direct source reference, original source time after the pilot boundary and an unresolved decision. A new timestamp on an old observation, import, reranking or delivery mark is insufficient. Allow an existing Matter to qualify on new evidence. Exclude an ambiguous owner, unrelated queued items, an already handled request, pending equivalent action, existing active work, a hold, opt-out, dismissal or snooze. Reuse valid existing ownership. Never adopt old filters or stale instructions. Leave uncertain cases visible to normal memory processing.

- **One path.** Reuse existing intake, matching, assignment, claim and follow-up mechanisms. Carry the reason and source identity through selection, steering, retries and the final claim. Keep explicit requests separate. Do not retag initiative as an owner request. Avoid relying on a notice already being shown to the owner to authorize private reasoning.
- **One decision.** Coalesce related messages. Only one owner may present the same proposal, even if several Matters share the evidence. Recheck the latest owner reply, pending draft and permission immediately before presenting it. Preserve independent responsibilities in the same chat. Offer useful work, leave a scoped wait or stop quietly.
- **One real wait.** Support event-only subscriptions, a meaningful time fallback, or an explicitly requested time. A quiet worker spends no turns renewing its wait. Until event-only behavior is verified, omit unsolicited monitoring beyond the initial turn and preserve existing requested waits. Avoid automatic retries that start a second investigation. Preserve unanswered cards, follow-ups and restart cursors when disabling the pilot.
- **Authority.** Allow evidence retrieval, local scoped notes and one proposed decision through existing protected channels. No unilateral external action, coding, purchases, arbitrary shell access or permission expansion. Enforce the pilot's capabilities at dispatch and tool access. A prompt alone cannot restrict the current owner runtime. Always require the existing exact card and destination approval for a send. Unknown delivery stays unknown.
- **Cost.** Count real starts, retries, helpers and turns separately from candidates and assignments. Reserve capacity at claim and survive restarts. Reconcile resumed and cached totals. Missing usage is unknown and pauses further unsolicited starts. An in-flight call can exceed a threshold. Use enforced runtime bounds where available and disclose any overshoot. Keep the owner's direct requests available. Begin with one concurrent proactive turn and at most three proactive turn starts per local day, including follow-ups. These are proposals. Agree a token allowance from representative cases before activation. No automatic change to provider or effort.

Rehearse with synthetic inputs and, when authorized, an isolated snapshot with provider calls disabled. Replay startup, repeated polls, stale queues, late imports, a duplicate across channels, a burst, mixed old and new work, missing cursors, a lost session, a stop during dispatch, a provider block and a budget exhausted across restart. Require zero unsolicited starts from old evidence, one isolated claim for the qualifying burst and no lost explicit work. Then prove the intended model and visible result on representative isolated cases before any live pilot.

## 3. Try it, then delete or expand

After separate approval, verify the installed build and the unchanged original cutoff. Record a new pilot boundary. Confirm the first genuine opportunity through evidence, decision, claim, usage, owner-visible result and any follow-up. Verify that stopping initiative prevents new claims and steering without losing owner replies, waits or receipts. Stop on a stale wake, unauthorized act, model mismatch, duplicated decision, lost promise or unreliable accounting. Reconcile any in-flight action before retrying. Never replay skipped work merely because the pilot resumes.

For a week or enough genuine cases, inspect useful outcomes, missed opportunities sampled from skipped work, unnecessary interruptions, duplicate work, latency and actual consumption. Quiet days alone prove little. If discovery misses useful cases, address that specific bottleneck before broadening permissions. Expand to other fresh events only where the benefit warrants it.

Delete redundant prompt and context paths as their replacements prove equivalent. Retire the legacy backlog-based selector for the new mode once coverage is understood. Protect compatibility for existing users. Defer a canonical Markdown migration, rewriting capture or memory, agent-to-agent negotiation, daily reconciliation and general reflection. Revisit daily reconciliation only when unresolved overlap justifies its cost. Keep [the architecture](2026-12-15-disposable-agents.md), [Markdown alternative](2026-12-15-matters-as-markdown.md), [coordination decision](2026-12-15-matter-coordination.md) and [harness evidence](2026-12-15-agent-harness.md) as background.

**Next decision.** Whether to authorize the requested-work slice first. A working direct experience is independently useful even if unsolicited work stays off. No activation is implied.
