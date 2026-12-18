# One draft, everywhere [REVIEWING]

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

## Decisions

1. **Identity: one id for the draft's life.** Hand edits and agent revisions/redrafts append a `draft-edited` line
   `{id, draft, by: owner|asker, changed, at}` on the same `dec_` id; the fold takes the newest. `replacedBy` stays
   only for contests and merges. `cardVersion` needs no change (it already hashes the draft), so it is the draft's
   version. `pushId`, matter link, hold and `since` stay on the one id. The asker is told of a hand edit by an event,
   as today. Client `latestRef` stitching is deleted.
   *Why:* "the same draft" must be literally one object, or every surface keeps re-implementing the chain.
2. **Send binding first (the new race).** With in-place edits, an edit landing between the version check and the
   `answered` append could send unseen text. So: the `answered` line records the named `cardVersion`; the fold ignores
   `draft-edited` lines after the first answer; the send refuses unless `cardVersionOf(stored) === answered.cardVersion`;
   edits (owner and agent) and answers for one ref run under one cross-process lock (`oneAtATimeAcross`).
   Lands in the same PR as decision 1, never after it.
3. **One visibility rule.** One server function decides "the open, visible draft(s) for this chat / this matter"
   (delivery, contest, hold, Later, deletion). Chat page, matter, inbox, push and chat-list preview all use it, so
   surfaces can't disagree. Later hides the draft on every surface until its time; the matter page shows one line
   "Back at <time>" in its place.
4. **One wire shape.** Every read that carries a draft carries the full `RequestForOwner` (with `cardVersion`).
   `read_messaging_chat_page.draft` embeds it; `isFullCardRequired` and the person-page blanking are deleted (the
   destination line comes from the draft's `chat`, which pins it). `ChatPage.Draft` keeps only chat-specific extras
   (`notSent`, `remainderOf`) or goes.
5. **No new send path or tool.** Every surface sends through `answer_request_for_owner` with `cardVersion` on his
   token (acts-and-sends.md forbids another). The notification keeps its bubble-digest check.
6. **One client send function.** All in-app surfaces send through one function (today's `MessagingStore.answerSend`
   generalised to a card ref): reach check, never queued, one-tap edit-then-send, `activeDraft` keyed by card ref so a
   send started on one surface shows progress on all.
7. **Components (iOS).**
   - `DraftView` (LifeUI, pure, linkable by the notification extension): who/where header, Life's note / check line,
     bubbles or mail sheet, dashed-until-sent then solid in place, one delivery line (Sending N of M → ✓ Sent →
     partly sent / may have gone), redraft state. `context: .chat | .card | .matter | .notification` only decides
     what shows (chat page hides header + recent strip; matter hides the recent strip).
   - `DraftAnswerBar` (Life/Items): one state machine (tapped/busy/blocked/failure), Send to <name> / Later (one Later
     menu + picker) / I'll handle it, Edit chip, quick-edit chips, ••• extras. Capabilities per context: chat = all +
     composer edit; card = all; matter = Send / Later / I'll handle it / Edit; notification = system actions only.
   - `DraftCard` (Life/Items): joins them with the store and the one send function.
   - Delete `ChatAgentDraft` (+`SentMark`), `DraftChangeSection`, the notification's hand-drawn fallback bubbles, the
     duplicated Later menu in `AskActionsSection`; `DraftBlock` becomes `DraftView`.
   - Edit everywhere is a hand edit of the one draft: in the composer on the chat page, in the bottom field on card and
     matter (both already `AskField` + `DraftBubbleRows` + the shared `ThreadRequests` edit session).
8. **Look comes from the design lane, not from here.** The binding spec is the UX pass's
   `SHARED-RULES.md` §1 (one send block), §6 (one "Ask Life to change this draft…" field) and §9 (Duo landscape:
   words and Send in one pane), plus the redrawn groups 3, 4 and 9. Open words (label text, Undo after send) follow
   that lane's council; `DraftAnswerBar` supports the states either way.
9. **Home thread rows stay bare** (owner's call 1); the home "card" is the card page a row opens.
10. **Stored format:** a new line kind in `requests-for-owner.jsonl`. Fresh-install design; nothing to convert —
    existing `replacedBy` chains remain valid withdrawn cards. A pilot release is being cut today: each PR lands
    complete and self-consistent (server PR keeps today's iOS working).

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

- **Race test (server):** an edit committed between the answer's version check and its append → nothing is sent, the
  answer is refused; and an edit after the answer is ignored by the send.
- **Stale surface test:** answer with the pre-edit `cardVersion` from each read (chat page, matter, inbox/push) →
  `card_moved`, nothing sent.
- **Identity test:** hand edit and agent revision keep the id; `read_matter`, `read_messaging_chat_page`,
  `read_pending_owner_requests`, `read_life_conversation` all return the same id and `cardVersion` after it.
- **Visibility parity test:** for held / contested / Later / delivered / deleted drafts, every read agrees.
- **Cross-process lock test:** agent revision and owner answer from two processes serialize.
- **iOS:** Kit tests for the generalised send state; catalog samples per context; E2E MS11 (send in place) plus a new
  flow: edit on matter page → chat page shows the edit → send from chat page sends the edited words (synthetic data).
- **Visual proof:** captures of the same draft on chat, card and matter pages, iPhone 18 and Duo, light and dark.

## Next safe action

Run the planning council on this revision; nothing is built until all three pass.
