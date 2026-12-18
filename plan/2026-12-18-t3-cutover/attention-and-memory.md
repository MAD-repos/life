# How Life gives a T3 agent useful work and evidence

[Cutover](../2026-12-18-t3-cutover.md) · [Agent experience](agent-experience.md) · [Parity](parity.md)

A fresh T3 thread can already answer questions through Life MCP. The advantage of living inside Life should be that a changed fact reaches the right agent in time, that the agent can find the evidence behind it, and that a real obligation survives until something resolves it. This connection belongs in the **first usable integration**. A broader rollout of unsolicited initiative is a separate choice.

## Keep the boundary visible

Life processes a continuous stream. It collects, indexes, corrects and connects evidence. Its existing tool-free Attention observer can identify a possible change to a Matter. Treat that inference as evidence with provenance. The T3 agent owns the investigation, judgment, coordination and response. Life enforces what can run, what can change and what can reach the owner. Never introduce a second agent in Life to direct, grade or babysit the first.

Four questions need different answers. A single “important” score cannot answer all four.

| Question | Existing evidence and policy | What a T3 agent needs |
| --- | --- | --- |
| What changed? | Source refs, observed and effective times, revisions, corrections, authorship, reliability and Matter links. | A concise change, the reasons for the association, any uncertainty, original refs and an easy way to check competing interpretations. |
| Is work authorized? | Requested work window, intent and event time, assignment, explicit waits, owner control, trust, account, budget and actual permissions. | Whether the work is eligible, current power and limits. A stranger's request cannot authorize an action. |
| What is worth doing? | Active goals, current and adjacent Matters, outstanding commitments, deadline, prior attempts, unresolved decisions and changes since the last look. | Enough context to decide whether to investigate, quietly advance, delegate, ask, wait or finish. The agent can revise its interpretation as evidence improves. |
| Should the owner hear about it? | Owner instructions, exact alerts, holds, snooze, quiet or private delivery, impact settings, prior notification and meaningful changes. | What the owner already saw, what can be presented now, what would be interrupted and why the answer matters. The agent chooses within those constraints. |

Preserve the distinction between an explicit local alert, quiet background work and a human interruption. A worker can act on eligible new evidence without a phone alert. A quiet Matter is not necessarily done. A phone notification grants no work authority. A local alert that the owner explicitly configured can fire without a model.

## Follow one arrival through the current tree

Server paths below start at `apps/server/src/`. These are integration points to preserve or simplify. They are not a sequence of tools the model must call.

1. **Collect.** `host/watcher/watch.ts` and `host/night/nightly.ts` feed `memory/matters/matter-arrival.ts`. Keep capture independent of T3 availability. Quiet-window batching, stable refs, processed evidence and retry accounting protect throughput. An arrival is still available to memory when no agent can run.
2. **Associate.** `matter-candidates.ts`, `matter-observer.ts`, `matter-observer-readers.ts` and `matter-observer-actions.ts` locate possible subjects and propose supported Matter changes. This is the existing tool-free observer. Preserve its inability to launch a session, issue a tool call or authorize work. Expose ambiguous and competing links. Do not feed all raw arrivals to every provider.
3. **Project.** `matter-writer.ts`, `matter-events.ts`, `matter-index-reads.ts`, `matter-document.ts`, `matter-folds.ts` and `matter-list.ts` supply the current Matter, owner notes, status, goals and history. Resolve merged IDs. Apply deletion and corrections before projection. A source change can invalidate a previously sensible plan.
4. **Distinguish visibility from eligibility.** `matter-attention.ts` and `matter-delivery.ts` apply owner overrides, evidence, impact, changed versions, deferral and snooze. `host/matters/exact-alerts.ts` handles exact local alerts. Inspect effects at each consumer. Never reuse phone visibility as the universal work filter.
5. **Admit.** `host/matters/matter-waits.ts` and `matter-waits-replay.ts` supply matches and deadlines. `agent-service/wakes/arrival-route.ts` routes facts to an existing lease or eligible worker and retains unclaimed evidence. `agent-service-reads/requested-work.ts`, `matter-subject.ts` and `agent-service/assignments/assignment-power.ts` constrain actual admission. Revalidate on a changed subject. Reuse an existing assignment when it holds this work.
6. **Present.** `event-queue.ts`, `wake-due.ts`, `steer-running-turns.ts`, `session-agent.ts` and `agent-packet.ts` connect the eligible change to the authorized T3 context. Keep stable event IDs and references. Facts-only wakes must never turn recorded words into an instruction. Capture whether input actually reached an active turn. Leave undelivered changes available.
7. **Act and remember.** Existing Matter, assignment, request and result writers record changes the agent chooses to make. Keep owner edits distinct from replaceable work notes. A worker result is evidence. A card is a pending decision. A confirmed effect needs its own receipt. Keep outcome, remaining obligation and next wake independently readable.

The main agent and a proactive worker should see the same underlying facts when authorized. Their powers and destinations differ. A question from a Matter screen should not seize its lease, mutate the Matter or withdraw a pending draft.

## Challenge filters that make decisions invisible

In P1 instrument a fabricated stream at the existing boundaries. For each input retain a trace of whether it was seen, attached, eligible, queued, supplied, acknowledged and resolved. Store references and reasons in test evidence. Avoid a second production event log or personal text in analytics.

| Existing constraint | Keep or challenge | Distinguishing case |
| --- | --- | --- |
| Quiet windows, batch sizes and read budgets | Keep throughput protection. Check that limits paginate or defer instead of permanently losing valuable evidence. | Put the only deadline change after a full batch. Add newer noise and restart before the next batch. It must remain reachable. |
| Candidate selection and lexical overlap | Treat as retrieval aids. Permit other routes to the source and broader investigation. | A renamed project and a voice note refer to the same commitment without shared keywords. A similarly named unrelated Matter must remain distinct. |
| Impact, confidence and “private” | Preserve explicit owner settings. Show the difference between observed fact, inferred significance and delivery policy. | A low-impact message changes a high-impact dependency. Background investigation may be useful even when there is no phone alert. |
| Own-promise grace time and quiet periods | Respect deliberate owner preferences. Challenge defaults that obscure a new urgent change. | The owner has just promised to act. A conflicting cancellation follows. Distinguish it from a duplicate of the original promise. |
| Owner hold, snooze, Stop and requests-only mode | Enforce directly. Retain the reason and applicable scope. Never invent renewed authority from completion, startup or interest. | A reminder, card answer or helper result arrives after Stop. Check the original authorization and current scope before any continuation. |
| Exact event filters, explicit deadlines and missed wakes | Match durable events deterministically. Let the agent choose what to watch, how to investigate and whether to narrow a noisy wait. | An intervening reply arrives between reading and registering a wait. Replay from the right point. A duplicate replay must not repeat the effect. |
| A second model or prompt to judge an agent | Require a distinct, demonstrated need before adding one. Repair missing evidence, capabilities and feedback first. | Compare actual first inputs and available tools when personal T3 succeeds but Life misses the same opportunity. |

A non-negotiable boundary needs a refusal test. An efficiency choice needs measurements. A rule about meaning deserves a comparison with an agent given the facts and free to choose. Leave existing policy intact until a deliberate change passes its own review.

## Memory as working evidence

A useful memory interface lets an agent start with a precise link, a fuzzy question, a person, a date or an open obligation. None of these should require reconstructing an internal database schema.

| Starting point | Existing reads | Improvement to verify |
| --- | --- | --- |
| “What did we agree?” | `search`, `fetch`, `read_observation` and `read_chat_history` | The decision links to the original words, speaker, date, later corrections and surrounding context. Show competing sources and uncertainty instead of flattening them. |
| “What is this about?” | `read_matter`, `fetch` on a Matter or its `/thread`, `read_life_conversation` | Return a working summary, relevant decisions, live owner notes, outstanding steps, current control, changed facts and direct refs. Clearly separate conversation, evidence and work. |
| “Who is involved?” | `read_people_and_organizations`, `read_area_page_by_area_or_project`, `read_day` | Resolve identity across channels when supported. Keep ambiguous matches visible, and expand by scope or time without repeating an entire search. |
| “What happened after that?” | Source pages, dated changes, events, calls, payments, appointments, files and recording spans | Show coverage bounds, stable next page, relevant time zone, latest successful sync and whether a source is lagging, unavailable or outside access. |
| “What else depends on this?” | `read_matters`, project and person context, open steps, `read_registered_agents`, work receipts and waits | Surface related commitments with the basis of the connection and who already owns them. Preserve uncertainty. No automatic merging or new assignment merely because subjects overlap. |

Build from `host/http/tools/memory-read-tools.ts`, `matter-tools.ts` and `memory/reads/{open-by-id,matter-thread,changes,read-open-items,person-now,read-area-page,words}.ts`. Inspect the actual return shape before adding anything. Reuse navigable IDs and existing pagination. Add a field at the source when several tools need it. Keep detailed examples in help. No shadow index in T3 and no unconditional export of the owner's memory into a project folder.

### Missing and stale data

- Distinguish no matching evidence, incomplete source coverage, permission refusal, removed material, failed retrieval and truncation. Preserve the relevant cutoff or continuation where safe. Never reveal a deleted value in an error.
- A source ref, saved summary or cached tool result does not guarantee current truth. If changed evidence affects an action, reject an obsolete revision with the current permitted ref and explain the conflict. Let the agent choose how to resolve it.
- Treat a correction, delete, merge or ownership change as an invalidation at the bridge. Check cached context, prior T3 transcripts, search indexes, attachments and resumable provider sessions. Suppress stale reuse before a new model input. Keep any necessary tombstones in Life.
- Preserve direct reads for recent messages and raw evidence where permitted. A slow extraction, missed candidate or observer inference must not be the only way an agent can discover a fact.

## Many Matters, one person

Use the existing records as the source for one view shared by the phone and authorized agents. Derive status from assignments, leases, actual T3 activity, explicit waits, pending owner requests, results and delivery receipts. Include who owns the next step, why it is waiting, last confirmed progress, known next wake and the destination. If time to completion is unknown, say so. A missing end row cannot establish that a process is working.

T3 can run independent helpers concurrently and complete early or later. A Life assignment can still owe an answer long after a helper ends. Reuse `handed-work-reads.ts`, `handed-work-results.ts`, `thread-reads.ts` and `agent-service-turn-reads.ts`. A named recipient can explicitly wait for a result. An accepted child, a returned result, a composed comparison and an answer delivered to the owner are separate observations. Avoid a parallel state machine.

Consider three Matters with the same supplier. One is waiting on a quote, one is held by the owner, one can proceed without the supplier. A price change affects two. The agent should be able to spot the connection, reuse permitted evidence, leave the held work alone and continue independent work. Life enforces scope, prevents duplicate claims and leaves the remaining obligation visible. The agent decides if a combined update would help.

## First proof and later rollout

1. **During P0**, verify a fresh personal T3 thread can reach memory through the external connector with agent execution completely off. Use fabricated evidence. Confirm that storing and correcting evidence still work during downtime.
2. **During P1**, feed a captured synthetic change, a live instruction and a Matter to the private client. Inspect the first and resumed model inputs. Verify the same refs and role-specific tools as the existing authorized reader. Include missing sources and conflicting owner words.
3. **During P1**, prove the phone ask first. **During P2**, repeat the delivery example in [the agent experience](agent-experience.md) from an owner question and from an authorized wait, with requests-only on and off. Repeat with a correction, stale quote, unavailable worker, two overlapping Matters and no phone connected. Prove a useful action, deliberate silence, a justified owner request and a later result as separate outcomes.
4. **For wider initiative**, replay synthetic days with known opportunities, irrelevant arrivals, bursts, duplicate evidence, ambiguous links and adversarial content. Compare missed opportunities, unsupported interruptions, duplicated work, delay to useful action, unresolved obligations, owner effort and cost. Review misses against the source, filter, model input and available tools. Change the narrowest cause. No expansion of live initiative follows automatically from passing a replay.
