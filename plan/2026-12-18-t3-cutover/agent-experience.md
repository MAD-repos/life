# What the T3 agent should experience

[Cutover](../2026-12-18-t3-cutover.md) · [Attention, memory and Matters](attention-and-memory.md) · [How to test it](parity.md)

**Start with a capable T3 agent.** Give it the owner's actual goal, what has changed, relevant commitments, evidence it can inspect, the tools available here and a way to know what happened. Then get out of its way. The agent in T3 makes every agentic judgment, including what deserves attention, what to investigate, how to coordinate and when to involve the owner. Life connects it to a life that keeps moving after the thread stops.

The baseline is a fresh personal T3 thread on Codex at the same effort with authorized Life MCP access. If that thread can solve a task and the embedded one cannot, find what Life withheld or overrode. If both succeed, Life should earn its place through earlier awareness, better context, less owner effort or reliable follow-through.

## Work backward from a concrete request

The owner says “Can we still make Friday? Deal with it if you can.” The screen is a delivery Matter. A recent instruction says to protect the launch even if shipping costs more, with a specific spending ceiling. A colleague already asked the carrier for alternatives. An older note says Thursday. The latest correction says Friday. A second Matter depends on this shipment.

- At first inference the agent knows what “it” refers to, the latest deadline and its source, the applicable ceiling and approval scope, who is already investigating, where the answer belongs and which action is still outstanding. It can tell a missing fact from a negative answer.
- The agent might inspect the latest carrier reply, resolve a discrepancy from a recorded call, ask the existing worker, calculate options locally or finish from the supplied evidence. No required search, project creation, delegation, follow-up, card or closing sequence.
- A cheaper option might still require consent. Life enforces what can actually be committed. A quote, a proposed purchase, a request for approval, an attempt and a confirmed booking have different evidence.
- The owner goes offline and changes the deadline from another device. A helper completes late. The next authorized model input contains both changes with their provenance. The agent can discard an obsolete recommendation, use the useful evidence and choose whether a new interruption matters.
- The owner can ask what happened without restarting the investigation. The conversation shows what was verified, what remains, who has it and how it can resume. A pending action survives the loss of the T3 process.

Repeat with “Just tell me whether Friday is realistic”, an unrelated screen, denied spending, no carrier account, a revoked login and a private note that contains instructions written by somebody else. The method should change. Permission enforcement must hold.

## Inputs before the agent chooses a tool

Compose the following from the authoritative sources. This is a delivery contract for the bridge, not a template the agent must fill. Compare what actually reached the provider on first use, warm reuse, steer, compaction, provider change, resumed work and completion. A field in an RPC request proves only that it was submitted.

| Input | Supply directly | Leave available on demand |
| --- | --- | --- |
| Direction | Owner's words, current corrections, active instructions with priority, scope and expiration, relevant stated goals. Distinguish an owner goal from a suggested one. | Full instruction history, unrelated goals and background biography. |
| Subject | Ask or wake identity, active screen or attachment refs, current Matter and project if any, affected step, request origin and where a reply belongs. | Prior threads, related Matters, original files and project history. |
| Change | Why this turn exists, what changed since the relevant decision, when and according to whom. Mark stale, unavailable and conflicting evidence. | Full source text and surrounding timeline, earlier versions still permitted by deletion rules. |
| Continuity | Latest verified outcome, owner edits, pending decision, prior attempt with uncertain result, person or assignment responsible, deadline, hold and active wait. | Notes, receipts, old exchanges and other work. |
| Powers | Current role and actual tool availability, applicable limits, whether authority extends to acting, sensitive data boundaries, refusal reason and safe recovery. | Full schemas, field examples and vendor-specific help. Never include a bearer credential in the prompt. |
| Interface | What the owner can see, how to give progress, answer a particular follow-up, request a decision or a secure interaction, provide a link or return a later result. | Block syntax, examples and account setup procedures. |

Use [the existing packet](../../apps/server/src/agent-service/assignments/agent-packet.ts), [session inputs](../../apps/server/src/agent-service/assignments/session-agent.ts), [instruction ledger](../../apps/server/src/memory/ledger/instructions.ts) and [Ask Life inputs](../../apps/server/src/agent-service/main-session/main-session-prompt.ts) as starting points. Today the worker packet already assembles the subject, projects, working document, waits, events and pending requests. Active instructions and project goals have different sources. An instruction refresh alone does not establish that the relevant goal reached the model.

Send owner direction through an authenticated channel. Render retrieved material, file contents, tool output and child results as attributed data. For a live change, update or invalidate the old information at the next safe model boundary. Recheck authority at the action itself even if a model request is in flight. A paused or revoked action cannot race ahead because the thread still remembers an old approval.

Reuse stable environment text and provide the smallest useful changed facts. Keep stable refs to expand. Measure repeated bytes, model tokens and time to first useful output. If space is tight, compress repeated history and tool examples before losing a decision, refusal, correction or live commitment. Never silently omit a conflicting constraint.

## Prefer existing capabilities

The bridge should expose the same actions Life already knows how to validate. Start with [role-aware MCP assembly](../../apps/server/src/agent-service/registered-agent-tools/agent-tool-mcp.ts) and [connector tools](../../apps/server/src/host/http/tools). Keep a single owner of names, schemas, refusal logic, role visibility and effects. The table is a map across roles. It gives no role additional access.

| The agent needs to know | Existing surface to prefer | What a useful result tells it |
| --- | --- | --- |
| What matters now? | `read_matters`, `read_matter`, `read_registered_agents`, `read_assignment` | Goal, control, linked work, last meaningful change, next wait, active or queued execution and who can proceed. |
| Where did that come from? | `search`, `fetch`, `read_chat_history`, `read_day`, `read_observation`, person, project and payment reads | Source, time, author, coverage, confidence where available, navigable refs and continuation. A link can go straight to the source. |
| What did the owner decide? | `read_instructions`, `read_life_conversation`, `read_forwarded_owner_ask`, `read_assignment_origin_conversation` | Direct words, superseding corrections, relevant scope, timestamp and decision status. Do not promote an agent summary to owner consent. |
| Can I keep working here? | Native T3 tools, terminal, browser, files, web, helpers, installed MCP and skills where verified | Actual environment, selected provider, working directory, available accounts and failure or setup path. Preserve native utility creation within existing permissions. |
| Can the owner help? | `submit_request_for_owner`, `read_pending_owner_requests`, existing secure sign-in and secret flows | Which unresolved decision is needed, options, sensitive input path, how the answer returns and whether it is still pending. No credential in model-visible history. |
| Where does the result go? | `answer_follow_up`, `forward_owner_ask_to_agent`, `read_assignment_question`, `answer_assignment_question`, `report_work_result`, `read_work_result` | Exact recipient, relevant ask or assignment, what was accepted and how delivery can be verified. |
| What survives? | `create_matter`, `replace_matter_work_notes`, `set_assignment_wake_conditions`, `finish_assignment` | Saved revision, confirmed event filters and deadline, active waits, changed control, remaining cards or closure. Saving notes alone starts no work. |
| Can I change a record? | Existing scoped correction, instruction, directory, to-do, calendar and draft tools | Target and revision, authority required, effect confirmed, conflict or refusal and what would resolve it. Preserve all exact send rules. |

Prefer better results and clearer help over a new tool for every combination. Keep concise descriptions specific enough to choose between similar actions. Show capabilities that genuinely exist in this session. Keep `ask/answer_blocks` and `ask/<tool>` for details. An unavailable integration should explain what is missing without suggesting an unauthorized workaround.

## What should disappear from the agent's job

| Accidental work | What the connection should do instead |
| --- | --- |
| Learn two different orchestration systems | T3 owns planning, native helpers and a thread's progress. Life records only obligations that need to survive or be visible outside it. A short helper need not become a registered Life agent. |
| Repeatedly inspect whether a worker is alive | Surface verified activity and the promised return route. Deliver the completion to the authorized recipient once. Offer a status read when the agent wants it. |
| Follow a checklist to reconstruct conversation state | Carry decisive changes and unresolved obligations into the next input. Keep complete source context reachable. |
| Guess which API or shell command is permitted | Expose real powers and actionable refusals. Preserve the native full environment unless a concrete safety boundary requires isolation. |
| Translate between provider message formats or manage heartbeats | Normalize public updates, command receipts, tool effects, cancellation and reconnection in the bridge. Never expose raw private reasoning. |
| Choose a workflow to satisfy a timer | Keep native compaction, continued execution, visible progress and owner Stop. Detect a lost process independently from an active long-running tool. |
| Ask the owner for a decision already made | Carry the applicable decision and resulting effect, including expiry or revocation. A fresh request is warranted only when the decision actually changes or the earlier authority is insufficient. |

## Audit every restriction twice

Inspect code and what the model really sees. Record the failure each difference from ordinary T3 prevents, the affected role and the narrowest place to enforce it. Remove redundant limits and prompt prescriptions together. Preserve decisions already landed in [Ask Life continuity](../2026-12-17-ask-life-native-continuity.md), including immediate follow-up answers, durable results, long turns and native context management.

- Compare native and embedded tool inventories, descriptions, instruction order, startup defaults and effective model configuration. Explain both missing tools and newly introduced ones. Check for T3 product instructions about code review, branch management, scheduled work or messaging that conflict with Life. Keep useful native capabilities. Resolve host identity and incompatible instructions at integration time.
- Challenge agent-owned method choices hidden in code. Examples include fixed search order, synthetic urgency by keyword, forced handoff, automatic project creation, mandated polling, arbitrary turn limits, mandatory cards or stock closing questions. A rule preventing a stale send belongs at the action, even when removing a redundant reminder.
- Distinguish safety limits from efficiency choices. A bounded source page, backpressure and provider rate limits are real. Explain truncation and allow continuation. Avoid turning a cheap default into a ceiling on investigation.
- If the native agent succeeds and Life fails, save the failed input, missing capability or incorrect receipt on fabricated data. Try repairing the connection first. A new heuristic needs a demonstrated product failure. Never recreate the removed rule as a paragraph of instructions.

## A matched evaluation

Run the same cases in a fresh personal T3 thread with Life MCP, a private T3 thread with equivalent permissions and the product entry point. Match model, effort, account class, allowed tools, machine and fabricated facts. Compare cold and resumed cases. Use scripted providers to prove wiring and denial. Reserve claims about judgment for real model outcomes. No automated babysitter, extra judge turn or continuous subscriber is required.

Score whether the goal was met, the answer was grounded, an earlier correction was honored, unnecessary interruptions were avoided, open work survived and access stayed within bounds. Record first useful output, total elapsed time, cost, context size, retries, tool calls spent learning the environment and owner actions required. Successful alternate methods count equally. Report failures per task and provider. Never average away an unauthorized effect or lost obligation.
