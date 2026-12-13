# Mac-only field dictation [IMPLEMENTING]

Created: 2026-12-13
Updated: 2026-12-13
Branch: t3/restore-mac-dictation
Thread: d9dfe1eb-e957-4abc-8ec5-ae0cd7ffeb96
Worktree: t3-f95c0eec-d2f1c781749d4c2d

## Objective
Phone field dictation must use the Mac alone. Prove a stopped recording lands once, with no token, external audio or credit dependency, even under stale settings.

## Current state
Traced capture, stream, final upload and speech recognition. Opus requested a narrower change to preserve Thai and Windows. Retire the live path first.

## Decisions
D01 · 2026-12-13 · Owner requested Mac transcription and removal of cloud live transcription. The actual provider is ElevenLabs. OpenRouter has no role here. Preserve unrelated AI, pendant and chat voice note choices.
D02 · 2026-12-13 · Agent uses the existing after-stop waveform and caret insertion across all fields. No new streaming protocol. Keep quiet ranges, interruption, cancel, typed Undo, pairing fences, timeout, retry and Send intent. No live partials to undo.
D03 · 2026-12-13 · Agent after Opus review preserves existing after-stop routing and removes only realtime capability, its setting and UI. Local mode with the Mac speech service sends no audio to Scribe. Other configurations retain language routing and Windows support. Existing clients default to Mac when the field is omitted. Keep the old database column inert.
History · 2026-12-13 · Agent removes token issuance and paid final routing. Require configured loopback speech, fail closed with retryable 503 on missing service (including Windows or speakers off), busy, disabled or unavailable. Preserve invalid audio, silence, no-store, interactive priority, timings and ten-minute in-memory duplicate handling. Remove setting from active contracts. Leave historical SQLite column inert without a migration. Old clients default to mac on absent field and fall back on token failure. New clients ignore old switches. Ship server first. Already issued tokens on old phones may persist until expiry.

## Open questions
Owner clarification requested on language routing. Default to preserving the existing Mac pipeline.

## Milestones
- [x] M1 Trace dictation · D01
- [x] M2 Review plan with Opus · D02 D03
- [ ] M3 Retire live dictation and test · D02 D03
- [ ] M4 Review and land · D01

## Outcome
Pending. Verify no realtime token, stale instant setting ignored, local speech, retry and dedup. Test Swift capture lifecycle, caret, retry, cancellation and compatibility. Refresh contract fixtures, generated docs and privacy text. Check retirement, local gate, independent verdict and merge. Distinguish merged code from installed binaries and physical phone proof.

## Debt plan
Size: medium
Risk: strict (audio privacy, settings and phone contract)
Signed: codex/gpt-6.3-astra (effort: medium), thread: Restore Mac Dictation Pipeline (d9dfe1eb-e957-4abc-8ec5-ae0cd7ffeb96)
Inventory: rg -i 'liveWords|live.words|dictationHeard|fieldDictation|fetchRealtimeToken|onSamples' apps packages scripts fixtures docs SECURITY.md. apps/ios/Life/Dictation/DictationCapture.swift:76, Life/Sync/SyncStore.swift:440, Kit/Sources/FieldDictation/Dictation.swift:8 and LiveWords.swift:35, ServerClient+Switches.swift:33, AskComposer.swift:68. apps/voice-server/src/routes/live-words.ts:11, transcribe/field-dictation.ts:76, speech-service.ts:196, store/switches.ts:50, apps/server/src/host/processes/voice.ts:145 and wire/settings/setting-definitions.ts:100, packages/voice-db/src/schema/processing-switches.ts:24.
Shape: existing recording and dictationWords call the one field endpoint. Keep the Mac pipeline and its language controls unchanged.
State: none. Keep existing recording cache and quiet tracking.
Deletes: realtime socket, token, prefetch, sample forwarding, partial rendering, instant setting, obsolete streaming tests replaced with local guarantees.
Behavior: D02 and D03. No live preview. Words arrive after recording stops.
Also check ListeningLine, Dictating, DictationField, CatalogMetadata, Metrics, settings-gate tests, setting rows, behaviour baseline, settings-complete, glossary and Voice processing and security docs.
Net lines: expected +110 / −1350
Regression case: mac-only-field-dictation
