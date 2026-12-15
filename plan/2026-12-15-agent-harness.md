# What must survive when an agent session ends? [DRAFTING]

Created: 2026-12-15
Updated: 2026-12-15
Branch: t3/life-agent-harness-plan
Thread: 997af367-0b09-4340-affd-6058688c9f78
Worktree: t3-894e8a9c-7882db71afb90fc9
PRs: None
Work-Outcome: life-harness | exploration | product | Ask Life | Matters

## Technical recommendation

**Make a capable, replaceable session with Life access the starting point. Let Life remember the promises.** An agent should be able to disappear after a conversation. If the owner comes back a month later, another session should know which outcome was requested, what changed, what was promised and what it can still do.

The previous [December 15 plan](https://github.com/eric-edouard/life/blob/6622a5a54ac8fce70d85fd505803cefaf7e4b6f0/plan/2026-12-15-agent-harness.md) went from intent tests to fixes and a pilot too quickly. This amendment puts the architectural choice first. The earlier cases remain useful evidence and future checks. The [broader product design exercise](2026-12-15-personal-assistant-design.md) is parked separately.

**Planning only.** No implementation, prompt change, new experiment, migration, activation or schedule. Preserve requests-only, its original cutoff and both paused refresh jobs. Success means reliable help with little unnecessary effort or interruption. The number of active agents is a poor measure of that.

## Milestones

- [x] Evidence · Reconcile existing observations with the source and identify what they cannot establish.
- [x] Direction · Propose what the assistant decides, what Life remembers and what code enforces.
- [ ] Decision · Review this split against a direct question and a month-long responsibility.
- [ ] Comparison · Only if authorized, challenge the smallest design against the current system.
- [ ] Delivery · Decide separately which changes to implement and whether to trial initiative.

## Evidence and limits

Source baseline `649e78e0d`. Use the [product questions](../scripts/gen/product-view/discovery), [seven decisions](../scripts/gen/product-view/matter.json) and [previous investigation](2026-12-15-life-product-domains.md) to locate behavior. Distinguish the installed release, repository source, isolated simulations and the owner's experience. Keep private evidence outside the repo.

| Observation | What it establishes |
| --- | --- |
| The owner gets useful answers quickly in a fresh general session with Life MCP. A direct question already supplies a goal and a reason to spend effort. | A credible baseline for on-demand help. No matched series establishes that fresh sessions win overall or identifies the dominant cause of all failures. |
| [Matter text](../apps/ios/Kit/Sources/LifeThreadState/Thread/LifeThread.swift) can bypass conversation. The [router](../apps/server/src/agent-service/main-session/main-session-handed-work.ts) treats any words as a rewrite when a draft is pending. A file changes the route. With no worker the [prompt](../apps/server/src/agent-service/main-session/main-session-prompt.ts) requires a change. | A reproduced harness failure before the model reasons. A question, a reminder and a takeover can all withdraw a draft. A better model cannot recover the original choice at this point. |
| The [main brief](../prompts/main-session.v6.md) prescribes repeat reads and an assignment check. [Tool help](../apps/server/src/agent-service/registered-agent-tools/main-session-tools.ts) points to an assignment ID that [the agent view](../apps/server/src/host/agents/registered-agents.ts) removes. [Large reads](../apps/server/src/host/http/mcp-tool.ts) can return only a request to narrow a [single-ID lookup](../apps/server/src/host/http/tools/matter-tools.ts). | Life can direct a model down a path it cannot follow. Inspect the information available to the model before prescribing more steps. |
| In earlier probes a compact current snapshot avoided a lookup for a count. In a separate repair simulation the model still looked up the record. The direct simulation also misattributed an ambiguous statement. | Current state can help. Identify the speaker and source. No evidence supports bulk prompt loading, universal speedups or a blanket ban on rereading. The simulation used a limited synthetic read tool, not a full T3 comparison. |
| The [earlier replay](../docs/plans/2026-12-03-matters-rebuilt.md) found split outcomes and misread completion evidence. The [transfer](2026-12-14-matter-transfer.md) preserved reply routing but the [card view](../apps/server/src/memory/owner-requests/owner-request-model.ts) selects by different evidence. | Recognition and record consistency can fail independently of reasoning. A routed reply does not prove that the decision is visible or still relevant. |
| [Resumed usage](../apps/server/src/agent-service/runtimes/codex/codex-turn-watch.ts) can count prior turns when no previous total is available. [The runtime](../apps/server/src/agent-service/runtimes/codex/codex-app-runtime.ts) can receive that total on some resumes. | An inflated report is not proof of quota spent. Account for actual provider calls before selecting a budget. |

## Where the responsibilities belong

Apply [Lance Martin's harness guidance](https://claude.dev/blog/unhobbling-agent-harnesses/) by asking, for each constraint, what concrete failure would return if it disappeared. Keep Life independent of coding-agent configuration. The [main runtime](../apps/server/src/agent-service/runtimes/codex/codex-app-runtime.ts) excludes project instructions and skills. A future maintainer guide in `docs/agent-harness.md`, linked from the repository instructions and agent-service rules, would explain this division. Only the actual instructions, evidence, tools and permissions available during a turn govern the assistant.

### 1. Give the model room to solve the immediate problem

One conversation from any screen. Supply the owner's words, relevant preceding exchange, current subject and available fresh facts with sources. The screen is a reference. A pending draft is evidence. Neither grants permission to change anything.

Let the model decide whether to answer, retrieve evidence, investigate a contradiction, clarify or propose a commitment. Let it search across Matters when the connection is uncertain. Preserve access to originals and useful small reads. Check freshness at consequential decisions. Avoid mandatory research sequences, a separate intent classifier, compulsory delegation and indiscriminate context injection.

A short follow-up can reuse a warm session. Start fresh when history is stale or the subject changes enough to make reuse harmful. Keep an independent worker only for a concrete need such as a long operation that must continue while conversation stays responsive, different permissions or concurrent work. A named worker per topic is unnecessary by default.

### 2. Give a promise a life independent of the session

Keep capture, filtering, memory and discovery. High-volume arrivals update evidence. Discovery can identify a possible obligation without committing the owner to it. Let the model infer likely intent, distinguish uncertainty and find relevant standing instructions. Preserve the source and scope of those instructions. An inferred opportunity alone confers no authority.

In a direct session the owner already selected the subject and chose the moment. For initiative, those are the two missing inputs. Use the [existing arrival and review paths](../.claude/rules/agent-service.md) to group evidence by outcome and surface changes that could alter the next decision. A burst of ten messages about one appointment may amount to a single change of time. An unrelated new opportunity can wait for ordinary review. Do not run a general assistant over every arrival. Sample missed opportunities as well as accepted suggestions when judging this choice.

Use a Matter for a recognizable outcome that needs continuity. A quick answer needs no new Matter. Reuse an existing reminder or calendar entry when it already owns the obligation. Keep the difference between what someone said, what the owner asked Life to do, what Life accepted and what actually happened.

A replacement session must be able to recover the goal, latest instruction and source, who owes the next move, unresolved facts, promised check and condition, current proposal or approval, and evidence of completion or cancellation. These are questions the existing records must answer, not a proposal for a new schema.

**The critical dependency.** The [Matter record](../apps/server/src/records/matter-event.ts) already carries much of this. Its watch projects selected filters from an [assignment wait](../apps/server/src/agent-service/assignments/assignment-writes.ts). The wake time remains on the assignment. A Matter deadline and an agreed time to check are different. Preserve assignment-backed waits, card identities, receipts and subject history until every outstanding commitment can be reconstructed without a running worker. Never discard the only copy of a promise or maintain a second competing schedule.

### 3. Keep enforcement and timing in Life

The existing dispatcher owns time, matching, deduplication, retries and exclusive claims. A due check or meaningful new evidence can warrant reconsideration. Recheck scope, takeover, dismissal, snooze, newer evidence and available allowance before a provider call. Preserve [requested waits and restart isolation](../apps/server/src/agent-service-reads/requested-work.ts). Keep fresh requested work separate from unsolicited investigation. Repeated or historical events alone should do nothing.

The model decides what the evidence means and whether help is useful. Starting work, interrupting the owner and acting externally are three separate decisions. Code enforces privacy, revocation, actual spending limits and [approval of exact send content and destination](../SECURITY.md). An ambiguous send result stays unknown. A worker ending, an answered card or an accepted send cannot establish the real-world outcome.

## Two walkthroughs for the decision

**“What are we waiting for?”** A repair company offered Thursday if confirmed by noon. The owner needs to check availability. A Friday draft remains unsent. Answer who owes what, by when, with the evidence and uncertainty. Preserve the draft, responsibility and waits whether a worker exists or not. A subsequent “make it shorter” targets that draft only. Approval remains separate.

**“If they haven't replied in a month, remind me.”** Identify who, what counts as a reply and the intended time. Clarify only a consequential ambiguity. Acknowledge the promise only once it can survive losing the session. Let quiet days pass without reasoning turns for it. A reply in another channel can satisfy the condition. A saved draft cannot. If the reply is ambiguous, check what was actually promised before escalating. At the deadline, reconcile current evidence and ownership before interrupting. If the owner took over or cancelled, respect that newer direction. After a restart, the same commitment is still findable and cannot fire twice.

## What to remove first if the evidence holds

Start at the point where free text can withdraw a draft. Retire automatic redrafting from the conversation path and the requirement that every Matter utterance change state. Keep explicit controls for editing, approving and taking over. Then remove prescribed lookups one at a time where the needed evidence is already available. Check that a general session can reach the same source material as the owner can through Life MCP before blaming the prompt or the model. Leave stored assignments and their timers alone while evaluating these changes.

The strongest objection is that a long negotiation can depend on tacit context, such as why a seemingly good offer was rejected. Make the original exchange retrievable. If a fresh session still repeatedly misses that reason and a resumed one gets it right, keep continuity for that work. Do not make every question pay for it.

## How to challenge the recommendation later

1. **Start with subtraction.** Compare a fresh capable session using Life reads, current Life, and the same capable session with only the relevant commitment restored. Hold model, effort, facts, authority and task constant. Use the same ambiguous and explicit cases, including a plain question, correction, edit, delayed request and cancellation. Avoid inventing another active component to run this comparison.
2. **Find who actually needs history.** Remove conversation history between steps. Introduce a sender correction, a changed deadline, conflicting evidence, an earlier dismissal and an interrupted attempt. If the record suffices, retire the dependency on a resident worker. If critical judgment is lost, identify the missing fact or rationale before retaining a whole session.
3. **Judge outcomes first.** Compare correct attribution, missed obligations, unwarranted changes, duplicate actions and unnecessary interruptions. Then compare time to useful words, actual tool and provider calls, input, reuse and output. Separate discovery, requested work and unsolicited effort. A fast receipt is not an answer. A dormant assignment is not a model call.
4. **Only then choose the overhaul.** Prefer removing a forced path over adding an exception. Preserve old clients and pending work. Any future implementation needs separate approval here. Prompt versions and stored-data migrations have their own approval requirements. Do not enable broader initiative until accounting and stop behavior are trustworthy. Earlier caps and a seven-day pilot remain proposals, with requests-only as the fallback.

**Next design question.** If all worker conversations vanished tonight, what information would Life be unable to recover tomorrow, and which specific loss would justify keeping an agent alive? Resolve that before deciding whether assignments can become purely temporary.
