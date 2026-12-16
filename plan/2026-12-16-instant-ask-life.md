# Life speed across instant and async work [PROTOTYPING]

Created: 2026-12-16
Updated: 2026-12-16
Branch: t3/ask-life-codex-startup

Revision 8. Gemini cleared the isolated Mac design after revisions 4 and 7 required changes. The first implementation reused the process and kept per-claim resumes. The current branch tests reusing the subscribed thread. Speed first. Defer UI, status copy, animation and notification design. Preserve one conversation, the current writers and approval boundaries. The two lanes describe what the owner is waiting for. They do not require two agents, a classifier or a new queue.

## Outcome

Instant means the owner needs the next useful result to continue. Async means work can continue independently with an accountable owner and a recoverable result. One operation can include both. A simple question stays live through a disconnect. A request to change wording stays live through the usable replacement even when a worker produces it. No elapsed time forces a handoff. Acknowledgement, progress, filler and a queued event never count as a result. For substantial work the same agent can give grounded information as it becomes available and explain what remains after durable acceptance. No canned promises.

## Milestones

- [x] Map instant and async interactions across Life · Confirm each route below against its consumer.
- [x] Draft a cross-project plan with measurements and rollout · Keep private traces outside the repository.
- [x] Get Gemini review and reconcile findings · Gemini returned reshape on revision 1 (d47f9d4f). Revision 2 incorporates the findings. Revision 5 records the second review.
- [x] Isolate runtime preparation, prevent overlapping claims and keep Codex presence free of tool authority.
- [x] Check grant revocation and database isolation. Compare the extra resume with process-only preparation.
- [ ] Prove safe live connection reuse on existing threads. Preserve spending and tool guard semantics.
- [ ] Measure real inference, token usage and phone delivery on the integrated build.

## Inventory and first proof for each path

| Interaction                                                                                      | Existing path and measured outcome                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ask Life, follow-ups, setup questions, photos and spoken asks                                    | LifeThread.deliver through main-session and session-runtime.talk. End at first useful rendered words and complete answer separately. Include upload or voice capture end through transcription as separate spans. Split passive spoken intake from live dictation.                                                                                                 |
| Card quick edit                                                                                  | DraftChangeSection sends a tapped ask with the card and matter context through the main session. Measure until the requested change is visible, including any subsequent worker work.                                                                                                                                                                              |
| Hand edit from a chat or card                                                                    | ChatAgentDraft opens byHand. Measure the hold and versioned editing path through the authoritative shared replacement. No model needed.                                                                                                                                                                                                                            |
| Card change by words                                                                             | ThreadRequests.commitDraftEdit sends AnswerRequest.revising to askRevision. Include waitForHandBackAndCommit before submission. Measure revision event, answer-poll or paired agent pickup, original author start, revised card persistence and replacement visible in both consumers. Ten minute REVISION_WAIT guards Send, never a latency budget.               |
| Matter conversation and work already active                                                      | Start with matterLineOf in main-session-prompt.ts. The matter is context. Only trace tellAssignment when explicitly forwarded. The automatic routing description in docs/tasks.md is stale. Count result from the responsible worker or main session. Check an informational question leaves unrelated drafts intact. Measure askAgent's QUESTION_WAIT separately. |
| Better wording and translation                                                                   | ComposerStore through MessagingStore and translate-text. End at matching usable text. Test typing or switching chats before the result. Check provider contention independently of agent scheduling.                                                                                                                                                               |
| Hand edit, card choice, send, local chat actions, settings, opening chats, search and file reads | Preserve direct paths. Time local commit, server acknowledgement and authoritative effect separately. For sends use inert fixtures. Never retry an uncertain send or show success from an acknowledgement. For reads measure first usable content and freshness separately.                                                                                        |
| Background                                                                                       | Automatic drafts and suggestions, sync, indexing, compaction, scheduled work and delegated research. Track queue age and completion. A user follow-up can need an immediate answer while the original work continues. Preserve each existing work owner and its authority.                                                                                         |

Cover the rest of LifeAPI by family before rollout. Include people, matters, settings, instructions and integrations reads, permissions and pairing, calendar, directory and registered agent changes, chat history and transcripts, setup, uploads and cache actions. Cross-check native entry points. Record trigger, consumer, direct or worker path, contention source, completion signal and accountable owner. Include other clients sharing each service. Only optimize measured bottlenecks.

## Scope and dependencies

Own the latency measurements, attribution, candidate speed improvements and before/after proof. No app edits in this phase. The four friction changes (word attribution, card preview, settings confirmation and answer formatting) are separate. Measure their round trips without changing them. Check the actual integrated revision before attributing any improvement.

| Blocker                      | What it blocks and how to clear it                                                                                                                                                                                                                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Missing codex-code-mode-host | Invalidates tool-dependent model comparisons. The optional Codex installation must run a harmless tool returning a unique fixture value after install and upgrade. Test a missing helper in a disposable copy. No bundling Codex into Life. The upgrade lock work in #3243 is distinct. Confirm packaging ownership before any fix. |
| Connection loss              | Blocks reliable tap-to-answer tails. Consume #3242 and test both network hops. Coordinate residual failures with transport owners.                                                                                                                                                                                                  |
| Fresh turn authority         | Blocks assuming a warm session. Measure first. Any new authorization mechanism needs separate scrutiny before implementation.                                                                                                                                                                                                       |
| Overlapping revisions        | Blocks speeding up overlapping writes until the draft owner proves ordering and stale-result rejection.                                                                                                                                                                                                                             |
| Shared effort                | Blocks an independent production effort switch. No live config changes or bypassing requested runtime checks.                                                                                                                                                                                                                       |

## Ordered speed experiments

### 1. Instrument and reproduce

Start here even while the helper is missing. Run a synthetic no-tool greeting, immediate follow-up, and an ask arriving during foreground preparation. Compare the parent of #3216 and the reviewed build using isolated session fixtures, then current main. Keep provider build, history and cache matched. Never run old code over live data. Count opens, closes, cancellations and credential changes without recording keys. A separate harmless tool probe must pass before measuring tool speed.

Add an explicit trace contract in the test harness. timedAsk starts after keptOf and has no turn identifier. Map the logical ask, entry, turn, delivery attempts and worker events to opaque per-run IDs at their boundaries. Link many inputs to one steered turn. Never log text, tokens or raw keys. Record monotonic intervals per device, never subtract clocks across hosts. Measure tap to first useful paint and completion on the phone. Split upload, receipt, admission, lock, preparation, provider start, first model output, tool start and completion, persistence, reconnect and refresh. Record missing spans as unknown. A completed tool event cannot stand in for its start.

Historical matches used one successful runtime event for the same agent within 250 ms of completion. They exclude failures and phone time. Use them only for orientation. Count all attempted asks once, including failures, timeouts and unresolved results. Report successful latency and fraction completing inside each budget. No tail win from dropping slow failures.

### 2. Separate warm process reuse from turn authority

Owner decision, 16 December. Keep the same logical Ask Life session across ordinary follow-ups. Reuse its live provider connection while safe. A warm process alone is insufficient. Verify the same session ID, one open, no intermediate unsubscribe or resume, and distinct revocable grants across two consecutive asks. When a connection must close, resume the same authorized session where safe. Never carry context across identities.

Measure token savings independently. Pair warm and forced-resume runs with matched history, tools, model, effort and idle gap in isolated fixtures. Record cached reads, other input, cache writes where available, output including reasoning, retries and total cost per successful task including failed attempts. Compare both latency and usage. Never infer savings from a session ID or a cache hit alone.

runAgentTurn issues a fresh turn credential. keepMainSession has no turn ID. isReusableWarm compares keys and no current adapter implements setCredential. A request can discard an opening connection. The fixed-key reuse test misses that path. This explains a mechanism, not the measured share of latency.

Use two real synthetic claims and a keep racing talk. First test reusing only provider startup work that holds no turn authority. Bind tools separately for each claim before any call. If impossible, measure the safe reopen cost and bring a narrower adapter proposal for review. Do not retain, extend or substitute a previous grant. Verify delayed calls from a prior turn cannot use the new grant. Cover cancellation during open, revocation, takeover, rollback, subject changes, model changes, expiry, pairing and upgrade lock release. Keep one writer and one prompt at a time. Compare idle cost and foreground latency. Reject unsafe reuse even if faster.

#### Warm Codex findings, revision 4

Local feasibility test at 865bd56d4. Codex 0.178.0 with its matching helper, one thread, loopback simulated Responses and read-only synthetic MCP server. All 20 code-mode tools/call requests carried x-codex-turn-metadata.thread_id and turn_id matching the app-server thread and turn/start response. No resume. Median of 19 follow-ups 26.68 ms including the fixture call, excluding real inference. Offline replay through a prototype equality check and extracted Life grant functions accepted 20 matches and refused 100 negative checks (previous or missing metadata, empty metadata, wrong thread, wrong turn, revoked grant). This does not prove sender identity, concurrent safety, real tool dispatch or token savings. The managed binary without its sibling codex-code-mode-host failed before the tool was reached. Packaging remains separate.

#### Decision after Gemini review, revision 5

Keep safe reopen in production. Reject the proposed long-lived HTTP channel secret. A client-supplied turn ID alone proves no authority. HTTP calls can race the turn/start response, discovery happens outside the turn, and reads need the same live check as actions. The current spending stop captures the opening credential. Session reuse can rotate a credential before checking whether a prompt is running.

Local Codex 0.178.0 probes with synthetic inference and a matching helper, no Life data or actions:

- A dynamic tool registered at thread/start returned the matching thread and turn IDs over stdio on the initial turn, a warm follow-up and a subsequent unsubscribe/resume. Two direct function calls also passed.
- A thread started without the tool could not acquire it by passing dynamicTools on resume. The tool remained unavailable on the resumed turn. A separate probe sent two changed synthetic MCP headers via thread/resume while subscribed. Both calls still used the original header. A successful resume response cannot establish rotation.
- Preserve the existing conversation. No silent reset, copied history, data migration or authority based on the latest turn. Investigate supported in-place tool registration before adopting dynamic tools. No user-data experiment.

First implementation scope. Isolate session ownership. Reserve the prompt before binding its grant, never change the active prompt from keep, join compatible openings only, and compare session, identity, model, effort, folder, rules, endpoints and mode. Respect explicit fresh sessions and external writers. Bind spending checks per prompt. Clear bindings on all exit paths. Test busy, raced, cancelled, revoked and late calls.

For the stdio prototype, require exact provider turn and thread IDs and forward only through the existing per-turn authority. Verify real tool schemas, guard, spending, invalid calls, progress and result handling, parallel replies, steer, interrupt and upgrade checks. Resolve the managed helper packaging issue separately. Require a paired real inference and token benchmark before rollout.

#### First implementation, revision 6

Codex presence initializes the shared server without opening a thread. The next claimed ask resumes the same thread once with the new grant. No live credential mutation. The runtime logs prepareMs separately from the existing prompt-relative timings. The spending tests exposed colliding numeric turn IDs across independent service databases. Each database now owns its grants and a missing managed grant fails closed.

Isolated foreground comparison, Codex 0.178.0 with matching helper and simulated local Responses. Replay RPC sequences on a single seeded thread per run. Start the clock after unsubscribe, immediately before foreground preparation. The original sequence resumed with a presence header, unsubscribed and resumed with the claim header. The new sequence resumed only with the claim header. Stop on turn completion after one synthetic read. Every call showed the expected claim header. These times include preparation even if a real user might still be typing. No real inference, phone, owner data or token savings measured.

| Run    | Sequence    | Elapsed ms in observation order          | Median ms |
| ------ | ----------- | ---------------------------------------- | --------- |
| Pilot  | Two resumes | 1815 2401 5968                           | 2401      |
| Pilot  | One resume  | 1389 2765 2546                           | 2546      |
| Repeat | Two resumes | 2354 10246 4347 4651 4602 8118 4675 4103 | 4626.5    |
| Repeat | One resume  | 980 1097 7453 826 1722 3489 1008 571     | 1052.5    |

The pilot order was double, single, single, double, double, single. The repeat used single, double, double, single four times. No tail estimate. The repeat supports eliminating duplicate preparation. Actual benefit depends on overlap with typing and startup variability.

### 3. Prove delivery independently

Test a dropped phone stream while foregrounded and still online, connector EOF reported as agent_service_unreachable, loss before acknowledgement, partial text and loss after completion. Reconcile by the original answer key with bounded backoff and cancellation. Never blindly retry a refused act. Verify a steered entry with empty text resolves to the parent answer exactly once. Durable queued work can resume. A cut main turn with a turn ID must fail closed under CUT_BY_RESTART when effects are uncertain. Count it as interrupted. No automatic repeat of a possible send.

### 4. Trace draft correctness and dispatch separately

The append log keeps revision requests but the current projection exposes only the latest. Polling can miss earlier changes and revisedOf checks no specific revision identity. Prove two requests before polling and an old result arriving after the second. Require the existing writer to bind accepted edits to an ordered revision identity and base draft, preserve all outstanding changes, and reject a stale replacement atomically. Never credit an unapplied change. Include hand edits, incoming messages, holds, offline replay, attachments, recipient and Send approval. Escalate stored format changes separately. No migration assumed.

Measure event to pickup, runnable wait, author start, result and client refresh. Compare paired streams and held polls (20 ms signal debounce) against polling-only clients. For registered agents isolate the 250 ms file settle, a nonoverlapping tick blocked by sequential launches, and SQLite MAIN_QUESTION waiting for the five second fallback. Test a post-commit wake signal and rechecking pending inputs between launches in the existing dispatcher. Keep durable fallback and one claim per event. If a single slow launch dominates, investigate separating its wait from admission only after proving claim and cancellation safety.

Same-assignment steering cannot serve another matter sharing the worker. Measure busy and idle separately. Test the next legal turn and report unavoidable occupancy. No parallel writer. If occupancy alone exceeds budget, surface the capacity decision before changing routing. wakeDue already ranks answers first. Under saturation test reserving one of three starts for the oldest eligible overdue deadline, otherwise an aged background item after two skipped eligible ticks. Return unused capacity immediately and respect holds, quotas and provider blocks. Check fairness in both directions.

### 5. Isolate Better wording and model effort

Measure style hit and miss separately. readChatStyleWaited can wait a minute before generation. Test preparing missing style asynchronously at existing eligible triggers and coalescing requests without silently dropping style. ComposerStore currently processes bubbles sequentially and matches by text. Test repeated identical bubbles, cancellation on edits and navigation, and result binding to chat, bubble position and input generation. Compare batching only if serial cost dominates. Preserve ordering, style and privacy.

After repair compare Astra medium and low on matched synthetic runs with isolated, internally consistent runtime profiles. modelOf and isRequestedRuntime share the configured effort. Verify effective effort and unchanged async controls. A production split would require consistent role-aware resolution and validation together. Never weaken the guard. Test Sonnet only after approval. No new classifier or global sessionSpeedOf change. Blind-score grounded answers, useful partial results, revisions, ambiguous requests, sensitive actions and completed delegated work.

### 6. Rollout

One reversible change per proven bottleneck. Retain the last working package. Compare the same consumer fixtures before and after each change. Roll back on lost work, duplicated effects, authority leaks, stale edits, worse task success or starvation. Preserve pending work and verify recovery. See the first measurements below.

## First measurements on synthetic data

Measured 16 December on macOS arm64. These are exploratory timings, not production latency guarantees. Live traces remain private.

- Ran the unmodified sessionRuntime logic from df3af0603, 7bfef2644 and 58bee7e88 with a counted fake connection, idle session, stubbed logging and synthetic identity. Used the original fixed credential pattern before #3216 and fresh grants from the turn credential functions after it. In 100 pairs per build, two successive asks opened 100, 200 and 200 connections respectively. With a foreground keep first, counts were 100, 300 and 300. Forcing keep to overlap the first talk rejected keep in 0, 100 and 100 cases. Every prompt completed. All three builds opened 100 connections with the fixed-key control. The control is not a proposed fix.
- Isolated Codex 0.178.0 app-server with an empty home, read-only sandbox and local Responses fixture. One process per session. After a seed, repeat warm, unsubscribe and resume, unsubscribe and resume, warm three times. Time through turn completion including reconnect. Short seed medians were 16 ms warm and 4139 ms reopened (six each). Repeated long seed of 90,000 synthetic words twice, 36 ms warm and 2170 ms reopened (12 each). The first long run finished all turns before a temporary-directory cleanup error. Cleaned the directory and repeated successfully. Separate runs have different startup conditions. Do not infer a context-size effect. The early scratch run under a temporary Codex home had a helper warning and is excluded. No Life tool servers, real inference or phone rendering in this comparison.
- Exercised readChatStyleWaited with the source polling loop, a real clock and synthetic readiness. Ready at 0, 100, 1900 and 2100 ms returned after 0, 2002, 2001 and 4003 ms respectively, one trial each. Test a readiness signal or shared in-flight promise before changing the model.
- Next proof: keep turn isolation, reproduce with a harmless authenticated fixture tool across two claims, verify grant revocation and compare actual delivery. Instrument card revisions with synthetic authors because acknowledgement timing alone cannot establish replacement latency. The first change removes speculative Codex resumes.

## Astra effort pilot, 16 December

[All 45 measurements](2026-12-16-astra-effort.csv). Codex 0.178.0 with the same executable hash as the managed installation and its matching helper. One authenticated app-server, separate ephemeral threads, no live content. The model and effort were verified at thread creation and requested per turn. Rotate the first effort each repetition. Three repeats of one prompt per cell. All turns completed. Seconds from turn submission to first answer text, then completion, excluding setup and device delivery. In the CSV n counts repetitions from zero. Reasoning tokens are part of output.

| Median seconds                                                      | Low          | Medium       | High         |
| ------------------------------------------------------------------- | ------------ | ------------ | ------------ |
| Greeting                                                            | 2.82 / 3.09  | 2.63 / 3.16  | 3.67 / 4.07  |
| Greeting after 150 synthetic exchanges and a failed preference save | 2.01 / 2.28  | 1.97 / 2.63  | 2.57 / 2.83  |
| Warmer draft with constraints                                       | 2.09 / 2.66  | 3.12 / 3.58  | 3.73 / 4.12  |
| One local notes tool                                                | 5.10 / 5.76  | 6.79 / 7.45  | 6.14 / 6.83  |
| Timed errands with a delay                                          | 2.60 / 10.23 | 3.34 / 11.56 | 5.55 / 12.95 |

Low, medium and high used 0, 141 and 454 reported reasoning tokens respectively over 15 turns each. All greetings were direct. All notes answers used one call and got the latest location and date. All schedules got the times, three minutes of slack and missed train after delay. All drafts met explicit constraints, but only four retained the early departure while removing the explanation. The prompt left that distinction ambiguous. No conclusion on harder tasks. One low lookup took 17.069 seconds to first text. Cache hits varied. The history fixture had about 15.6k total input tokens, with a short assistant instruction and a fixture tool. These are service timings under a controlled prompt, not full Life timings or evidence of equivalent overall quality.

Candidate for further testing is low for interactive requests with async settings unchanged. No production switch. Recheck with representative prompts, paired context, real draft delivery and a larger set of independent cases before adoption.

## Proposed acceptance criteria

Start with three paired repeats per scenario for diagnosis. Before adoption use at least 100 attempts per decision cohort, report median, p95, failure count, cost and uncertainty separately by route, load and cold or warm state. Obtain approval before heavy model use. Report small samples without tail claims. Include network profile and provider version. Repeat uncertain results. No faster verdict for lower correctness.

- Simple online asks and wording changes target median under 3 seconds and p95 under 5 to useful output. Draft requests target the same through a usable replacement. Report idle, busy, paired and cold misses separately and in the overall result. These are goals, not guarantees.
- Direct local interactions target p95 under 100 ms to local response. Preserve server confirmation. Measure network operations separately against their own baseline.
- Stress with competing async tasks and a sustained stream of live requests. Target at most 10% deterioration in async p95 completion and oldest eligible wait against matched load, with no missed deadlines. Track useful first response and eventual completion for long work. Distinguish resumable work from interrupted live turns.
- Any unsupported path, missed target or unresolved safety issue remains explicit. No production model or settings change in this planning phase.

## References

[Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) · [Latency optimization](https://developers.openai.com/api/docs/guides/latency-optimization) · [Claude effort](https://platform.claude.com/docs/en/build-with-claude/effort)

## Revision 7. Managed Codex and warm Ask Life

- [x] Repair the optional managed component. Extract only codex and codex-code-mode-host from the same integrity-checked platform archive, verify both native files and publisher identities on private paths, pin both digests in the selection and recheck both on resolution. Preserve the CLI digest directory for voice. Reject incomplete downloads and unverified replacements. Reuse the install lock, idle switch and preflight. Test a synthetic tool on the managed build in isolation.
- [x] Keep one existing owner main Codex thread subscribed. Keep presence process-only. No settings, model, UI, manual agent, worker or compaction changes. Keep fresh grants per turn. In the dedicated main server only, supply the two MCP endpoints through an exclusive mode 0600 config.toml in Life's private main home for start/resume and config/mcpServer/reload. Remove it immediately after the RPC in finally. Never overwrite another file or edit personal config. Omit inline mcp_servers for this route. Check the home and isolate simultaneous instances. Exclude servers with any other loaded threads, spawned helpers or unresolved prior work from reload. Never let a helper or another agent receive a later grant. Keep worker pool separate. Only rotate under the synchronous claim reservation on a matching idle session with a revoked prior managed grant. Bind spending to the new turn as well. On failure discard the connection before any prompt, never replay a started turn. Test cancellation, concurrent ownership, server exit and stale grants. If process-wide broadcast cannot be isolated do not ship it.
- [x] Compare first and repeat asks, tool authentication and token counts on synthetic inputs. Preserve the current conversation and medium effort. Distinguish phone and provider evidence.

Codex 0.178.0 loopback fixture on 16 December. Inline MCP headers retained the old key on all five reloads. File-only MCP config rotated successfully on five consecutive turns including when replaced immediately after reload. Local simulated provider and harmless tool, no inference or device delivery.

[Reload pilot](2026-12-16-astra-reload.csv). One isolated signed 0.178.0 pair through the revised installer with the same CLI digest as the managed version. Same disposable thread, read-only sandbox, GPT-6.3 Astra medium, tool configuration removed after each setup. Seed then repeat a greeting four times and a workshop time lookup four times. Reverse ordering for the second task. Setup includes unsubscribe and resume or a loaded-thread check and reload. First words and end include setup. Each lookup returned the right time and hit the synthetic MCP endpoint once with the expected new credential. Tokens are the last inference of each turn, so lookup totals cannot be inferred. No additional cache savings established. Two observations per comparison, separate from Life's prompt, app delivery and actual phone latency.

A separate local Responses fixture alternated reload, resume, resume, reload four times on the same thread. Each tool call used the current credential. Median complete turn including setup was 24.5 ms on reload and 2235 ms on resume. This fixture has no provider inference.

## Revision 8. Isolation after Gemini review

The managed pair now stages privately under the download folder. Verify both publisher identities and digests before preflight and again on use. Swap the directory only after draining readers, restoring the prior directory and manifest on failure. At watcher startup, a selection without a host digest triggers a verified repair of the selected version, preserving its model even if the daily check is recent or blocked. Resolution stays closed until verification succeeds. Single-binary discovery and voice paths stay unchanged.

- Only managed owner main Mac asks use reload. One isolated app-server per conversation lifetime with a unique private temporary home, linking only authentication and sessions. Create the temporary config exclusively for each setup RPC, unlink it before any prompt, clean the home on process exit. A crash leaves an inert revoked token in a unique directory that is never reused. Separate pool for compaction and other roles. Presence may prelaunch only an unclaimed server. Keep an owned server out of circulation and terminate it on close. Never retry a dispatched prompt.
- Require an idle, successful previous turn, matching slot and configuration, no helper history, a fresh server with no drain, no outstanding calls, and exactly the target loaded. Recheck external writer state. The agent factory supplies a closure checking that exact grant in its own database. Check previous revocation and next liveness, rebind spending before prompt, discard on abort or failure. Fall back to the existing one-resume route before prompting if rotation is unavailable. Test cancellation, concurrent claims and late spending.
- Verify both tool routes in a synthetic loopback with actual config deletion and the guard, including resume after presence and after reload. Require an authenticated tool call in the upgrade probe. No change to Windows reload behavior.

The managed Mac upgrade probe ran on the matched 0.178.0 pair with a synthetic hook and both local MCP servers. The fake runtime verified credential rebinding on both endpoints and spending, refusal while the prior grant remains active, cancellation during reload and isolation when another thread is loaded. Integrated phone latency, cold startup with a large rollout directory and token savings remain unverified.

### Revision 9 · Ready at startup

With agents enabled and Codex selected for the main agent, warm the process on the first service poll and renew idle timers on subsequent polls. Use no new scheduler, conversation, turn or tool grant. Actual phone presence alone postpones compaction. Switching away stops renewal. Existing drain, freshness, cancellation and ownership rules still apply. Exercise the dedicated Mac path with a fake server on Linux as well.
