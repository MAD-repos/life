# One conversation, reliable follow-through [READY]

Created: 2026-12-15
Updated: 2026-12-15
Branch: t3/life-agent-harness-plan
Thread: 997af367-0b09-4340-affd-6058688c9f78
Worktree: t3-894e8a9c-7882db71afb90fc9
PRs: None
Work-Outcome: matter-conversation | improvement | product | Ask Life | Intent
Work-Outcome: measured-initiative | exploration | product | Matters | Autonomy

## Decision to make

Can one conversation answer as capably as an on-demand session with the Life connector, remember a commitment across restarts and leave the owner alone when nothing useful has changed?

**Scope today is the plan.** Keep requests-only and its original cutoff. No new audit run, live calls, data changes, rollout, scheduled work or change to Floorplan refresh. Each later stage below describes proposed work. The first decision is whether to approve the focused investigation and the question rule below.

## Milestones

- [x] Baseline · D01. Reconcile the evidence and prepare the plan.
- [ ] Intent · D02. Agree on what words authorize and reproduce the differences on one fictional Matter.
- [ ] Evidence · D03. Compare the actual sessions, reads, latency and usage. Decide what to remove.
- [ ] Conversation · D04. Deliver the smallest proven changes to routing, context and accounting.
- [ ] Initiative · D05. Prove fresh work, spending and interruption limits offline.
- [ ] Pilot · D06. With separate approval, run for seven days, stop and decide.

## D01 · What we already know

Use [Floorplan's questions](../scripts/gen/product-view/discovery) and the [worked example](2026-12-15-life-product-domains.md#worked-example-for-the-first-audit) at `0787c2b01`. The map covers 209 questions across 12 domains. The product code matches the inventory revision `8eb17af5f`. Links identify where to look. The 128 selected fixture checks give no assurance about live answer quality. Recheck only relevant changes since this baseline.

- The [three-state synthetic probe](2026-12-15-life-product-domains.md#one-question-three-outcomes) reproduced draft withdrawal before a model answered. With no worker, the prompt demanded a change. A real model's response remains unknown.
- Earlier service probes found quick warm answers, slow broad reads and a faster answer with a small current-state snapshot. Load, cache and history differed. Mac receipt to saved answer excludes phone transit and rendering. A large Matter exceeded the tool response limit. Resuming a session attributed earlier usage to a short reply.
- The [transfer](2026-12-14-matter-transfer.md) preserved reply routing. Some retained cards were absent from their Matter pages. Verify visibility and ownership separately.
- An isolated restart replay admitted old events and made multiple assignments due when the cutoff was removed. It did not run providers. Discovery can continue while unsolicited agent work stays paused. Keep private records and traces outside this repository.

## D02 · Decide what asking means

**Proposed rule.** The open screen identifies the subject. The owner's intent determines what may change. Keep one conversation. Let Life choose how to investigate within explicit permissions. Keep Matters for durable obligations and agents for work requiring continuity or isolation. Avoid a new classifier, coordinator or standing monitor.

Use the fictional repair offer of Thursday, expiring at noon. The owner needs to check availability. A Friday draft is unsent. Predict the visible reply and permitted changes before each test.

| Owner's words or action | Expected result | What must survive |
| --- | --- | --- |
| “What are we waiting for?” | Name the decision, who owes it, the deadline, last evidence and unsent draft. Flag stale or conflicting facts. | No change to work, cards, waits or authority. No worker start when current evidence suffices. |
| “Make this shorter.” | Revise only the identified draft. Clarify an ambiguous target. | Keep the original available until replacement succeeds. Protect unrelated cards. Never send. |
| “They offered Friday, actually.” | Record the correction in scope and show what changed. | Preserve source history and unrelated commitments. |
| “Remind me at eleven if I haven’t replied.” | Show one accepted commitment, its owner and time, or explain why acceptance failed. | Repeated requests with the same key create one wait. Recheck the condition when due. |
| “I’ll handle it.” Then hand back or stop. | Honor takeover even during work. Resume only the returned responsibility. | No stale prompt, draft action or late result overrides the owner. |
| Approve the displayed draft | Check current text, destination and authority at the existing send boundary. Show confirmed, failed or unknown delivery. | No approval by implication. Never replay uncertain delivery. |

Start with the status question without a worker, with a worker, then with a worker, draft and unrelated card. Use an explicit edit and a real assignment as controls. Compare ordinary Ask, Matter text, the same text with a file and an explicit card action. Check voice where confirmation changes authority. Include a retry and a worker already busy.

Trace [phone](../apps/ios/Kit/Sources/LifeThreadState/Thread/LifeThread.swift) → [connector](../apps/server/src/host/http/tools/agent-tools.ts) → [routing and worker questions](../apps/server/src/agent-service/main-session/main-session-handed-work.ts) → [prompt](../apps/server/src/agent-service/main-session/main-session-prompt.ts) → tool calls → stored result → visible answer. Extend [existing fixtures](../apps/server/src/agent-service/main-session/matter-conversation.test.ts) if implementing. Compare before and after for the Matter, assignment, worker inbox, pending cards, approvals, waits, visible reply and external effects. Use isolated data and simulated sends. An acknowledgement proves receipt only.

## D03 · Find the smallest useful change

Apply [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) to Life. For each restriction, name the failure it prevents, test one simpler alternative and keep the protection if results regress. Write a short maintainer guide in `docs/agent-harness.md` linked from `AGENTS.md` and `.claude/rules/agent-service.md` after agreement. Keep it independent of external configuration. Inspect what the model actually sees separately.

1. Compare the same approved model and effort in a direct session with Life MCP, the [main session](../prompts/main-session.v6.md) and a [worker](../apps/server/src/agent-service/assignments/agent-packet.ts). Record effective instructions, tools, history, current screen, compacted context, available evidence, permissions and missing capabilities. Match the task, data and authority. Keep the parity exercise diagnostic.
2. Reuse the existing Ask Life runner. With permission for provider tests, pair a simple answer, worker count, large Matter question and conditional request across fresh, warm and resumed sessions. Alternate order, record load and report each sample when sparse. Compare current reads with a short, timestamped state snapshot. Change the source between asks to catch stale answers.
3. Measure submit, Mac receipt, runtime ready, first useful words or concrete progress, complete answer and phone display separately. Count tool calls, repeated reads, data size, worker starts, retries, compaction and provider calls. Include timeouts. A generic acknowledgement does not meet the target.
4. Reconcile [provider usage](../apps/server/src/agent-service/runtimes/codex/codex-turn-watch.ts) against per-turn records, including resumed totals, helper usage, missing reports and interrupted turns. Separate cached input, uncached input and output. Keep capture and discovery charges, explicit work and unsolicited work distinct. Never equate a dollar estimate with subscription quota.

**Exit.** For each failure, record the evidence, one proposed removal or repair, its risk and the check that would disprove it. Use the existing tests and private records. No general audit framework. Decide whether to proceed before editing runtime behavior.

## D04 · Deliver in reversible steps

1. Protect the question rule first. Remove automatic rewrites based on draft presence and the unconditional demand to mutate. Prefer current evidence, then a narrow lookup, then the existing worker question when only the worker knows. Keep long work interruptible. Return its outcome in the conversation. Verify retained cards open on the right Matter and replies reach the original owner after reassignment. Resolve missing links through reads where sound. A stored migration needs separate approval.
2. Fix attribution before using consumption to govern starts. Reproduce first-turn, resume and repeated usage frames with known totals. Missing usage must stay visible as unknown.
3. Test preparing an existing session alongside foreground refresh without a model call. Bound [large reads](../apps/server/src/host/http/mcp-tool.ts) with a useful first result and a way to request supporting evidence. Include only relevant current state. Remove redundant mandatory reads only when freshness is proven.

Ship each justified change with its regression case and current repository checks. Preserve older phone clients. Ask before a prompt version bump. Verify the installed phone and Mac together before claiming app speed. Aim for useful words within three seconds on ordinary warm asks and meaningful progress within three seconds on longer work. Report cold starts separately. Reject a speedup that loses evidence, changes work silently or spends idle tokens. Revert the affected change on regression, preserving existing cards and waits.

## D05 · Prove initiative without waking the backlog

Keep Capture → Memorize → Act. Trace an incoming reply through filtering, observation, Matter identity and ownership, [eligibility](../apps/server/src/agent-service-reads/requested-work.ts), [selection](../apps/server/src/agent-service/wakes/wake-rule.ts), [claim](../apps/server/src/agent-service/wakes/wake-due.ts), actual provider call, result and interruption. Record why a stage stayed silent. Compare requests-only with a proposed fresh-work policy on a copy, with network and providers disabled.

- Preserve the [restart boundary](2026-12-14-requested-work.md). Use original evidence time. Delayed polling, old deadlines, inherited waits, runtime changes or reassignment alone cannot justify a new unsolicited start. Explicit requests and their scoped follow-ups retain their existing route.
- Start with a material new reply on an existing Matter. Compare a changed deadline, duplicate, unrelated message, merge, dismissal, snooze, owner reply elsewhere and an explicit hand-back. Test stale cursors, simultaneous triggers, restart and interruption between selection and claim. Recheck ownership, freshness, privacy and budget before acting. One trigger has at most one responsible worker.
- Require a separate reason to interrupt the owner, such as a time-sensitive decision. Suppress repeat notices. Respect [permissions and send protection](../SECURITY.md) throughout. No unsolicited fallbacks, provider changes, paid actions or new powers.
- Evaluate candidate limits of **three unsolicited starts per local day, one concurrent worker, 150,000 uncached input and 15,000 output tokens per day** against measured usage. These are proposals. Count retries, helpers and follow-on calls against the originating work. Explicit requests stay outside this allowance and retain existing controls.
- Test simultaneous claims, restart, day rollover, missing usage and an overlong turn. Reserve capacity before dispatch and reconcile actual use. If a provider cannot enforce a hard ceiling, disclose the possible overshoot and agree on a real bound before launch. Unknown or exhausted allowance blocks discretionary work. Keep discovery and requested work available.

**Exit.** Require zero historical starts, duplicate commitments, unauthorized effects and lost requested replies in the replay. Prove the stop control and recovery. Bring measured cost, remaining uncertainty and the smallest useful cohort to the owner.

## D06 · Decide whether initiative earns its cost

Only with explicit approval of triggers, runtime, enforceable limits, dates and stop control, run seven days on the selected cohort. Begin with new relevant replies. Leave broad automatic assignment and historical watches off. Record successes the owner can verify, missed opportunities from a sample of suppressed events, unnecessary investigations, interruptions, duplicate work and actual consumption per useful outcome. Compare with requests-only on equivalent cases. Keep uncertain results separate.

Stop immediately for unexpected authority, replay, lost work or unreliable spend control. Block new unsolicited starts, reconcile in-flight work and uncertain sends, preserve the original cutoff and confirm ordinary asks still work. At day seven return to requests-only. Recommend keeping, narrowing or dropping the pilot based on verified benefit and attention cost. Expansion needs a new decision.
