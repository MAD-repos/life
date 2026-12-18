# One draft, everywhere [IMPLEMENTING]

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

## Decisions (rev 3, after council rounds 1 and 2)

1. **Identity: his edits stay on one id; agent redrafts stay replacements.** His hand edit appends `draft-edited`
   `{id, draft, at, bubblesByOwner}` on the same `dec_` id. The fold applies edit lines in file order and exposes
   `draft`, `agentDraft` (the words as Life last wrote them), `handEditedAt` (newest edit), `changed: ["edit:hand"]`
   and cumulative `bubblesByOwner` (measured against `agentDraft`; a bubble reverted to Life's words counts as Life's).
   Folding `draft-edited` clears an outstanding `revision` and display `notSent` (a later `revises` against his edited
   card is refused); a still-pending card gets a silent `delivered` line so it is never pushed with his own words; an
   edit ends a Later. Agent `revises` and redrafts keep `withdrawn{replacedBy}`; clients follow `replacedBy` only for
   those. The edit writer refuses a destination change (`channel`, `chat`, `to`, reply target).
2. **One lock, short.** One cross-process lock file (`oneAtATimeAcross`, `owner-requests.lock`), taken in the shared
   `memory/owner-requests/` paths (so connector, CLI and sign-in all go through it), held for read → check → append
   only, never across a bridge send. Inside it:
   - answer: re-read the card, recompute `cardVersion`, refuse unless it equals the named version, append `answered`
     stamped with `draftVersion` (draft-only digest);
   - hand edit: re-read, refuse unless open, no standing answer, no `send-started`, and the named `cardVersion` matches;
   - every writer that withdraws or replaces a card (`appendWithdrawals`, `mergeWithdrawalsOf`, `askRevision`):
     re-read its predecessors and refuse (stale, agent re-reads) if any changed since the agent's read, including a
     hand edit after the turn started;
   - send: just before appending `send-started`, re-read and refuse unless the answer still stands and
     `draftVersionOf(stored) === answered.draftVersion`; otherwise a durable `not sent: the draft changed` reopens the
     card. Undo and edits refuse once `send-started` stands.
   - The in-process in-flight sharing (`answer-result.ts:734-774`) keys on `cardVersion` as well, so two edits from
     different versions never share one success.
3. **Readers of the old chain move to the fold.** `turn-refusal.ts` (newest `handEditedAt` vs turn start),
   `packet-records.ts`, `style-samples.ts` (`agentDraft`/`bubblesByOwner`), `style-refresh.ts` (matches
   `draft-edited`), the inbox cache key (`cardVersion`), `chat-changes.ts` `movedAtOf` and `cardsStampOf` (include
   `handEditedAt`, so open chat pages and the chat list update live), and the asker's event
   `requestForOwner.draft_edited` (`eventId` `${id}.draft_edited@${at}`, own asker only) polled by `answer-poll.ts`.
   `memory.md`'s writer table, the schema inventory, fixtures and the data-changes note list the new kind. No
   conversion (old chains stay valid withdrawn cards).
4. **Open vs visible, one function.** `answerable` (Undo, deep links, answers) is separate from `visibleNow` with a
   reason (`pending`, `held` — keeping `isVisibleWhileHeld`, `later{until}`, `waiting`, `deleted`, `unsafe`). It feeds
   the chat page, person pages (every visible draft across its networks), `read_matter` (adds optional `laterUntil`),
   matter rows (`openAgentQuestions`), `life-thread`, the inbox, pushes and the chat-list preview.
5. **Notification.** The notification stores the `cardVersion` it showed and its Send names it. Push `Seen` state
   tracks `cardVersion` per `pushId`. An edit made on the phone removes the delivered notification locally
   (`removeDeliveredNotifications`); otherwise the version refusal holds. Promise: a stale notification can never
   send; it may still show old words until opened.
6. **No new send path or tool.** All sends are `answer_request_for_owner` with `cardVersion` on his token.
7. **One client send function.** `MessagingStore.answerSend` generalised to a card ref: reach check on the draft's
   own `channel` (mail and a not-yet-loaded chat list keep Life's own reach check only), never queued, edit-then-send
   as two calls with a clean `card_moved` between them, `activeDraft` keyed by ref.
8. **Components (iOS).**
   - `DraftView` (LifeUI, pure value inputs, extension-safe): header, Life's note / check line, bubbles or mail sheet,
     dashed until sent then solid, one delivery line, redraft state, destination line always right above Send; a
     words-only initializer for draft-ready pushes without a card. `context` decides only header and recent strip.
   - `DraftAnswerBar` (Life/Items): one state machine, Send to <name> / Later / I'll handle it, Edit chip, quick-edit
     chips, •••. Chat = all + composer edit; card = all; matter = Send / Later / I'll handle it / Edit.
   - `DraftCard` (Life/Items) joins them with the store and send function. Chat page renders `drafts` (all of them on a
     person page); composer edit and redraft state key by card ref.
   - Delete `ChatAgentDraft`, `DraftChangeSection`, the notification's hand-drawn bubbles, the duplicated Later menu;
     `DraftBlock` becomes `DraftView`.
9. **Look comes from the design lane** (SHARED-RULES §1/§6/§9, groups 3, 4, 9). **Home rows stay bare.**
10. **Two PRs, each safe for a phone a release behind.**
    - **PR A (server, no behaviour change he sees):** the lock and its refusals, `draftVersion` on answers and the
      send-time re-read, the visibility function (keeping today's results for today's wire), the full card and a
      `drafts` array added beside today's `ChatPage.Draft` (flat fields and blanking kept), `laterUntil` added.
    - **PR B (server + iOS together):** in-place hand edits and their readers/events, notification version binding,
      `read_matter` filtering Later, the shared components, the chat page reading `drafts`, then removing the flat
      fields and blanking. A phone one build behind still works: a hand edit answers `kind: "edited"`, the same ref,
      the new `cardVersion` and `changed.state: "open"`, and its notification's word digest still refuses changed
      words (agents never edit in place, so words can't stay equal while the send changes).

## Rev 4 amendments (council round 3; these override decisions 2, 5, 10 where they differ)

A. **Lock placement and order.** Every `owner-requests.lock` caller is async (`oneAtATimeAcross`); never mix
   `withSyncLock` on that file. Order: `owner-requests.lock` outside, the agent-service db transaction inside; nothing
   holding the agent-service db waits on `owner-requests.lock`.
   - Agent submit: take the lock around the whole tail — re-read `agentQuestionsNow`, recompute `askContestOf`
     (re-runs `editReplacesOf`/`revisedOf`), then `claim(…write)`. Baseline is the submit's own first read; refuse
     (stale) if any card it replaces or merges now has `handEditedAt` or a changed `cardVersion`.
   - `askRevision`: lock + open check. `withdrawAnswer` (Undo): lock, re-check no `send-started` and the answer stands.
   - Gate `recordDelivered`: lock, re-read, skip if the card is no longer pending, has `handEditedAt`, or is not open.
B. **Send binds to its exact answer.** Under the lock before `send-started`: the standing answer must be the same
   `answered` line this send carries (its `at`/revision) with no `send-started` after it, and
   `draftVersionOf(stored) === answered.draftVersion`; then deliver the re-read stored draft, never the early copy.
   Any pre-send failure, refusal or timeout write happens only if that exact answer still stands; otherwise return
   stale without mutating the newer answer.
C. **Hand edit:** append a silent `delivered` whenever delivery state is not `delivered` (pending, held,
   visible-while-held); flush `unstoredVoidOf` first. An edited pending card can no longer be replaced by
   `editReplacesOf` (test it).
D. **In-flight sharing:** `saidOf` includes `cardVersion` for answers and edits; `repeatOf` checks it.
E. **Old clients can't approve an edited draft.** PR B clients send `shownVersion` (the `cardVersion` they drew)
   with every acting answer; the server refuses an acting answer without it on a card with `handEditedAt`
   (`card_moved`, "open to answer"). This covers old digest notifications, old generic notifications (mail, reply,
   file, reaction drafts) and old chat pages. Test removing then restoring a mention.
F. **Wire overlap:** PR B keeps legacy `draft` (flat fields + blanking) beside `drafts`; a small **PR C** removes it
   after phones have the PR B build.
G. **Push:** a `cardVersion` change triggers only a best-effort removal, never a new push; subject-level dedupe stays.
H. **`read_matter` keeps Later cards** with `laterUntil`; clients render "Back at <time>". No filtering.
I. `cardsStampOf` lives in `host/messaging/chat-draft-visibility.ts`. `memory.md` names `owner-requests.lock` and
   lists the edit, answer, send-started, Undo, withdrawal, submit and gate-delivery writers under it.
J. Extra checks: Undo → edit → Send again before the first send resumes (only the second goes, once); Undo while a
   send waits then Send (one send); gate delivery racing a hand edit; submit racing a hand edit (agent refused).

## Rev 5 amendments (council round 4; override rev 4 where they differ)

E'. **Replaces E (no `shownVersion`).** Old notifications are the only client that approves a card it re-read but
   never drew. So `read_pending_owner_requests(pushId:)` omits a card with `handEditedAt` unless the caller passes the
   PR B flag (`acceptsEdited: true`); an old notification then falls back to "Open to answer". Old in-app pages,
   `editThenSend`, CLI, sign-in and connector agents keep answering with the `cardVersion` they drew or read; nothing
   else changes. PR B's notification passes the flag and binds the `cardVersion` it showed (decision 5). Check: an old
   notification (no flag) for an edited mail, file, reply, reaction and mention-changed chat draft cannot send.
K. **Undo under the lock**, for `act === "send"`: refuse iff a send is in flight (`sendStarted && !send`) or a send
   finished and this is not the matching unsend (`send && unsent !== send.eventId`). Queued, unstarted sends can be
   undone; post-unsend Undo still reopens the card. Align `answer-undo.ts` guards.
L. **Edit returns what it committed.** The edit writer returns the committed snapshot and its `cardVersion` from
   inside the lock; the response never re-reads after release. Test: edit B commits between A's append and A's
   response → A's Send with A's version is refused.
M. **Answer identity.** `answered` stores `cardVersion`, `draftVersion` and a stable answer id (`answerRevisionOf` or
   a per-line id; never `at` alone). `saidOf`/`repeatOf` match on the stored `cardVersion`, so idempotent retries
   still match; edit in-flight sharing keys on `cardVersion`. A stale send throws `cardMoved` and writes nothing;
   `preemptChatOf` re-checks that the answer stands.
N. **Every withdrawal writer is under the lock** through a locked outer function calling an unlocked inner append
   (the lock is not re-entrant): agent `withdraw` (re-checks `handEditedAt` vs turn start inside the lock), `keep`,
   step-deleted withdrawals, `answered-himself`, `withdrawRequestsForDeletedSources`, `withdrawDraftsAnsweredInChat`,
   `preemptChatOf`. No network or model await under the lock (`resolveAskDraft`, `checkAgent`, `ownerMomentNow` stay
   before it). Add the agent-withdraw race to J.
O. The `draft-edited` line and its silent `delivered` go in one `appendJsonl`; `gateStatesOf` treats `handEditedAt`
   as silent.
P. `read-submitted-request-version.ts` moves into `memory/owner-requests/` so locked memory writers can recompute
   `cardVersion` without breaking `one-way.md`.
Decision 10 holds: a phone one build behind can still edit and send in-app; only its notifications fall back to
"Open to answer" for edited drafts.

## Rev 6 amendments (council round 5: Opus passed; Astra and Gemini reshape; override rev 5 where they differ)

E''. **Edited card on an old pushId read is an error, not an empty result.** Without `acceptsEdited: true`,
   `read_pending_owner_requests(pushId:)` answers a hand-edited card with a non-transient connector error
   (`edited_since_notified`), which `OwnerRequestNotification+Read` maps to `.failed`, never `.notFound`. Old
   notification Send therefore never acts (nothing sent), while taps still open the card: `LifeLinkRead`'s thread
   lookup and `DraftLandingPage`'s fallback find it. (A poisoned `cardVersion` was rejected: an old card page
   resolved by pushId would loop on `card_moved`.) Checks on the previous build: tap a draft-ready notification,
   tap the "Open to answer" replacement, background Send — opens / opens / refused.
   PR B: a notification whose extension stored no `cardVersion` (timeout, offline) refuses acting actions.
Q. **In-process guard no longer blocks Undo or edits during a queued send.** `oneAnswerAtATime` keys submitted
   requests on `(ref, said)` (identical retries still share), and `owner-requests.lock` serializes distinct
   answer / edit / Undo operations. `endCardSendInFlight` clears only its own answer id's entry.
Q'. **Undo clears in-flight sharing.** When Undo commits, it removes the withdrawn answer's in-flight sharing entry,
   and every entry's cleanup is conditional on entry identity, so A's late completion never deletes B's entry. Test,
   same process, first send suspended: Send A → Undo → Send B (same words, same version) → exactly one send, B's.
   The same eviction (`forgetInFlight(ref)`) runs on a hand edit; `.finally` deletes only `if (running.get(key) === entry)`.
T. Round 6 notes: `edited_since_notified` is a `Refused` with an owner-readable message ("This draft changed since its
   notification. Open it to answer.") and a separate code, thrown only when the pushId matches an open card (answered or
   withdrawn edited cards still return `[]`). An edit's `said` includes `cardVersion`. A hand edit keeps the card's
   `pushId`. `noteCardPartSent`/`endCardSendInFlight` take the answer id and reset on change. Await the newly async
   `recordDelivered` (gate.ts) and `withdrawAnswer` (answer-undo.ts) callers.
R. Locked writers do their slow reads first: `withdrawDraftsAnsweredInChat` reads `wrote`/`readHisMail` outside
   the lock and re-checks open/held inside; `cardVersion` is computed once per locked section. Callers of newly
   async writers await them (`delete-from-memory.ts`, `watch.ts`). Lock order written into `memory.md`:
   `deletion-confirm.lock` → `owner-requests.lock` → agent-service db.
S. A hand edit forgets cached taps for its ref (`forgetTaps`), so a retry never returns a pre-edit result.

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

- [x] Plan council passes · U01
- [x] PR A: lock, send binding, visibility, additive wire · U02 (#3544, 9dcb301f19)
- [x] PR B: in-place hand edits + shared components on chat, card, matter, notification · U03 (#3570, 9bc12c4c04)
- [x] Gates, catalog, glossary, product.md, memory.md, E2E updated with the PRs; every reader on `DRAFT_READERS` · U04 (t3/unified-draft-visibility)
- [x] Proof on iPhone 18 + Duo sims, review, merge · U05 (shots: data repo docs/design/reviews/2026-12-18-unified-draft/)

## Checks that would expose a wrong result

- Cross-process races (real second process): edit between an answer's check and append; agent replacement after its
  check but before its withdrawal while he edits; Undo + edit while a send waits for its turn → never sends unseen
  words, never loses his edit silently.
- Two identical partial edits from different versions → only one succeeds; edit-then-send from the stale one is refused.
- After Undo, after `not sent:`, after `not_found`: edit then Send sends the new words.
- One test produces `not sent: the draft changed` (the backstop is live, not dead code).
- `ends: "matter"` card: edit then Send succeeds.
- "Change something…" then hand edit → Send works at once; the late `revises` is refused.
- Destination change in an edit → refused. Pending card edited → never pushed.
- Stale surfaces (chat page, matter, inbox, notification) answer with pre-edit `cardVersion` → `card_moved`.
- Live update: edit on matter → open chat page and chat list change without reload.
- Style: repeated edits to different bubbles and a reverted bubble → untouched agent bubbles never become his samples.
- Turn refusal: a turn started before his newest edit is refused its redraft.
- Visibility parity across every reader for pending / held (incl. visible-while-held) / later / waiting / deleted;
  two drafts on one matter; person page with drafts on two networks.
- Phone one build behind against PR A and PR B wires: decodes, keeps the draft after an edit, notification refuses
  changed words.
- iOS: cold-launch send from matter and card pages, mail send, E2E MS11, edit on matter → Send from chat page.
- Visual: the same draft on chat, card and matter pages, iPhone 18 and Duo, light and dark.

## Next safe action

Run the planning council on this revision; nothing is built until all three pass.
