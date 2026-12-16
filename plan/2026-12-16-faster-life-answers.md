# Faster answers from Life’s main session [READY]

Created: 2026-12-16
Updated: 2026-12-16
Branch: t3/pendant-hey-life-notifications
Work-Outcome: faster-life-answers | performance | product

Revision 3 against b6af9bfa4. Research and planning only. Gemini requested changes to revision 1 (5c287f79). This revision addresses all five findings below. It has not had a second review. No implementation or rollout.

## Milestones

- [x] Research low-power wake detection with Gemini · [Voice research](../docs/voice/research/hey-life.md). Wake performance is outside the answer benchmark.
- [x] Trace discovery, memory reads and answer timing · Compare the private turn trace with the code paths below.
- [x] Write the shared Codex and Claude plan · Define decisions, experiments and exit criteria.
- [x] Review the plan with Gemini and reconcile findings · Record objections and remaining uncertainty.

## What should feel faster

Once an ask is registered, Life should reach the first useful, supported answer quickly. One conversation, the selected provider and the existing permissions for each input route. Keep the existing Codex and Claude warming work. No new assistant, intent classifier or fixed sequence of reads. Wake detection, push presentation and opening the right conversation are separate work. Saving words on the Mac does not prove a person saw them.

One warm Codex turn took about 35 seconds after registration. Preparation was under 0.1 s. The first useful reads started about 10 s into the turn after two discovery calls. Three reads overlapped for about 10 s in total. Filtering, one more targeted lookup and answering took about 15 s. Those intervals include model and transport time. Removing two calls will not necessarily save the entire first interval. This is a diagnostic sample, not a Claude baseline.

## Proposed experiments, in order

### 1. Measure the actual wait

**Define success first.** Start at registration. Track queue, preparation, prompt submission, discovery, first substantive call, first evidence, first useful clause, block validation, saving and phone display separately. For a tool-using answer, count the first supported clause after the final tool call that survives in the saved answer. Grade against fixture truth. Time `checkedBlockOf` and its conversation and reference reads in `main-session-lines.ts`. Never count receipts, progress or provisional words. Typed clients can receive text that a later step clears from the saved answer. Spoken intake discards updates, so use settlement for the spoken server result. Only a client observation proves display. Track speech end to registration separately.

**Join the right calls.** The current `timedAsk` log lacks a turn key and the authenticated `/reads` handler passes only reader identity downstream. Before comparing runs, carry an ephemeral trace ID from the claimed turn through runtime, reads, worker, block checks and settlement. Assign child IDs per call. Record only durations, counters and operation names alongside those IDs. Never use tracing for authorization or log credentials or content. Measure durations within each clock domain and count overlap once.

**Reproduce the slow conditions.** Run each read alone, then the batch through `agent-tool-server.ts` in an isolated agent-service process with synthetic data. Time authentication, per-request server construction, handler work, serialization and client arrival. Sample event-loop delay and background ticks. Distinguish worker startup, queue, execution, posting and receipt. Synchronous day or inbox work could delay an already finished search. The timestamps alone cannot establish that.

- **Day.** Profile `readDayParts`, repeated people lookups, stays, payments, summaries and index work. Include the whole-history Matter and observation projection, 60 days of chats for `repliesOwed` and nine days of review logs for `shownDays`. Separate cached file reads from recomputing projections.
- **Inbox.** Time naming, base and inbox projections, both payment provenance checks, enrichment and hashing before pagination. A small limit still pays for the full list. Measure process-local cache hits, invalidations and the five-second refresh while locked.
- **Search.** Use a disposable writable index. Unbounded `search` can start an immediate write transaction in `syncSearchedEpisodes` and wait up to two seconds for a writer. Compare bounded queries, lock waits and stale-index behavior. Exercise passage filtering with deletions and cuts, both sides of 30,000 vector candidates, repeated people reads, ranking, voice and embedding dependencies with controlled delays.

Run cold starts separately. For a warm process distinguish unchanged data, a representative input change before each trial, an active memory lock across refresh boundaries and concurrent reindexing. Verify actual hit and miss counts. Start small. Before claiming subsecond p95, require at least 100 local repetitions per reported condition for individual reads and the batch. Report contention separately. Keep every write in the fixture.

Optimize the largest measured delay first. Try reusing identical work within one authorized read, bounded queries or overlapping independent I/O. Preserve order, provenance, deletion, corrections, visibility, freshness, time zones, counts and versions. No speculative owner reads or shared answer cache.

### 2. Make common tools available immediately

**Use the managed runtimes.** The frozen `ask-in-copy.ts` runner is Claude-only and discards updates. A copy also skips owner-mode rotation. For wiring tests use the explicit owner-mode dependency seams of `codexAppRuntime` and `claudeSdkRuntime` with isolated homes, synthetic sessions, fake credentials, inert endpoints, blocked external effects and captured updates. Never point them at live data or override `isOwnLife` globally. Reuse `codex-tool-probe.ts` and both warm-ask suites. Simulated calls prove wiring only. Require an isolated inference pilot with the matching managed configuration before claiming savings.

Test first turn, warm turn two with a new grant, and resume. Measure tool listing, reconnection, deferral, discovery rounds, first successful call and prompt-cache use. Keep the existing servers and all permitted tools discoverable.

- **Codex.** Test whether the first `exec` can directly invoke a registered `tools.mcp__life_connector__…` method by signature before and after `config/mcpServer/reload`. If so, compare a compact signature index generated from authorized schemas against normal discovery.
- **Claude.** Observe actual visibility after `setMcpServers` clears and reattaches the servers. Test native eager loading only if supported by the installed version. A prompt hint cannot attach a tool. Keep the baseline if no safe mechanism helps.

Choose candidates from first-use frequency, discovery time and `connector-instructions.v4.md`. Include people, lists of Matters, specific Matters when a ref is known, day, inbox, search and fetch in the analysis. Measure action discovery separately with inert fixtures. Preserve turn grants, spending, send guard, spoken restrictions and idle revocation. Test cancellation, takeover, stale and late calls. Reject changes that shift the wait to preparation.

### 3. Reduce work without losing evidence

**Test the instructions separately.** `agent-packet.ts` inserts `answer-first.v2.md` into `main-session.v10.md`. It calls for multiple reads including search for short factual answers. Check whether this or the fresh-inbox wording adds unnecessary calls. Compare one conclusive current source with stale, conflicting and incomplete evidence. Let Life decide when to investigate further. Preserve fresh reads where needed. A prompt change requires owner approval and case evaluations. Its rules digest can force a fresh session, so measure that cost separately.

**Make omissions recoverable.** The observed `read_day` result reached the 30,000-character limit. The current text cut warns about length but can drop coverage, units, payments and actions. Test opt-in summary and section views on `read_day`, with a version-bound cursor for long sections. Put coverage, freshness, gaps, conflicts, counts and source refs first. Recheck permissions and deletions on expansion. Restart a changed page safely. Keep default responses intact for phone, connector, pi workers and replay. Verify that shorter results preserve which IDs count as shown in eligible review logs. Measure expansion calls and any extra model turns. Shorter output alone need not make a read faster.

## Decision criteria

1. **Establish the baseline.** On each provider measure a no-tool answer and a lookup with an immediate, equivalent stub result. The latter estimates the cost of two inferences with negligible data access. Then compare actual reads, changing one variable at a time before combining winners. Use identical fixtures, model and effort, counterbalanced order and independent conversations seeded with the same history per trial. Separate provider cache conditions using `tokensCached` and `tokensIn`. Report failures, sample sizes and token cost. Obtain approval before heavy model use.
2. **Check usefulness.** For simple warm lookups aim for five seconds median and ten seconds p95 from registration to supported text, reporting spoken settlement separately. These are hypotheses. Small pilots cannot establish tail performance. Try a changed itinerary, missing or contradictory sources, an unrelated question, follow-ups and uncommon tools across languages and access levels. Reject lost evidence, false certainty, repeated actions or regressions on simple questions beyond baseline variation.
3. **Grade commitments by effect.** For same-day reminders with or without a matching contact, require a successful `change_todo_item` result with a verified timed alarm or equivalent durable proof before claiming a reminder is set. A date alone or `forward_owner_ask_to_agent` returning `handed` does not prove that. Simulate restart and failed research. A missing fallback blocks that scenario. No live reminders, bookings or sends.

**Review outcome.** The five revisions separate runtime tests, reproduce cache and lock conditions, specify provider probes, clarify the answer and expansion contracts, and control comparisons. The next step if authorized is the isolated read benchmark. No performance gain has been demonstrated.
