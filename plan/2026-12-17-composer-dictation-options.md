# Three Composer Dictation Options [IMPLEMENTING]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/composer-dictation-options
Work-Outcome: Owner can pick Apple on-device (no streaming), Mac Parakeet Ultra (streaming with full voice-pipeline priority), or Remote Microsoft MAI via OpenRouter (bounded chunked streaming), with left-to-right word reveal animation and crash-safe on-disk audio recovery until transcription lands.

## Goal

Support three explicit `phone.dictation` choices in Settings → General → Dictation for in-app composer dictation, plus crash-safe audio recovery so a dictation is never lost on error:

1. **Apple on-device (`apple`, default)** — iOS native `SpeechAnalyzer`, **no streaming**:
   - Records 16 kHz mono PCM (persisted progressively to a crash-safe recovery journal), transcribes once on stop; no preview loop; no audio leaves the iPhone.
2. **Mac (`host`)** — Mac Parakeet Ultra, **streaming with full voice-pipeline priority**:
   - Dedicated `POST /dictate` endpoint on `apps/voice-identity` (loopback-only from `voice-server`, `redirect: "error"`):
     - **Streaming previews** (`X-Preview: 1`): runs **Parakeet Ultra only** (skips Nemotron diarization and VoxLingua107).
     - **Finals**: runs **Parakeet Ultra** + single-pass clip-level **VoxLingua107** (up to 30 s voiced slice, no Nemotron diarization) so unsupported languages (`th`, `ja`, `und`) are still rejected without short `< 1 s` turns (`language: null`) ever vetoing a valid multi-sentence recording.
   - **Full pipeline priority (deadlock-free)**:
     - `POST /dictate` executes directly on its HTTP handler thread (NOT in the single background `worker(models)` queue), guarded by `interactive_active` + `interactive_cond` (in `try ... finally` so exceptions/disconnects always release) and an exclusive `parakeet_lock`.
     - Background `worker(models)` (`/transcribe` and `/embed-ranges`) calls `wait_for_interactive_clear()` before starting, before Nemotron, before each VoxLingua turn, before each Parakeet chunk, and before each MECT-B2 embedding clip.
     - Background Parakeet decoding in `app.py` uses an explicit Python slice loop (`SLICE_SECONDS = 30.0`, `OVERLAP_SECONDS = 2.0`, stride `28.0 s`) instead of delegating a whole block to one `model.generate()` call: before each slice it calls `wait_for_interactive_clear()`, acquires `parakeet_lock` for that single 30 s slice, releases `parakeet_lock`, offsets token timestamps by `slice_start`, and stitches across the 2 s overlap at the midpoint (`slice_start + 1.0 s`, keeping prior tokens `< midpoint` and next-slice tokens `>= midpoint` so words are neither duplicated nor dropped and timestamps stay monotonic). Thus `/dictate` acquires the GPU within ~0.3–0.5 s even mid-block.
     - `voice-server` holds an in-memory `dictationPriority` lease during any composer dictation call + 3 s tail so `jobs.ts` and `excerpts.ts` defer new background `/transcribe` and `/embed-ranges` dispatches between streaming ticks.
   - Streaming cadence (~600 ms) sends accumulated Ogg Opus audio (encoded from the live recording) so earlier words never truncate at 6 s.
3. **Remote (`remote`)** — OpenRouter `microsoft/mai-transcribe-2.5` (Azure only, `zdr: true`, `data_collection: "deny"`, `redirect: "error"`), **bounded chunked streaming**:
   - Dedicated `POST /dictation/composer/remote` route on `apps/voice-server` (device token only, `Cache-Control: no-store`, shares `maiSlots` with `priority: "interactive"` via a dedicated composer authorization branch in `jobs.ts`).
   - **Bounded preview billing**: instead of re-sending growing prefixes ($O(N^2)$ billing), streaming previews send **non-overlapping incremental ~2.5 s Ogg Opus chunks** (`X-Preview: 1`, capped at 40 preview chunks / run) and append their words to `liveWords`. Total preview cost for a 60 s dictation is ~1× audio duration (~$0.0017), plus 1× on final stop (`diarize: false` for fast single-speaker transcription).
   - **Retry cache**: `oncePerRecording` caches only **successful non-empty** final `{ text }` answers for 10 min; previews are never cached, and failed/empty responses are never cached so Try again actually re-runs. Ambiguous possibly-billed `unknown` responses return `502` (`transcription_failed`) so the user can explicitly tap Try again (never automatic silent retry).
   - **Host grant**: Authorized exclusively by `LIFE_REMOTE_DICTATION_GRANTED=1` + `OPENROUTER_API_KEY` passed by `serverEnvOf` only when `settings.phone.dictation === "remote"` (and stripped from `server.env`), even on a host without local speech capability (`capable === false`, `transcriber === "local"`). Never widens `LIFE_CLOUD_SPEECH_SCOPE` for Pendant recordings.
   - **Ordinary (non-composer) fields**: Remain on `POST /dictation/transcript` (configured host/Pendant routing) when `phone.dictation` is `host` or `remote` — never expanding ordinary fields' cloud access beyond `voice.transcriber`.
4. **Left-to-right word reveal animation** (for both streaming modes):
   - Restore `LiveWord`, `LiveWordsText`, `WordFade` (`TextRenderer`), `SpokenWord`, and `FramesUntil` (without ElevenLabs/WebSocket) so streaming words merge stably (no flicker on revised partials) and sweep in glyph-by-glyph from left to right in `AskComposer`; plain text under Reduce Motion.
5. **Crash-safe on-disk audio recovery (never lose audio until transcription lands)**:
   - **Progressive PCM journal**: During capture, write 16 kHz mono Int16 PCM progressively to `Application Support/lifelog/dictation-recovery/<uuid>.pcm` (excluded from iCloud backup) alongside atomic `<uuid>.json` metadata (`id`, `mode`, `target`, `pairingScope`, `createdAt`). Raw PCM is crash-safe (no trailer required) and works across all 3 destinations (Apple reads PCM directly; Mac/Remote encode PCM → Ogg Opus on demand).
   - **Retention**: Keep the recovery entry across navigation (`onDisappear`), routing/mode changes, audio interruptions, failed close, failed transcription (`notWritten`, `notReached`, `localUnavailable`, 5xx, empty result), app kill/relaunch, and subsequent recordings (per-recording UUID).
   - **Deletion**: Delete a recovery entry ONLY after `land(...)` confirms actual insertion into the destination draft (`land` returns `Bool`, and if `keptCaret` was cleared it appends safely or retains recovery instead of dropping text) OR the user explicitly taps Cancel / Discard.
   - **No silent cross-destination upload**: On relaunch or after a mode/pairing change, a recovered recording is surfaced in the composer's `ProblemLine` with **Try again** and **Discard**, and is NEVER automatically uploaded to a newly selected destination without the user's explicit tap.

## Affected Callers & Contracts

- **Settings & Host (`apps/server`)**:
  - `apps/server/src/core/settings.ts`: `phone.dictation: z.enum(["apple", "host", "remote"]).optional()`
  - `apps/server/src/wire/settings/setting-rows.json`: 3 choices (`Apple on-device` / `Mac` / `Remote (MAI)`), `rules: ["typed", "leaves"]`, updated copy
  - `apps/server/src/wire/settings/setting-definitions.ts`: setting-specific narrowing order for `phone.dictation` (`apple < host < remote`, `null` → `apple` = rank 0) so narrowing or resetting to `apple`/`null` never requires `confirm`, while widening (`apple→host`, `apple→remote`, `host→remote`) requires `confirm`
  - `apps/server/src/host/settings/settings-gate.ts`: require `OPENROUTER_API_KEY` when setting `phone.dictation` to `"remote"`; restart voice server in `syncVoiceAfterSettings` when `phone.dictation` changes
  - `apps/server/src/host/processes/voice.ts`: extend `VoiceInputs` with `phoneDictation`, extend `canRunVoiceServerOf` (and its status/launch callers) to allow voice server launch when `v.phoneDictation === "remote" && Boolean(v.openRouterKey)` even with `capable === false`, `transcriber === "local"`, and no existing DB; pass `LIFE_REMOTE_DICTATION_GRANTED: "1"` and `OPENROUTER_API_KEY` in `serverEnvOf` when `phoneDictation === "remote"` (stripped from `server.env`) without setting `LIFE_CLOUD_SPEECH_SCOPE`
- **Voice Identity (`apps/voice-identity`)**:
  - `apps/voice-identity/app.py`: `POST /dictate` on HTTP handler thread with `interactive_active` + `interactive_cond` + `parakeet_lock`, `X-Preview: 1` (Parakeet-only) vs final (Parakeet + clip-level VoxLingua), `PARAKEET_CHUNK_SECONDS = 30` with per-chunk lock + yield, and stage-boundary `wait_for_interactive_clear()` in `transcribe()` and `/embed-ranges`
- **Voice Server (`apps/voice-server`)**:
  - `apps/voice-server/src/transcribe/config.ts`, `services.ts`: add `LIFE_REMOTE_DICTATION_GRANTED`
  - `apps/voice-server/src/transcribe/speech-service.ts`: add `transcribeComposerFast` (`POST /dictate`, loopback-only, `redirect: "error"`), `dictationPriority` lease (in-flight + 3 s tail), and `remoteDictationDisallowed(config)`
  - `apps/voice-server/src/transcribe/mai.ts`: add `transcribeComposerRemote` (`diarize: false`, `provider: { only: ["azure"], zdr: true, data_collection: "deny" }`, `redirect: "error"`, checked against `remoteDictationDisallowed`)
  - `apps/voice-server/src/transcribe/jobs.ts`, `naming/excerpts.ts`: add separate composer MAI slot helper sharing `maiSlots` with `priority: "interactive"` (using `remoteDictationDisallowed`), and defer background `/transcribe` / `/embed-ranges` while `dictationPriority.isActive()`
  - `apps/voice-server/src/transcribe/field-dictation.ts`, `routes/field-dictation.ts`, `app.ts`, `openapi.json`: update `/dictation/composer` (uses `transcribeComposerFast` + `dictationPriority`, caches only non-empty successes), add `POST /dictation/composer/remote` (supports `X-Preview: 1`, no preview caching)
- **iOS (`apps/ios`)**:
  - `LifeWire`: `PhoneSettingValues.Dictation` adds `.remote = "remote"`
  - `Kit/Sources/FieldDictation/`:
    - `PhoneDictationMode`: add `.remote = "remote"`, pairing-scoped consent for both `.pairedHost` and `.remote`, explicit revocation when switching `remote → host` or `remote/host → apple` (preventing stale `read_settings` from restoring `remote`)
    - `LiveWord.swift`: `LiveWord`, `merged`, `opacity`, `settledAt`
    - `DictationRecoveryStore.swift`: progressive PCM journal + atomic metadata, list/load/delete, encode PCM→Ogg on demand
    - `Dictation.swift`: disable previews on `.appleOnDevice`; accumulated preview streaming (~600 ms) on `.pairedHost`; incremental chunk streaming (~2.5 s chunks, capped) on `.remote`; cover `.composerRemote` in every composer guard; retain recovery file until `land` confirms insertion or explicit `cancel()`
  - `Kit/Sources/AudioPipeline/DictationRecording.swift`: expose accumulated Ogg snapshot (for `host`), incremental new-packets Ogg chunk (for `remote`), and progressive PCM journal writer
  - `Kit/Sources/ServerAPI/ServerClient+Dictation.swift`: add `.composerRemote` (`POST /dictation/composer/remote`) and optional `isPreview` header (`X-Preview: 1`)
  - `Life/Dictation/` & `Life/Field/AskComposer.swift`: route `.remote` composer to `.composerRemote` (ordinary `.field` stays on `.field`); restore `LiveWordsText` (`WordFade`, `SpokenWord`, `FramesUntil`); surface recovered recordings on relaunch/failure with Try again + Discard; `Dictating` preserves unfinished recovery files on `onDisappear` / `routingKey` changes
- **Docs & Fixtures**:
  - `SECURITY.md`, `docs/voice/SECURITY.md`, `docs/voice/processing.md`, `docs/glossary.md`, `apps/voice-server/AGENTS.md`, `fixtures/wire/life/read_settings.json`, `fixtures/design/read_settings.json`

## Verification & Checks

- **Python (`apps/voice-identity`)**: `pytest` proving `/dictate` skips Nemotron, `X-Preview: 1` skips VoxLingua, final clip-level VoxLingua rejects unsupported languages without short-turn vetoes, `/dictate` runs between slices of an active multi-slice background `/transcribe` without deadlocking, and overlap stitching preserves word continuity and monotonic timestamps across slice boundaries. Plus live latency measurement under active background load including a 67 s recording.
- **Voice server (`apps/voice-server`)**: tests proving `/dictation/composer` uses `/dictate` + priority lease, retry cache never caches failures/empty/previews, `/dictation/composer/remote` enforces `LIFE_REMOTE_DICTATION_GRANTED` independently of `LIFE_CLOUD_SPEECH_SCOPE`, shares `maiSlots` at interactive priority, and `openapi.json` + wire fixtures pass.
- **Host server (`apps/server`)**: tests proving `phone.dictation` 3-way validation, `typed` + `leaves` narrowing (`remote→host`, `remote→apple`, `null` need no confirm; widening needs confirm), OpenRouter key prerequisite for `remote`, `canRunVoiceServerOf` + `VOICE_LAUNCHES.server` launch eligibility with `phoneDictation: "remote"` on a fresh host (`capable: false`, `transcriber: "local"`, no DB) with `LIFE_REMOTE_DICTATION_GRANTED: "1"` and `LIFE_CLOUD_SPEECH_SCOPE: undefined`, and voice start/restart on change.
- **iOS (`apps/ios/Kit` + app build)**: Swift tests proving `PhoneDictationMode` consent & revocation (`remote→host`, `remote→apple`, stale reads, pairing swap via `PhoneSettings`), `DictationRecoveryStore` crash/restart/navigation/failed-insertion/mode-change/explicit-discard recovery, `.appleOnDevice` no-streaming, `.pairedHost` accumulated streaming, `.remote` bounded incremental chunk streaming, `.composerRemote` empty-result/send guards, and `LiveWord` + `AskComposer` animation (revised partials, long text, Reduce Motion).
- **Root gate**: `bun run check` (Swift build/lint, scrub, what-leaves, settings-complete, openapi).

## Milestones

- [x] Plan review · M1
- [x] Voice identity Parakeet fast path & full priority · M2
- [x] Voice server priority lease & remote MAI route · M3
- [x] Host settings, gating & voice env wiring · M4
- [x] iOS 3-mode dictation, streaming, animation & crash-safe recovery · M5
- [ ] Docs, fixtures, full checks & independent PR review · M6
