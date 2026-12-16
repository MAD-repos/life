# A reply owed is a Matter [IN PROGRESS]

Created: 2026-12-16
Updated: 2026-12-16
Branch: t3/replies-as-matters
PRs: None
Work-Outcome: replies-as-matters | improvement | product | Messaging | Matters

**When someone writes and the owner owes an answer, that is a Matter. Its worker drafts the reply on the same runtime and with the same tools as Ask Life. When no reply is owed, there is no Matter and no draft.**

This applies the [unhobbling plan](2026-12-16-unhobble-life-agents.md) to the one path it left out. It replaces M4 of the [paused reply pilot](2026-12-14-unify-agent-replies.md) and deletes that pilot’s leftover switch. The owner approved all four open points on 16 Dec: implementation, the prompt version changes, the standing ask under requests-only, minutes of latency with the tap, and a replay on a copy of his chats.

## Why

A casual question in a chat got three quick suggestions that each asserted a fact the step could not know, although Life's memory held the answer.

The model was fine. The step was hobbled:

| Constraint                                                                                                                                      | Effect                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [`suggestionInputOf`](../apps/server/src/host/messaging/quick-suggestions.ts#L234) sends only messages, style and a matter title, with no tools | The one fact that mattered was out of reach                               |
| The [prompt](../prompts/messaging-quick-suggestions.v2.md) requires “each a different answer (yes and no, now and later)”                       | Forced invention of the other branches. It overrode “never invent a fact” |
| [`textOf`](../apps/server/src/host/messaging/quick-suggestions.ts#L225) uses LINE’s filename as a photo’s text                                  | The model saw `image.jpg`, not the photo or Life’s description            |
| No eval for the step                                                                                                                            | Failures surface only as pushes to the owner                              |

## Three paths do one job today

1. **Quick suggestions** run live. A tool-free fast call on the memory provider, triggered on arrival or when a chat opens, with their own cache, pushes, carousel and `fromSuggestion` sends. `quick-suggestions.ts` and `suggestion-sync.ts` alone are about 1,300 lines.
2. **Reply-owed Matters** exist. The [arrival observer](../prompts/memory-matter-observer.v13.md#L15) opens one for “a real question or specific request”, and its worker can draft. Requests-only mode blocks automatic assignment, so these rarely reach a worker now.
3. **The agent reply pilot** is off (`messaging.agentReplies: false`). #3216 deleted its routing (`chat-replies.ts`, `route-chat-replies.ts`, `chat-reply.v1`). Its switch still has more than 20 branches across `suggestion-sync.ts`, `quick-suggestions.ts`, `chat-list.ts`, `messaging-tools.ts` and `submit-request-for-owner.ts`, plus `proactive-reply.ts`’s separate evidence stamps.

Keep path 2 and delete paths 1 and 3.

## Decisions

### D1. The observer decides whether a reply is owed

The arrival observer already reads every chat arrival (2-minute quiet, chunked, tool-free, on the memory provider) and can open a reply-owed Matter that ends when the owner answers (`from_me` watch). Let it judge more broadly: would the owner normally answer this? That covers casual questions such as “free tomorrow?”, not just requests. Banter, a thanks or a settled exchange opens nothing. One judgment and no code heuristics on names or question marks. Keep the code pre-checks that are policy: muted, archived, owner spoke last, too old.

An existing Matter whose chat or person matches takes the message instead of a new one, as the observer does now.

### D2. The worker drafts with Ask Life’s tools and judgment

A reply-owed Matter goes to the default worker on the agent service’s default runtime (`agentService.defaultRuntime`). That is the same provider as Ask Life and other Matters, with no second provider setting. The worker brief states the goal, “he owes this person an answer; propose what he would send, or nothing”, and leaves the rest to the model:

- It reads the chat, the person, his whereabouts, his calendar, linked chats and photo descriptions with the tools it already has. It looks things up only when the reply depends on them.
- It produces one draft in his style (the chat’s style read, exposed as a read). There is no quota of alternatives. The card’s `edits` chips and Change something cover variants.
- When the answer is a fact only he can supply, the card asks him instead of guessing.
- When it decides no reply is needed after all, it closes the Matter as dropped. No card appears.

Keep the existing card machinery: preview, delivery gate, one open draft per chat, withdrawal when he replies himself, exact-draft send on his tap.

### D3. A switch is his standing ask, compatible with requests-only

Requests-only mode wakes agents only for what he asked. Turn the old `agentReplies` setting into a single, explicit “Draft my replies” setting, his standing ask for reply-owed Matters only. While it is on, those Matters get a worker even in requests-only mode. Other inferred Matters stay paused. While it is off, the observer still records the Matter and no worker runs. In both states a “Draft a reply” tap in a chat is an ordinary owner ask to the same worker. That replaces generate-on-open.

### D4. Keep in code

Exact approval and single send, the send guard, mute and archive, `out`, `quiet` and `no-drafts` instructions, spending limits, content-as-data, one draft per chat, withdrawal on his own reply, and restart recovery of the Matter and its watch. Unchanged.

### D5. Delete

- `quick-suggestions.ts`, `suggestion-sync.ts`, `messaging-quick-suggestions.v2`, `read_quick_suggestions`, suggestion pushes, `QUICK_SUGGESTIONS` and `suggestion-pushes.json`, the composer carousel and suggestion handling in the notification extension, and `fromSuggestion`.
- The `agentReplies` branches and `proactive-reply.ts`. A Matter card already carries its sources (`sourceVersionsOfMatter`).
- Move `askInChat` and `readChatStyleWaited` beside `adapt_message_to_chat_language`, their remaining caller, or into the style read.
- Glossary entries: “quick suggestion” and “agent reply draft” are retired; “draft-ready notification” becomes a card notification. Update product, SECURITY.md (the `quick-suggestions/` storage and the suggestion model path), settings help, rules and generated docs together.

Pre-release: no compatibility path for older phones. The derived caches are deleted with the code. No memory data changes.

## Costs to accept

|                    | Quick suggestion                    | Worker turn                                                                 |
| ------------------ | ----------------------------------- | --------------------------------------------------------------------------- |
| Model              | DeepSeek V4.1 Flash, medium         | Default runtime (Codex GPT-6.3 Astra now)                                   |
| Time after arrival | About 2 s after sync                | Observer quiet (2 to 10 min), then about 8 to 35 s, less on a warm session  |
| Spend              | About $0.0004 a call                | $0.001 to $0.004 a turn on DeepSeek (pilot), or subscription quota on Codex |
| Volume             | 10 to 100 a day (21 to 44 recently) | Fewer: only reply-owed Matters                                              |

The pilot’s worker missed one useful reply in three cases and once took 35 s. That ran on an older fixture with no Matter context. Measure again before deleting (M2).

Privacy: chat content reaches the agent runtime’s provider for each reply-owed Matter. Matters already do this today. Check that SECURITY.md’s agent section states it, and remove the quick-suggestion path.

## Milestones

- [ ] M1 Cases · Synthetic regression cases through the real worker harness ([test agent service](../apps/server/src/agent-service/test-support/test-agent-service.ts)). Cases: the owner already where the asker thinks he is going, and the reverse; a photo with and without a description; a meeting settled in another chat; a repeat question in a group; an invoice with a wrong total; a promo; banter that needs nothing; a fact only he knows. Record outcomes, time and spend.
- [x] M2 Compare · Run the same cases through current quick suggestions and the worker on the same model. With his OK, also replay a sample of real chats on a copy of his data and compare against what he actually sent. That is the success signal this step never had. Accept only with no invented facts and no more missed replies than quick suggestions.
  - Result: a handful of real-chat cases on a frozen copy (kept in his data repo, never here). Zero invented facts; the strict judge's misses were case wording. Quick suggestions had invented facts on the motivating case.
- [ ] M3 Route · Observer judgment (prompt version, his approval), the reply-owed brief, the “Draft my replies” standing ask and the “Draft a reply” tap. Warm-session reuse for workers where proven.
- [ ] M4 Delete · D5 in the same PR as M3’s switch-over, so two paths never coexist. Phone: card in chat and notifications only, both themes.

## Landing order (16 Dec)

Coordination hold: main holds feature landings until CONTRIBUTING.md moves development to `main` and releases to `production`. Until then: push the feature branch with focused proof only (no PR, full CI or merge). After the cutover this lands as one change (server and phone together) after #3260 (arrival routing) and before the pendant work (notifications).

## Owner decisions (16 Dec)

1. Yes: “Draft my replies” is a standing ask that gives reply-owed Matters a worker under requests-only.
2. Yes: minutes of latency, with a “Draft a reply” tap for immediate drafts.
3. Yes: observer v14, the worker brief and retiring the quick-suggestion prompt.
4. Yes: replay on a copy of his real chats in M2.

## Independent review (16 Dec)

A Codex review found the reply path would not have worked as built. Fixed, each with a test that fails without it:

- The observer named no `people` on the positive case, so the trust boundary refused every reply matter. Missing `people` now come from the source messages' senders (`peopleOfSourcesOf`), and v14 asks for the writer and a `do` next step ("draft the reply, or drop it"), checked by the live case.
- Reply assignments were claimed as `opened_by: owner` with the observer's goal as `said`, passing inference off as his words. They stay `agent_service` with no `said`. `requestedWakeOf` admits their first wake as his standing ask while Draft my replies is on, and the dispatch's trust recheck still applies.
- Turning Draft my replies off now stops wakes to an existing reply worker; a muted, silenced or archived chat (Life's marks) gets no reply worker (D1/D4's kept policy).
- One open reply matter per chat is enforced in code (`isSameOpeningOf`), not only in the prompt.

A second Codex pass on those fixes found four more, all fixed with tests:

- The people fallback applied to every inferred matter and took the whole day's unit, so in a group a known participant could vouch for a stranger. It is now reply matters only, one-to-one items only (`replyWritersOf`); in a group the model must name the writer.
- A reply matter with no chat channel counts as quiet (no worker); a person's notify setting applies to one-to-one chats only.
- Dispatch re-reads the reply rule (`isRefusedOnItsMatter`, `wake-due.ts`), so a wake queued before he switched off, muted or archived is not delivered.
- One open reply matter per chat matches the key exactly and on the same network.

A third, scoped trust check found three more, fixed with tests:

- Reply matters are one-to-one only. A group's reply matter, reused for later messages, could let a stranger ride on a known participant; the observer now opens none in groups (v14, live case), and code refuses one (`isReplyOutsideItsChatOf`). His "Draft a reply" tap covers groups.
- The reply key must name the chat of the messages it cites, so mute and archive are checked on the right chat.
- Steering re-reads the reply rule like dispatch (`isUnaskedReplyAssignmentOf`); routing applies it after finding the assignment, so his own assignments are never refused.

A fourth trust check, after rebasing on fresh initiative, found three more, fixed with tests:

- A group with one speaker that day passed as one-to-one. Routing now reads the chat's membership from its source (one member, not a group) before a reply matter gets work, failing closed when the chat can't be read.
- A reply matter's people are who wrote its messages, never the model's naming, so a stranger can't be passed off as a known person.
- Every message a reply matter cites must be in the batch and in its chat.

A fifth check found four more, fixed with tests:

- A reply matter is trusted only through who wrote it, never a step the model wrote (the general rule also counts a model's `todo_item` step; that is older than this change and tracked apart).
- Under requests-only, his standing ask covers messages since the switch, not a backlog.
- No revision moves a matter to or from a reply key.
- An unresolved sender is nobody on the matter, never a broken person ref.
