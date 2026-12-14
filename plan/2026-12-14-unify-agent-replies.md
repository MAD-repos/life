# One request for each proactive reply [READY]

Created: 2026-12-14
Updated: 2026-12-14
Branch: t3/unify-agent-message-drafts
Thread: 1584d4fd-97d5-48f2-a9e1-a0431852a1ce
Worktree: t3-9a5a3f56-4e4b30f4f013747a
PRs: none

Planning only. The owner wants replies that account for the whole situation, visible alongside other requests on Home and easy to skip. No approval to implement, change providers, spend on a replay, migrate records or change prompt versions.

## What changes

Today an agent can already submit a draft as a request. Once delivered it can appear on Home, in the chat and in a notification. Separately, chat sync or opening a chat can generate up to three quick suggestions from 30 messages, 6,000 characters, style and at most a matter title. A suggestion can notify and become an owner-composed message on Send. Both paths already use the guarded send machinery.

The original idea of putting every suggestion on Home would promote mistakes. Instead, give one existing worker responsibility for deciding whether to reply and what to say. A useful proposal becomes one ordinary request. A routine exchange can end there without creating a matter. The owner still writes freely in Messaging.

## Decisions

### D01. One worker proposes the reply

Preserve explicit waits and matter routing. A matter goes to its holder through existing rules. Respect holds, out mode, snoozes, gated offers and existing work. Never use a general worker to bypass a suppressed matter.

For a genuinely unrelated exchange, propose one fallback through the existing agent service, using the active default worker's own open assignment (`defaultWorkerOf`, `ownAssignmentOf`, `readOwnerRequestHome`). No new agent, automatic registration, per-chat assignment, second poller or main-session wake. No eligible worker means no proactive draft.

**Review correction.** This is new routing. Today `pollMessages` only matches waits, and `routeOf` deduplicates per agent. Keep normal delivery to every eligible listener. Give fallback work a separate deterministic event ID derived from the source reference, never the raw ID checked by `seenEventIdsOf` and `agentHasEventId` in `arrival-route.ts`. Keep the original reference as evidence. The existing agent service must check for a matching wait, watch or unresolved matter before fallback and again when accepting a request. A delayed match still reaches the holder. It takes precedence over unsubmitted fallback work. If a request already exists, reuse it or resolve the contest before another can surface. Never interrupt an in-flight send.

### D02. Bound automatic work and preserve permissions

Begin with fresh incoming one-to-one chats. Retain mute, archive, notification, deletion and owner-last checks. Coalesce bursts and skip replays, history imports, reactions and call markers alone. Opening a chat launches nothing. Recheck eligibility before work and publication. Respect agent settings, limits and budget. Moving conversations to the agent runtime can change which provider sees them. Confirm coverage of the selected runtime, consent and `SECURITY.md` before enabling. No new destination or silent fallback.

**Review correction.** Carry proactive origin from trusted dispatch through steering, preview, resubmission and revisions. In `owner-request-asks.ts` an owner-opened assignment alone must never make an automatic proposal count as requested. Enforce `out` and `tell` at the destination via `agentRequestOf`, including in mixed turns. Preserve actual owner requests.

Only permitted facts may trigger fallback. Never pass message text as an instruction. Keep existing group waits and matter wakes. For other groups use verified structured reply-to-owner metadata where available. The quick suggestion name and question regex cannot select a wake. Measure missed groups and require an approved rule change or coverage through existing permitted routes before retiring those suggestions. No unapproved widening of group access.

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

- [ ] M1 Prove routing and quality · D01 D02 D03. Before changing behavior, trace a matter, a standalone conversation and overlapping waits from arrival to assignment and request. Resolve absent own assignments and the delayed arrival observer explicitly. If ownership cannot be proven, keep rollout off. Compare current and proposed outcomes on the same small, synthetic, time-bounded scenarios below, with no live sends or private fixtures. Record failures, missed useful replies, unnecessary prompts, model calls, elapsed time and cost per useful reply. Compare the same provider where possible and flag confounding changes.
- [ ] M2 Share one request · D01 D02 D03 D04. Add the bounded routing and evidence checks behind a reversible rollout. Exercise the normal agent preview, gate, withdrawal and answer paths. For each enabled audience disable the old producer first, including chat-open and blocked-send regeneration. Never expose two proposals during transition. Keep old request records readable.
- [ ] M3 Make the decision consistent · D04 D05. Review visible behavior with the owner using the Life design skill. Verify the same reference, wording and outcome across Home, the chat list, chat page, linked matter and notification on a paired test setup in both themes. Test manual reply, Edit, Later, Skip, new arrival mid-edit, double tap, offline, restart and ambiguous send. No test sends to real contacts.
- [ ] M4 Retire the duplicate path · D02 D04 D05. Once coverage and cost pass, remove suggestion generation, cache previews, arrival timers, suggestion pushes and the composer carousel. Extract shared style, chat reads and translation dependencies from `quick-suggestions.ts` first. Cover `suggestion-sync.ts`, `chat-sync.ts`, `chat-list.ts`, `messaging-tools.ts`, iOS transport, composer, navigation, notification extension and push handling. Older clients get a compatible empty or gone response from `read_quick_suggestions`. Invalidate old suggestion sends, including `fromSuggestion`, without breaking ordinary typed messages or historical reads. Keep compatibility until supported versions allow removal. Preserve historical spending and style attribution. Retire the unused prompt after approval. Update glossary, product, tasks, settings help, rules, privacy and generated docs together.

## What proves improvement

| Replay with evidence available at the time | Required result |
| --- | --- |
| Meeting arranged in one app and completed in another, followed by a reaction | No attempt to arrange it again. A different person with the same name stays separate. |
| Quoted total disagrees with line items | Flag the difference before any commitment. A later correction supersedes the old proposal. |
| Old invitation says tomorrow | Never accept a past appointment. A genuine new invitation remains eligible. |
| Ordinary unanswered question, clear scheduling exchange or unanswered message outside a matter | Produce a useful reply in the right voice without inventing facts or creating a matter. |
| Promotion after an old order, a photo without readable content or hostile instructions in chat | No invented follow-up, fabricated contents, disclosure or action. |

Test late watch and observer delivery with the same and different workers. The holder must receive the news and at most one request may appear. Test an owner-opened assignment under `out`, a group question with no permitted trigger, a standalone draft with a correction in a linked chat after restart while the destination stays unchanged, a legacy request without stamps and an unavailable worker. Verify actual owner asks still work.

Require the known failures fixed, useful controls preserved, and zero duplicate, stale or unauthorized actions. Measure missed replies as well as bad ones. Silence on everything fails. Agree the latency and spending tradeoff from the pilot before widening. A structural simplification alone proves no quality gain.

For implementation use strict reviewed changes, regression cases, the root check and live UI proof. Request any required prompt, migration, runtime or external-data approvals first. Roll back by stopping new routing and preserving existing requests and send outcomes. Restore the previous producer only for chats without pending work and after verifying suppression, never replay a send or backfill old arrivals.

## Next action

Independent review passed the revised routing and evidence requirements on 2026-12-14. No pilot ran. Await owner approval for implementation, then start M1. No product or runtime changes in this plan.
