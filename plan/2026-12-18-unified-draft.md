# One draft, everywhere [REVIEWING rev 2]

Created: 2026-12-18
Updated: 2026-12-18
Branch: t3/unified-draft
Thread: Matter and Messaging Draft Handoff
PRs: (none yet)

## Objective

The owner's ruling (18 Dec): a draft Life prepares is **one draft**. It shows wherever it belongs — the card page
(opened from the home thread's bare row, mail's only home), the matter page, the notification and the Messaging chat
page — drawn by the same components so it looks the same everywhere. Editing it in one place edits it everywhere.
It is sendable from every place. The chat page is the reference and richest surface (composer edit, quick-edit chips,
history, in-place sending); the matter page is the most minimal. He rejected "the chat page is the draft's only home".

Observable success:

1. Edit the draft's words on the matter page → the card page, chat page and a fresh notification read show the new
   words under the **same** `dec_` id, and a Send from any of them sends exactly the new words.
2. A surface still showing the old words cannot send them: its Send is refused (`card_moved`) and it re-reads.
3. The chat page, card page and matter page draw the draft with one component (`DraftView`) and one answer bar
   (`DraftAnswerBar`); `ChatAgentDraft`, `DraftChangeSection` and the duplicated Later menu are gone.
4. The matter page can send (today it cannot); the chat page can send drafts with files, replies, mail-less
   copy-only states and person-page drafts (today it shows words only).

## What exists (verified 18 Dec, origin/main fca22f168f)

- The draft is already one stored object: the card (`dec_…`, `memory/requests-for-owner.jsonl`). The chat page's
  draft is that card (`host/messaging/chat-page.ts:490-534`, `requestForOwner: card.id`).
- But **every edit changes the id**: a hand edit withdraws the card with `replacedBy` and writes a copy
  (`memory/owner-requests/hand-edit.ts:117-142`); an agent revision/redraft does the same
  (`draft-contest.ts:425-441`). iOS stitches the chain (`ThreadRequests.latestRef`).
- The chat page gets a thin DTO (`ChatPage.Draft`) and empties bubbles/options for drafts with files, multi-select,
  acting options, and on person pages (`chat-page.ts:474-520`): the "richest" surface is today the weakest.
- Send binding: an acting answer must name `cardVersion` (`owner-request-version.ts`, hashes the send-relevant draft);
  first answer stands; the send reads the stored line, re-checks files and "someone wrote since"; never retried.
  The per-ref answer lock is in-process only (`answer-result.ts:734-751`).
- iOS: two renderers (`DraftBlock` vs `ChatAgentDraft`), two answer bars (`AnswerPills`/`AskActionsSection` vs
  `EditChips`/`QuietChip`), three send paths (`LifeStore.answerTapped`, `MessagingStore.answerSend`,
  `IncidentNotifier.answer`), four delivery-state renderings; the card page shows send progress twice.

## Decisions (rev 2, after council round 1: all three "reshape", converging)

1. **Identity: his edits stay on one id; agent redrafts stay replacements.** His hand edit appends a `draft-edited`
   line `{id, draft, at, bubblesByOwner}` on the same `dec_` id; the fold takes the newest draft and keeps
   `agentDraft` (the words as Life last wrote them), `handEditedAt` and `changed: ["edit:hand"]`. The writer refuses
   an edit that changes the destination (`channel`, `chat`, `to`, reply target): a new destination is a new card.
   Agent `revises` and redrafts keep today's `withdrawn{replacedBy}` (they replace whole cards, possibly several,
   with their own `since`, contest and revision-wait rules); clients keep following `replacedBy` only for those.
   *Why:* "edit in one place edits everywhere" is about his edits; making agent redrafts in-place would rewrite the
   revision wait, `sinceOf`, contests and the index for no owner-visible gain (council: Opus option B).
2. **Send binding (lands with decision 1).**
   - Answer path, under one cross-process lock per ref (`oneAtATimeAcross`) held only for read → check → append:
     re-read the card, recompute its `cardVersion`, refuse unless it equals the version the answer named, append
     `answered` stamped with `draftVersion` (draft-only digest, `draftVersionPayloadOf`).
   - Hand edits take the same lock, re-check the named `cardVersion`, and are refused unless the card is open with no
     standing answer.
   - The fold ignores `draft-edited` lines only while an unvoided answer stands (Undo, `not sent:`, `not_found` reopen
     the card and edits work again).
   - Before the first bubble, the send refuses unless `draftVersionOf(stored) === answered.draftVersion`; a mismatch is
     a durable `not sent: the draft changed` that reopens the card (nothing went, so no retry question arises).
   - The lock is never held across the bridge send.
3. **Readers of the old chain move to the fold.** `turn-refusal.ts` (compare `handEditedAt`), `packet-records.ts`
   (his text kept on a redraft), `style-samples.ts` (untouched agent bubbles from `agentDraft`/`bubblesByOwner`
   never count as his), `style-refresh.ts` (matches `draft-edited`), the inbox cache key (`ownerRequestsKeyOf` uses
   `cardVersion`), and the asker's event: a new `requestForOwner.draft_edited` event polled by `answer-poll.ts`.
   Index columns are unaffected (destination can't change). Schema inventory, fixtures and the rebuild data-changes
   note are updated; no conversion (fresh-install design; old chains stay valid).
4. **Open vs visible, one function.** `answerable` (open, may be acted on — Undo, deep links, answers) is separate from
   `visibleNow` with a reason (`pending`, `held`, `later{until}`, `waiting`, `deleted`, `unsafe`). One function feeds
   the chat page (and a person page: every visible draft across its networks), `read_matter` (+ `laterUntil` →
   "Back at <time>"), `read_matters` rows, `life-thread`, the inbox, pushes, the chat-list preview and the voice reads
   (`your-move`, `voice-owner-requests`). Several drafts on one matter each show (one per chat).
5. **Wire, pilot-safe in two steps.** PR A adds the full `RequestForOwner` beside today's `ChatPage.Draft`, keeps
   its flat fields and its blanking (`isFullCardRequired`, person page), and answers a hand edit with
   `changed: {state: "open"}` and the same ref so today's phone keeps the draft. PR B (the phone build that draws the
   full card) removes the flat fields and the blanking; it lands only with the client that reads them.
6. **No new send path or tool.** All sends are `answer_request_for_owner` with `cardVersion` on his token.
7. **Notification binding.** The notification persists the `cardVersion` it showed beside its bubble digest and its
   Send names that version (refused on any change, including unchanged words with changed metadata). On a hand edit
   the server removes the old notification (or re-pushes the new words) so the lock screen never shows stale words.
8. **One client send function.** Generalise `MessagingStore.answerSend` to a card ref: reach check on the draft's own
   `channel` (mail and a not-yet-loaded chat list skip the messaging reach check and keep Life's own reach check),
   never queued, edit-then-send as two calls with a clean `card_moved` between them, `activeDraft` keyed by ref so a
   send started anywhere shows progress everywhere.
9. **Components (iOS).**
   - `DraftView` (LifeUI, pure value inputs, extension-safe): header, Life's note / check line, bubbles or mail sheet,
     dashed until sent then solid, one delivery line, redraft state, and the **destination line always right above
     Send** (SHARED-RULES §1; person pages span networks). `context` decides only header and recent-strip. A
     words-only initializer serves draft-ready notifications that carry no card.
   - `DraftAnswerBar` (Life/Items): one state machine, Send to <name> / Later (one menu + picker) / I'll handle it,
     Edit chip, quick-edit chips, •••. Chat = all + composer edit; card = all; matter = Send / Later / I'll handle it /
     Edit; notification = system actions.
   - `DraftCard` (Life/Items) joins them with the store and the send function; `DraftBubbleRows`/`AskField` stay in Life.
   - Delete `ChatAgentDraft`, `DraftChangeSection`, the notification's hand-drawn bubbles, the duplicated Later menu;
     `DraftBlock` becomes `DraftView`.
10. **Look comes from the design lane.** SHARED-RULES §1/§6/§9 and groups 3, 4, 9; open words follow that lane.
11. **Home rows stay bare**; the home "card" is the card page a row opens.

## Lanes (owner: "stay in your lane")

- This lane owns: the draft data path (owner-requests, chat-page draft, visibility), `DraftBlock`/`DraftView`,
  `DraftChangeSection`, `ChatAgentDraft`, `DraftBubbleRows`, `DraftLandingPage`, `EarlierDraftRow`,
  `ChatPageSends`, `NotificationCardView`, draft catalog entries, and the draft section of `MatterFullScreenView` /
  `CardFullScreenView`.
- Nav builder (`t3/ios-nav-and-vertical-1`) owns RootView, CompactTabBar, TabbedPages, Motion and the non-draft parts
  of the matter and card pages; its groups 3 and 9 embed `DraftCard` instead of restyling a draft inline.
- Chat scrolling lane owns `ChatPage.swift`, `MessageRow`, `FileBubble`, `LinkCard`, `MessageTranslation`; this lane
  never edits `ChatPage.swift` and follows its row-height rule for draft height changes.
- #3415 (pills, answer-result.ts) is stalled; if revived, rebase on it.
- Shared docs (product.md, glossary.md): small, rebased edits.

## Milestones

- [ ] Plan council passes · U01
- [ ] Server: identity + send binding + visibility + full wire (PR A) · U02
- [ ] iOS: DraftView / DraftAnswerBar / DraftCard on chat, card, matter, notification (PR B) · U03
- [ ] Gates, catalog, glossary, product.md, E2E updated with the PRs · U04
- [ ] Proof on iPhone 18 + Duo sims, live data, review, merge · U05

## Checks that would expose a wrong result

- Race, cross-process: an edit from a second process between the answer's version check and append → refused or
  serialized; never sends unseen words.
- After Undo, after `not sent:` and after `not_found`: edit, then Send → the new words go.
- Answer then (refused) edit → the answered words go; `draftVersion` mismatch at send → `not sent`, card reopens.
- A card with an `ends: "matter"` option: edit then Send succeeds (draft-only digest at send).
- Destination change in an edit → refused.
- Stale surfaces: answer with the pre-edit `cardVersion` from chat page, matter, inbox and a notification (including
  unchanged words, changed mention) → `card_moved`, nothing sent.
- Identity: after a hand edit every read returns the same id and `cardVersion`; today's phone build keeps showing the
  draft (decoded against the PR A wire).
- Style: partial multi-bubble edit → untouched agent bubbles never become his samples; style refresh triggers.
- Turn refusal: an agent turn started before his edit is refused its redraft.
- Visibility parity across every reader for pending / held / later / waiting / deleted; two drafts on one matter.
- iOS: send from matter page and card page on cold launch (Messaging never opened), mail draft send, person page with
  two networks shows the destination; E2E MS11 plus edit-on-matter → chat page shows it → Send from chat page.
- Visual: the same draft on chat, card and matter pages, iPhone 18 and Duo, light and dark.

## Next safe action

Run the planning council on this revision; nothing is built until all three pass.
