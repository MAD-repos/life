# Restore the Mac field dictation pipeline [DONE]

Created: 2026-12-13
Updated: 2026-12-13
Branch: t3/restore-mac-dictation
Thread: d9dfe1eb-e957-4abc-8ec5-ae0cd7ffeb96
Worktree: t3-f95c0eec-d2f1c781749d4c2d

## Objective

Every phone field sends its completed recording to the paired computer. No realtime token or direct provider connection. With local speech enabled, no provider credits or external audio are needed.

## Current state

Implementation and local routing proof complete. Independent code review and merge tracked in the PR.

## Decisions

D01 · 2026-12-13 · Owner requested Mac transcription and removal of cloud live transcription. The actual provider is ElevenLabs. OpenRouter has no role here. Preserve unrelated AI, pendant and chat voice note choices.
D02 · 2026-12-13 · Agent uses the existing after-stop waveform and caret insertion across all fields. No new streaming protocol. Keep quiet ranges, interruption, cancel, typed Undo, pairing fences, timeout, retry and Send intent. No live partials to undo.
D03 · 2026-12-13 · Owner clarification supersedes the earlier request for threshold routing in the composer. Parakeet Ultra alone for the Life prompt. No cloud fallback. Do not change pendant transcription, chat voice notes or shared language settings. Keep other fields’ post-recording routing.
D04 · 2026-12-13 · Agent separates composer requests by path so even an old server refuses them instead of paying for a transcription. Reuse authentication, validation, local speech and retry handling. Return no text for unsupported or unidentified languages. Do not send existing draft text on empty composer results. Use Life's existing six local languages. Check mixed input, missing speech, cloud modes, cache separation and send cancellation.
History · 2026-12-13 · Agent after Opus review preserves existing after-stop routing and removes only realtime capability, its setting and UI. Local mode with the Mac speech service sends no audio to Scribe. Other configurations retain language routing and Windows support. Existing clients default to Mac when the field is omitted. Keep the old database column inert.
History · 2026-12-13 · Rejected forcing local recognition on every host because that breaks Thai routing and Windows.

D05 · 2026-12-13 · Owner requested removal of the worker logger test file that took 7.6 seconds. Removed its slow, flaky and cancellation scenarios, their fixture branches and discovery entries instead of splitting the file. No gate timing or runtime changes.

## Open questions

None. The owner resolved the review question for the composer.

## Milestones

- [x] M1 Trace dictation · D01
- [x] M2 Review plan with Opus · D02 D03
- [x] M3 Retire live dictation and test · D02 D03
- [x] M4 Isolate Parakeet composer recognition · D03 D04
- [x] M5 Verify composer routing · D01

## Outcome

Composer tests cover all six local languages, mixed and unidentified turns, unavailable or remote helpers and separation from paid results. Route and settings tests cover refusal of realtime tokens, stale preferences, local speech and duplicate requests. Updated the Swift recording lifecycle, settings fixtures, API contract and privacy docs. Synthetic English and French spoken through the new route and installed Mac service returned the exact sentences. Thai returned empty text. No provider calls. The new phone requires the new server. Existing phone binaries do not gain the dedicated path until updated. Physical phone testing and installation are separate from repository delivery.

## Debt plan

Size: medium
Risk: strict (audio privacy, settings and phone contract)
Signed: codex/gpt-6.3-astra (effort: medium), thread: Restore Mac Dictation Pipeline (d9dfe1eb-e957-4abc-8ec5-ae0cd7ffeb96)
Inventory: rg -i 'liveWords|live.words|dictationHeard|fieldDictation|fetchRealtimeToken|onSamples' apps packages scripts fixtures docs SECURITY.md. apps/ios/Life/Dictation/DictationCapture.swift:76, Life/Sync/SyncStore.swift:440, Kit/Sources/FieldDictation/Dictation.swift:8 and LiveWords.swift:35, ServerClient+Switches.swift:33, AskComposer.swift:68. apps/voice-server/src/routes/live-words.ts:11, transcribe/field-dictation.ts:76, speech-service.ts:196, store/switches.ts:50, apps/server/src/host/processes/voice.ts:145 and wire/settings/setting-definitions.ts:100, packages/voice-db/src/schema/processing-switches.ts:24.
Shape: the composer targets a dedicated local endpoint. Other fields retain the existing batch endpoint. Both reuse the same recording and retry machinery.
State: none. Keep existing recording cache and quiet tracking.
Deletes: realtime socket, token, prefetch, sample forwarding, partial rendering, instant setting, obsolete streaming tests replaced with local guarantees.
Behavior: D02 and D03. No live preview. Words arrive after recording stops. Unsupported composer speech adds nothing.
Also check ListeningLine, Dictating, DictationField, CatalogMetadata, Metrics, settings-gate tests, setting rows, behaviour baseline, settings-complete, glossary and Voice processing and security docs.
Net lines: expected +320 / −1650
Regression case: mac-only-field-dictation
