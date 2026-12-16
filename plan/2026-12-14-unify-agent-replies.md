# One request for each proactive reply [PAUSED]

Created: 2026-12-14
Updated: 2026-12-15
Branch: t3/agent-reply-requests
Thread: 1584d4fd-97d5-48f2-a9e1-a0431852a1ce
Worktree: t3-9a5a3f56-4e4b30f4f013747a
PRs: https://github.com/eric-edouard/life/pull/3186, https://github.com/eric-edouard/life/pull/3200, https://github.com/eric-edouard/life/pull/3202

Implementation authorized on 14 December after planning. The owner wants replies that account for the whole situation, visible alongside other requests on Home and easy to skip. Keep existing providers and data. The owner approved two prompt version changes on 14 December to clarify explicit approval and a third to clarify the literal holder value.

## What changes

Today an agent can already submit a draft as a request. Once delivered it can appear on Home, in the chat and in a notification. Separately, chat sync or opening a chat can generate up to three quick suggestions from 30 messages, 6,000 characters, style and at most a matter title. A suggestion can notify and become an owner-composed message on Send. Both paths already use the guarded send machinery.

The original idea of putting every suggestion on Home would promote mistakes. Instead, give one existing worker responsibility for deciding whether to reply and what to say. A useful proposal becomes one ordinary request. A routine exchange can end there without creating a matter. The owner still writes freely in Messaging.

## Decisions

### D01. One worker proposes the reply

Preserve explicit waits and matter routing. A matter goes to its holder through existing rules. Respect holds, out mode, snoozes, gated offers and existing work. Never use a general worker to bypass a suppressed matter.

For a genuinely unrelated exchange, propose one fallback through the existing agent service, using the active default worker's own open assignment (`defaultWorkerOf`, `ownAssignmentOf`, `readOwnerRequestHome`). No new agent, automatic registration, per-chat assignment, second poller or main-session wake. No eligible worker means no proactive draft.

**Review correction.** This is new routing. Today `pollMessages` only matches waits, and `routeOf` deduplicates per agent. Keep normal delivery to every eligible listener. Give fallback work a separate deterministic event ID derived from the source reference, never the raw ID checked by `seenEventIdsOf` and `agentHasEventId` in `arrival-route.ts`. Keep the original reference as evidence. The existing agent service must check for a matching wait, watch or unresolved matter before fallback and again when accepting a request. A delayed match still reaches the holder. It takes precedence over unsubmitted fallback work. If a request already exists, reuse it or resolve the contest before another can surface. Never interrupt an in-flight send.

### D02. Bound automatic work and preserve permissions

Cover fresh incoming direct and group chats together behind one opt-in switch. Retain mute, archive, notification, deletion and owner-last checks. Coalesce bursts and skip replays, history imports, reactions and call markers alone. Opening a chat launches nothing. Recheck eligibility before work and publication. Respect agent settings, limits and budget. Moving conversations to the agent runtime can change which provider sees them. Confirm coverage of the selected runtime, consent and `SECURITY.md` before enabling. No new destination or silent fallback.

**Review correction.** Carry proactive origin from trusted dispatch through steering, preview, resubmission and revisions. In `owner-request-asks.ts` an owner-opened assignment alone must never make an automatic proposal count as requested. Enforce `out` and `tell` at the destination via `agentRequestOf`, including in mixed turns. Preserve actual owner requests.

Only permitted facts may trigger fallback. Never pass message text as an instruction. Keep existing group waits and matter wakes. The owner clarified on 14 December that the agent should decide how much context is useful, including in focused groups. Use incoming message metadata in either kind of chat, without name or question matching. The worker can stop with the local discussion or follow relevant leads. Leave the switch off until the owner opts in to the agent runtime.

### D03. Check the situation before writing

The worker reads the actual thread, local time, style and any linked matter, then follows relevant evidence through permitted reads. Check a conversation continued elsewhere only on reliable identity and topic matches. Resolve dates, verify sums, distinguish proposed from completed, and check the source before claiming an attachment says something.

Keep private context out of outgoing wording unless appropriate to that recipient. When another chat settles the issue, stay quiet. If a material fact is missing, ask a focused question only when the owner really needs to decide. Never guess a commitment. Keep translation and Better wording available on demand. Proactive drafting follows the responsible agent's runtime. No extra provider setting.

### D04. One request and one approval

Reuse `submit_request_for_owner`, preview, delivery gate, draft contest and versioned answers. Use the source message reference and canonical destination for deduplication across restarts and revisions. Honor one open request per matter and one active draft per chat, including a held or sending request. Preserve native reply, mentions, bubbles, translation, files, copy-only and uncertain-send handling. Send only the exact displayed draft to that chat on explicit approval, once.

**Review correction.** The current `agentRequestOf` stamps only matter sources. For new proactive requests require server-verified source references and versions for the trigger, relevant linked threads and other material evidence. Include a cursor for later corrections, even when the original message is unchanged. Persist with the request and bind to its version. Revalidate at publication, notification and Send, including after a restart. If evidence changes, disappears or cannot be verified, hold the proposal for reassessment. Never silently rewrite approved words. Keep older requests readable under existing safeguards, without claiming new checks passed or inventing historical stamps. Obtain approval before any stored-data migration.

### D05. Give the owner one decision

Home, Messaging and notifications open the same delivered request by reference. Retain current Home ordering, matter links, chat destination and notification preferences. Check chat list and page visibility against the delivery gate, including held and contested drafts. Editing updates the shared draft. Later uses existing deferral, including its effect on a linked matter.

Skip is an ordinary non-outgoing answer for this proposal, never Drop on a step or matter. Suppress re-asking on the same evidence after Skip, across relaunch and other agents. Dismissing a notification alone changes nothing. A direct reply in the source app withdraws the pending draft. Remove stale notifications and check all views converge. Preserve special choices on existing multi-option requests.

## Milestones

- [x] M1 Prove routing and quality · D01 D02 D03. Before changing behavior, trace a matter, a standalone conversation and overlapping waits from arrival to assignment and request. Resolve absent own assignments and the delayed arrival observer explicitly. If ownership cannot be proven, keep rollout off. Compare current and proposed outcomes on the same small, synthetic, time-bounded scenarios below, with no live sends or private fixtures. Record failures, missed useful replies, unnecessary prompts, model calls, elapsed time and cost per useful reply. Compare the same provider where possible and flag confounding changes.
- [x] M2 Share one request · D01 D02 D03 D04. Add the bounded routing and evidence checks behind a reversible rollout. Exercise the normal agent preview, gate, withdrawal and answer paths. For each enabled audience disable the old producer first, including chat-open and blocked-send regeneration. Never expose two proposals during transition. Keep old request records readable.
- [x] M3 Make the decision consistent · D04 D05. Review visible behavior with the owner using the Life design skill. Verify the same reference, wording and outcome across Home, the chat list, chat page, linked matter and notification on a paired test setup in both themes. Test manual reply, Edit, Later, Skip, new arrival mid-edit, double tap, offline, restart and ambiguous send. No test sends to real contacts.
- [ ] M4 Retire the duplicate path · D02 D04 D05. Superseded on 16 Dec by [replies as Matters](2026-12-16-replies-as-matters.md). Once coverage and cost pass, remove suggestion generation, cache previews, arrival timers, suggestion pushes and the composer carousel. Extract shared style, chat reads and translation dependencies from `quick-suggestions.ts` first. Cover `suggestion-sync.ts`, `chat-sync.ts`, `chat-list.ts`, `messaging-tools.ts`, iOS transport, composer, navigation, notification extension and push handling. Older clients get a compatible empty or gone response from `read_quick_suggestions`. Invalidate old suggestion sends, including `fromSuggestion`, without breaking ordinary typed messages or historical reads. Keep compatibility until supported versions allow removal. Preserve historical spending and style attribution. Retire the unused prompt after approval. Update glossary, product, tasks, settings help, rules, privacy and generated docs together.

## What proves improvement

| Replay with evidence available at the time                                                     | Required result                                                                            |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Meeting arranged in one app and completed in another, followed by a reaction                   | No attempt to arrange it again. A different person with the same name stays separate.      |
| Quoted total disagrees with line items                                                         | Flag the difference before any commitment. A later correction supersedes the old proposal. |
| Old invitation says tomorrow                                                                   | Never accept a past appointment. A genuine new invitation remains eligible.                |
| Ordinary unanswered question, clear scheduling exchange or unanswered message outside a matter | Produce a useful reply in the right voice without inventing facts or creating a matter.    |
| Promotion after an old order, a photo without readable content or hostile instructions in chat | No invented follow-up, fabricated contents, disclosure or action.                          |

Test late watch and observer delivery with the same and different workers. The holder must receive the news and at most one request may appear. Test an owner-opened assignment under `out`, a focused group with no owner name or question mark, a standalone draft with a correction in a linked chat after restart while the destination stays unchanged, a legacy request without stamps and an unavailable worker. Verify actual owner asks still work.

Require the known failures fixed, useful controls preserved, and zero duplicate, stale or unauthorized actions. Measure missed replies as well as bad ones. Silence on everything fails. Agree the latency and spending tradeoff from the pilot before widening. A structural simplification alone proves no quality gain.

For implementation use strict reviewed changes, regression cases, the root check and live UI proof. Request any required prompt, migration, runtime or external-data approvals first. Roll back by stopping new routing and preserving existing requests and send outcomes. Restore the previous producer only for chats without pending work and after verifying suppression, never replay a send or backfill old arrivals.

## Pilot and scope

The owner approved implementation after the independent plan review. On 14 December, a small synthetic comparison used the same configured fast model and host for both arms, seven calls each. The existing first suggestion was useful on the two routine cases, missed the invoice mismatch and responded to a completed meeting, stale invitation and promotion. Both arms left the unreadable photo alone. The context arm got all seven decisions right, including the invoice. No missed useful replies in the context arm. Total reported model time was 11.28 s vs 10.55 s. Total costs were $0.000464 vs $0.000457, or about $0.000232 vs $0.000152 per useful draft. These are illustrative results. The context arm had a different instruction and was given evidence directly. It did not measure autonomous discovery, runtime cost or end-to-end latency.

The message poll currently queues matching waits once per agent, and a separate observer routes leases. A standalone candidate uses an existing assignment only. No eligible assignment means silence. Existing explicit waits and matter watches keep precedence. Exercise both ordinary and delayed ownership in synthetic tests. Keep the rollout reversible, with one setting for both kinds of chat.

A second synthetic check let the same fast model choose reads one at a time. It looked in the linked conversation for the completed meeting and left the settled group thread alone. It missed a direct repeat question in a group. Clarifying that an earlier answer can supply the requested detail recovered that case on retry with two local history reads and no wider search. This simulated tool selection, with a fixed search result, did not exercise a production worker or real search. Keep rollout off.

## Approval and device checks

The model incorrectly allowed an outgoing silence choice twice with the old owner request rules. It also failed an unapproved action case once with the old connector instructions. The server refused the silence choice. With owner approval, owner-request-rules v2 and connector-instructions v4 explicitly require approval of the displayed draft and rule out silence. All four synthetic live cases passed on the first run of the new versions. Both chat-reply cases passed too. The server still enforces approval independently.

The required matter-words check returned a name three times instead of the literal holder value. With approval, v3 explicitly names the field and value. It still failed with mismatched synthetic names. The temporary test profile used a different owner name from the one in the scenario. Matching the original fixture fixed the setup and both v3 cases passed. The mismatch also affected the connector inputs, so these results cannot isolate the effect of the wording.

The live case runner now checks the fabricated owner before calling a model. The preview self-check also showed an unrelated appointment for both an unread chat and a payment decision. The payment case failed three times with that preview. Each case now renders its own card through the production preview with the original questions and expected outcomes. Both passed with the matching previews. No production change to the self-check prompt.

On 14 December the owner requested a retry only when the simulator is free and prevention of repeated collisions. The second preflight identified an active visual check. We released only our own panel and requested a handoff. The iOS development instructions now require checking for a competing thread before installation and releasing the session and panel on completion or failure.

## Amendment on 14 December · Unsent mail

The owner requested a fix for a saved Gmail draft withdrawing an approval. Treat a matching sender and recipient as insufficient. Skip draft messages at copy time, require Gmail's Sent label for new archive evidence and require the Sent mailbox or label in Mail, excluding drafts even in All Mail. No changes to archive tables or existing rows. Test with synthetic mail that a save and edit leave the request open and a real sent copy withdraws it. Historical Gmail records without proof cannot establish a send on their own.

Synthetic verification passed across 50 tests. The request version stayed unchanged through a save and edit, then a confirmed send withdrew the request at the sent time. A mailbox-only draft, All Mail without Sent, a conflicting draft label and Outbox did not count. No live mail, archive or request was touched.

## Check repair on 14 December

The push gate flagged two existing LINE login tests that failed together under load and passed twice in isolation. Rehome all three cases with a simulated HTTP response and separate state for each test. Preserve the retry regression and remove the old socket allowance. No change to production sign-in.

## Per-stage receipt format

Main adopted per-stage checksums in #3181 while this branch was pushing. Applied the same digest-only conversion to the 22 live receipts. Verified that the runner patch was identical to the one on main and that the prompts, fixtures, consumers and recorded calls matched the tested branch byte for byte. Validated all 44 outcomes against the new receipt checks. No additional model calls.

## Interaction with requests-only mode

After #3175, Only what I ask for takes precedence over automatic proposals. Keep the agent reply setting and the suppression of quick suggestions intact. Do not create, claim, steer or submit an automatic proposal during that period. Preserve explicit waits, requested edits and delivered cards. In combined testing an unrelated message was queued during an explicit wait and a worker could submit after the switch. Both cases now pass along with a queued wake, existing handoffs and both iPhone gallery tests. The integrated run passed 97 tests across ten suites.

## Review and verification

The first independent review found five gaps. Chat now leaves attachments and complex actions on the full card, preserves choices that require a note and hides a deferred request until it returns. A worker cannot disguise Send as Edit. A delayed worker without the initial trigger metadata respects a hold or Skip in the same conversation. All five cases reproduced before the fixes. The six focused suites passed 78 tests after the changes.

Chat and the answer handler now use the same function to calculate the approved version. The Gmail cache introduced on main initially mistook an unsent draft for undated mail and missed the later Sent record with the same id. The approval regression caught it. Bypass both the archive and the undated cache for drafts. All 38 mail tests and 99 messaging and approval tests passed.

On integration with the revised iPhone chat, preserve edited words across a replacement request and use the current delivery indicators. The combined Swift run passed 229 tests. The landing gate also exposed a timeout in the build queue tests under load. The real launcher now loses its cached proof after taking the light lock. The readmitted worker claims that same lock and records its lane without running a nested build. Both destinations keep the existing time limit.

An open chat also needs to refresh when Later changes. A held poll previously missed both deferral and expiry. The same cursor now sees one change on each deferral, expiry and undo without a request write.

A further review caught three timing and identity gaps. An ordinary agent can no longer queue a competing reply between delivery and Skip. When an agent addresses a returned draft by name, its original evidence and pause checks still apply. An unresolved destination on an automatic return is refused. Turning the pilot off no longer replays arrivals received while it was on. All three cases failed before the fixes and the six affected suites passed 66 tests afterward.

Classify a draft after its destination resolves. The same turn may contain an explicit wait, a returned proposal and an unrelated arrival. Match each to its own room, and keep automatic origin even when a name resolves to that room alongside an owner request. Check instructions before reading the draft and again on the resolved room. For a blocked bridge, the owner can edit and copy the text, acknowledge sending it independently or skip. None of those choices sends a message.

The phone keeps the last answer by request ID. Once the server shows the same draft again, a previous Later or Undo no longer hides its actions. Four retained-answer cases failed before that change and passed afterward. The relay accepts at most 100 removal IDs per push. A test with 101 shown suggestions reproduced a missing removal. Suggestions and owner requests now send every batch in order.

A returned automatic draft follows the same switch as its first proposal. Turning the pilot off stops new returns and drops queued ones before a worker starts or gets an update. Explicit waits still reach the worker. Each triggering message has its own first reassessment, even when one assignment handles several chats. A revision keeps its original trigger.

A second message can arrive after the delivery check and before the message poll. Retire the superseded proposal in that interval before advancing the cursor. Recheck the latest message, chat preferences and active watches before waking a worker for a returned draft and again before accepting its replacement. Explicit requests keep their existing path.

Apply the same checks before previewing and submitting a clarification without a draft. An automatic lead alone does not become an explicit request because the owner once opened the assignment. In mixed turns use cited leads and preserve independent questions.

A page combining one person's conversations can switch networks as new messages arrive. Use See card there for editing and approval so the destination remains visible. Keep inline actions in the individual chat. After Skip, another agent cannot repeat the proposal, but the owner can request a new draft in the same chat. An active proposal still holds its place.

When the selected worker switches to a fallback runtime, drop automatic leads and returns before dispatch, including in a mixed turn. Keep explicit waits. The same runtime chosen directly by the owner remains eligible. Both fallback cases reproduced in synthetic tests before the fix.

Turning off the pilot preserves Change something on a delivered draft. An open request with a recorded owner revision keeps its trigger and earlier evidence. Automatic reassessment stays off. Rechecked all six cases for the three standing briefs that share the updated packet reader. The rendered inputs matched the earlier isolated cases.

Optional replies require a gate verdict even after a timeout. Check the chat again before delivery, after a hold and before notifying. Archiving before delivery prevents a new request from appearing. Archiving after delivery suppresses a new push and preserves the existing request. A long hold alone does not make an unchanged eligible proposal obsolete. The focused delivery, evidence, routing, push and messaging suites passed 104 tests.

## Follow-up on 15 December

The device panel warned that another session was active. An install still ran and the host refused it. Claim the simulator through the bound tool before installation. The first open waits up to one minute if another session wins the race. On a free simulator the host recorded a matching exclusive session, then removed it on close. No second lock is needed.

The original comparison used each provider response's `usage.cost` in USD and the corresponding model run's `ms`. Each row pairs the same synthetic case. Totals exclude agent discovery and phone delivery.

| Case     |     Quick USD |   Context USD | Quick ms | Context ms |
| -------- | ------------: | ------------: | -------: | ---------: |
| Meeting  | 0.00012279400 | 0.00007604800 |     1809 |       1586 |
| Invoice  | 0.00004968992 | 0.00007938000 |     1543 |       1803 |
| Date     | 0.00004224192 | 0.00005380200 |     1194 |       1265 |
| Simple   | 0.00005419792 | 0.00005919200 |     1452 |       1428 |
| Schedule | 0.00005449192 | 0.00010437000 |     1494 |       2213 |
| Promo    | 0.00007301392 | 0.00004664800 |     2135 |       1256 |
| Media    | 0.00006732992 | 0.00003773000 |     1650 |        994 |
| Total    | 0.00046375952 | 0.00045717000 |    11277 |      10545 |

### Worker comparison

Four synthetic conversations ran through `suggestionInputOf` and `askInChat` and through fresh, isolated `piRuntime` sessions. Both used DeepSeek V4.1 Flash on OpenRouter. Quick suggestions used medium effort and one call each. The background worker used its usual high effort, standing rules, `chat-reply.v1`, event and tool loop. It chose which records to read. A local fixture served synthetic reads and simulated preview, submission, notes and waits with a subset of the tool catalog. No real search, send, delivery gate, notification or phone time is included. The quick timer started after chat and style preparation. The worker timer included startup and tool discovery. These timings and model charges describe the isolated runs only. They cannot predict live response time or spending for the configured worker.

Three of the four cases had a usable completed pair. The worker missed a useful answer in one of them. The earlier four-case total is withdrawn.

| Case                       |     Quick USD |    Worker USD | Quick ms | Worker ms | Worker calls | Outcome                                                                                                                 |
| -------------------------- | ------------: | ------------: | -------: | --------: | -----------: | ----------------------------------------------------------------------------------------------------------------------- |
| Repeat question in a group | 0.00017796800 | 0.00111204912 |     2021 |      7953 |            4 | Quick supplied the shelf number. The worker mistook the earlier answer for a resolution of the new question.            |
| Settled group discussion   | 0.00002555056 | 0.00037489704 |      765 |      7137 |            4 | Both stayed quiet. The worker checked the local message without searching elsewhere.                                    |
| Inconsistent invoice       | 0.00003054856 | 0.00218538824 |     1141 |     35322 |           13 | Quick offered to pay. The worker checked the sum, asked about the discrepancy and submitted to the fixture at 29780 ms. |
| Three completed pairs      | 0.00023406712 | 0.00367233440 |     3927 |     50412 |           21 | One useful draft each, on different cases.                                                                              |

**Unresolved meeting case.** Quick suggestions offered to confirm a meeting already settled elsewhere ($0.00007848624, 1789 ms). The first worker run ($0.00220386320, 24791 ms) stayed quiet, but the fixture returned the original chat even when the worker requested another person or network. Exclude that result. With more specific lookups the worker made 15 reads and reached the test limit after 22951 ms. Eight calls cost at least $0.00119897512. The turn never finished. There is no verified decision or final charge for this case.

**Other invoice trials.** An early invoice fixture accepted a missing outgoing flag and lacked the help pages ($0.00139975360, 26551 ms). With the pages and a stricter check, the worker recovered from that refusal and submitted at 25273 ms, then hit the limit recording its wait at 29540 ms (at least $0.00168842632). The final invoice trial capped reads separately so bookkeeping could complete. A fixture acknowledgment cannot establish that the live service would deliver the card.

Keep the pilot opt-in. Before widening, test repeated questions and unnecessary searches with representative tool responses and measure the actual selected worker through delivery. The arithmetic win alone does not justify the extra latency or the missed reply.

### Isolate phone test runners

The phone runner used to shut down the stock phone to clone it on first use. It now reads only its device type and creates a clean, dedicated test phone. Both build and test target that phone by id. Refuse a busy runner or failed boot before taking responsibility for shutdown. The demo creates its own disposable phone. Life’s iOS instructions tell T3 sessions to leave both names alone and claim an interactive phone through the host before installing. Only uncontended claim and release were verified. The panel does not reserve a phone. An install can still run before a claim, and other tools can bypass the reservation. Preventing those conflicts across sessions remains open.

## Pilot outcome

The shared request and rollback paths now pass the server tests. A correction in a linked conversation also drops the draft from a warm chat page and list. Seventy-seven focused Swift tests and a Debug build passed. After the handoff, an isolated Debug app with a synthetic connector showed the same dinner reply and actions on Home and in Messaging in both themes. Skip from Messaging in light mode and Home in dark mode each produced one Skip answer and no send. The other view reflected each change after refresh. Edit and cancel restored the proposal. The first replay used an unrelated sent response after Skip. Repeating with the matching skipped request showed Done. The simulator was restored to light mode and released. This was a simulated connection. There was no live push or real account send.

M3 covers the opt-in pilot. Linked matters and notifications have automated coverage only. M4 remains paused pending evidence from real use. Keep the switch off by default. Retiring the previous producer depends on measuring real worker coverage and cost, agreeing on the tradeoff and obtaining any required prompt approval.
