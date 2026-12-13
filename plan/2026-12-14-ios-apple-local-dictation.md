# iOS Apple On-Device Dictation Default [REVIEWING]

Created: 2026-12-14
Updated: 2026-12-14
Branch: t3/ios-local-dictation-default
Worktree: t3-c554d68d-6b5a00725f2a3b84
PRs: #3152

## Objective

Make Apple's built-in on-device Speech framework (`SpeechAnalyzer` + `SpeechTranscriber`, with on-device `DictationTranscriber` fallback for older devices/additional on-device locales) the default for Life iOS field dictation (Ask composer and all other text fields), returning final text on stop only. Add one user-configurable setting (`phone.dictation`) in Settings so the owner can choose the existing paired host transcription pipeline instead (`POST /dictation/composer` and `POST /dictation/transcript`).

## Decisions

D01 · 2026-12-14 · Follow T3's `t3-apple-speech` engine: use iOS `SpeechAnalyzer` + `SpeechTranscriber` (preset `.transcription`, no volatile/partial results) with `AssetInventory` on-device model management. When `SpeechTranscriber` is unavailable for the device or locale, fall back to Apple's on-device `DictationTranscriber` (preset `.longDictation`, no volatile/partial results). Never call `SFSpeechRecognizer`, never fall back to network speech recognition, and never send audio to the host under the Apple choice.
D02 · 2026-12-14 · Keep existing iOS dictation UI patterns (`AskComposer`, `DictationField`, waveform while listening, tap/hold/slide-up gestures, cancel X, spinner on stop). Capture 16 kHz mono Int16 PCM in RAM for Apple mode and Ogg Opus in RAM for Host mode via `DictationRecording`, preserving microphone permissions, Pendant quiet stretches (#802), `AudioSessionOwner` interruption handling, 10-minute cap, and cancellation.
D03 · 2026-12-14 · Expose one setting `phone.dictation` (`apple` default, `host` opt-in) through Life's standard `read_settings` / `change_setting` / `PhoneSettings` flow (section `general`, rule `typed`), cached locally in `UserDefaults` (`dictation.mode`) scoped to the active Life + Voice server pairing so fresh/offline phones and newly paired or older hosts always default to Apple on-device until that pairing explicitly opts into Host.
D04 · 2026-12-14 · Preserve Host choice's exact current behavior and privacy guarantees (`POST /dictation/composer` Parakeet-only, `POST /dictation/transcript` existing routing), and centralize destination routing in `FieldDictation` (`Dictation.route`) so both destinations, retries, mode switches, and re-pairing are unit-tested against the production switch. Scope stays on iOS field dictation; pendant transcription, chat voice notes, and server provider migration remain untouched.

## Milestones

- [x] M1 Add `phone.dictation` setting and LifeWire/PhoneSettings sync · D03
- [x] M2 Add RAM PCM capture and Apple on-device `SpeechAnalyzer` engine · D01 D02
- [x] M3 Wire iOS dictation mode routing, error states, and comprehensive unit tests · D01 D02 D04
- [ ] M4 Update privacy/behavior docs, run full check, independent review, and land · D04

## Regression case

Regression case: ios-apple-local-dictation
