# Reliable phone chat [DONE]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/fix-life-mobile-chat-ui

Keep tabs in their system-selected position from launch. Show outgoing turns immediately,
including images alone. Keep chat content or an actionable state visible offline.
Show provisional dictation on device where available. Only final words may enter the draft.
Preserve existing send approvals, transcription destination, history and retry semantics.

## Milestones

- [x] Audit the failed ask, blank chat, dictation preview, scrolling and Duo layout
- [x] Simplify the UI and fix each failure with regression coverage
- [x] Repair iPhone and Mac dictation with live previews and calmer motion
- [x] Enable Mac dictation for the owner and verify the setting
- [x] Verify the implementation and prepare it for review

The phone encoded empty words alongside a file, which the server rejects. Tab placement
started from an assumed bottom bar. The animated copy could hide the real message.
Check wire encoding, cold launch, outgoing visibility and cancellation on synthetic inputs.

Both composer routes now preview recent audio while recording. A final pass uses the
whole recording. Empty results cannot submit, and changing destination cancels the run.
Attachment-only requests omit words, and outgoing rows stay visible as they arrive.
The phone still takes its route from the paired setting. No app-wide default changed.

Focused checks covered the attachment boundary, voice route, view rules and Swift source.
Synthetic speech returned provisional and full words on the Mac. Apple builds and the
actual phone interaction are separate checks. Delivery follows independent review.
