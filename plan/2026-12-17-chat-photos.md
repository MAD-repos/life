# Show each send once and reopen Photos [DONE]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/fix-chat-photos

A message can reach an open chat before the card reference that replaces its
temporary bubble. A subsequent cursor read skips that message. Re-read the
newest page on draft changes and confirmation, including merged chats. Keep
that refresh pending if superseded. Preserve cursor paging on ordinary arrivals.
Use exact card identity, never words or time. No changes to sending or retries.
Give the chat's open link an opaque background so translations scroll clear of it.

The Photos failure occurs in the system picker before import. Its cause on the
device is unconfirmed. Replace the shared modal's always-empty selection and
changing limits with a fresh, session-scoped inline Photos picker in the existing
door, using a fixed limit, explicit Add and Cancel, and an independent Files
option if the Photos service cannot load. Preserve ordered picks, the ten-file
limit, pairing and composer checks. Request no library permission. Surface
selected items that fail to load. Reopening must start a fresh selection.

## Milestones

- [x] Trace duplicate Instagram bubbles, overlapping header and Photos failure
- [x] Fix both screenshots in a separate PR with regression checks
- [x] Verify local source checks and correct the catalog build and lint failures

Check the arrival-before-tag race, identical distinct messages, cursor-only
arrivals, overlapping reads, and stale selections or cancelled imports. Verify
source rules and run Apple checks on hosted CI. Separate device proof from tests.

Cover the typed success branch in MessagingStore.answerSend explicitly. Trigger
a newest-page read for a confirmed send even if no draft event arrives. A reread
after dropped events also refreshes held metadata. Use a merged-chat fixture
where an untagged message arrives before success, then verify the temporary
bubble disappears and the canonical message remains, including no draft event.
Drive the same card-counting code as the real view.

Exercise the actual header background with translated text under it in a
hosted render check. Cover the picker lifecycle including Add, Cancel, reopen,
partial import failures and reaching Files without a functioning Photos service.
Check that stale callbacks cannot close the next sheet or attach to another chat.
Keep unverified physical-device behavior explicit.

The app now refreshes confirmed cards independently of the visible chat footer.
Photos owns its selection per presentation. Files remains available outside the
picker. Partial results require a choice. The first hosted build also found a
stale catalog closure and lint overages after the composer change. The caller
and source organization were corrected together. SwiftLint, source checks and
the design gates passed locally. Hosted builds and device results remain separate.

Review caught a second confirmation in the embedded picker. Deliver ordered
selections continuously to the sheet's Add button and test attaching one sample
photo in one step. Report excess Files selections before attempting an import.
