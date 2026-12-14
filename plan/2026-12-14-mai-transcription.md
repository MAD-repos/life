# Local speech and MAI transcription [ACTIVE]

Created: 2026-12-14
Updated: 2026-12-14
Branch: t3/close-overnight-life-work
Thread: 1341fb6b-bcbf-4f34-a72a-cc050cd2ee99
Worktree: t3-ed4ddd15-6782fd07d7dc983d
PRs: https://github.com/eric-edouard/life/pull/3166

## Objective

Keep Parakeet Ultra loaded. Use the existing six-language support list in setup and transcription. Replace the previous cloud transcription service with Microsoft MAI Transcribe 2.5 through OpenRouter for other languages. Preserve history, privacy choices, timing and speaker attribution.

## Decisions

D01. Owner approved the new audio recipient and provider change, without a personal language change. Never infer consent from a key alone. Keep explicit local-only mode, Apple dictation and the local composer. For capable computers keep all-local language selections local. Mixed selections use local speech first, routing identified nonlocal turns across languages to MAI. Keep short or unidentified speech local when undecidable, never reinterpret a geographic classifier as evidence for another language. Preserve the existing minimum judged duration. Avoid exporting local turns in mixed audio. Cloud-only setup on computers without local speech must clearly disclose whole audio. Require a configured OpenRouter key even with subscription model engines when cloud speech is chosen. Respect existing local-only installations. No change to the owner's settings or language list.

D02. Cloud sends use only OpenRouter audio transcriptions, pinned to Microsoft MAI on Azure with zero data retention requested. Preserve vocabulary, timestamps, spacing and speaker identities. Reject malformed, unsupported and oversize requests explicitly. Never retry a possibly billed send automatically. Confirmed preflight refusals can wait. Drop webhook and provider credit polling. Isolate historical parsing, prices, stored identifiers and immutable SQL from new provider choices. Do not rewrite history, backfill or migrate data. Keep unresolved older paid attempts visible and unsent. No provider fallback. Roll back before sending if checks fail. After new sends preserve the data and fix forward rather than replaying jobs.

D03. One reviewed change set for the coordinated host, voice and client contract. Use synthetic transports, local tests and prior benchmark evidence only. No paid calls, private audio, account changes, live installation or automatic updates in this change. Keep existing local records readable on upgrade. Any necessary migration requires owner approval before execution.

## Review amendments, 14 December

D01a. A new explicit typed cloud choice is the grant, separate from credentials. Use new switch values `hybrid` (six local languages, only identified nonlocal turns of at least one second routed) and `mai` (whole recording only for explicit cloud-only choice, including machines without speech). Setup must disclose the audio destination and scope before the tap, including Other. An old `speech` or `scribe` value, automatic startup, a missing helper, and a key alone grant nothing. Local processing remains available. No paid fallback on failure, no padding over adjacent speech or majority override. Do not allow a revoked or stale choice to broaden a pending send. Preserve local composer.

D02a. Use existing open text fields. Jobs record `mai` or `speech-mai` at paid dispatch, preserving local `speech` and previous provider records. New voice-note routes use `mai` or `mai-turns`. Preserve prior billing on older notes that lack timing without rebilling them. Keep submitted unknown sends failed as possibly charged after interruption. Release only unsent credit waits under authorized cloud operation, with normal claims and switches checked again. Do not use dates to guess providers.

D02b. Checked OpenRouter /api/v1/audio/transcriptions/models on Dec 14. Azure lists verbose JSON, word and segment timestamps, diarization and 1000 keyterms. /api/v1/endpoints/zdr lists the same MAI 2.5 Azure endpoint. Require provider.only azure, zdr true, deny collection and refuse redirects. No downgrade on error. Test locally with a fake endpoint. No paid trial.

## Milestones

- [x] M1 Routing and privacy · Confirm the contract and independent plan review.
- [x] M2 Replacement · Implement provider, language routing, setup, history and docs.
- [x] M3 Proof · Exercise routing, wire, billing, retries, setup and privacy. Run repository checks and identify remaining historical references.
- [ ] M4 Delivery · Independent focused review, merge and verify the published result.

## Outcome

D01 and D02 passed independent recheck at 7a60afd2b44a07a3b50ff2de7ef6882e65f3cd7f after the consent and recovery amendments. Test packet containment at both edges. The host passes both the key and the exact authorized scope. The switch must match at dispatch, including after an asynchronous audio read. Jobs retain the admission day for reporting and expose the actual send instant for MAI pricing.

Implementation and the branch check passed, including the phone build, Mac tests, packet containment and consent changes. Existing benchmark output replayed offline with matching text, timestamps and speakers. The synthetic Ogg cut decoded locally. Live MAI Ogg acceptance is unverified. No external transcription, account change or installation.

The tracked tree has no old provider API destinations. Three historical SQL migration filenames retain the former model name between underscores. A case-insensitive scan found the vendor in 36 files, the former model in 74 and either in 93. Including underscore-delimited names gives 99 files. Some references remain in historical billing, compatibility checks, tests, schema comments and dated records. Literal removal is incomplete. Preserve attribution and history.

Review follow-up. A capable Mac needs the local speech helper even when speaker recognition is disabled. Keep the helper running and turn off the speaker sampler separately. Tests exercise local and hybrid jobs with recognition off. The security inventory now identifies the sign-in key and environment fallback, and connector help explains how untimed notes reuse saved text. Recheck the new head before landing.

Setup now passes the displayed mode and rejects a mismatch before any writes. The Mac preview and save share one capability check. At adjacent turn boundaries the incoming speaker owns the first word, preserving spacing within that turn.

The owner declined a timing exception. Replace all four flagged voice files. Keep real Silero and compiled-host coverage, reset one migrated archive per suite, compare both late-batch failures against one reference, and interrupt a pending worker request without a timer. Check exit status for export and import. No change to timeout or speed policy.

Setup failure revokes the running grant and restores the previous choice. Keep the server stopped if restoration cannot be confirmed. Windows prepares credentials before publishing the choice and restores the prior mode if logging fails after saving. Readiness requires a usable mode and cloud authorization where needed.

Replace the intermittent replay and session fixtures. Check real JSON record and replay with both provider and judge counts, verify exact process queries and signals, and exercise two real children using a readiness pipe. Run the merge command for the matching OTA pass and for wrong-base, signing and mixed-change refusals. Keep all timing thresholds.

After the scheduler refresh, the Pi talk suite exceeded five seconds alone. Replace its four launches with two. Check normal replies, Unicode separators, usage, session reuse and cancellation together in one real session. Keep a separate fresh process to verify stopping a running turn.

Existing voice archives must remain accessible on hosts without local speech or an authorized cloud provider. The launch decision checks for an archive, while credentials still require explicit permission. Verify historical text, audio, spending and no uploads. During reconciliation replace a pending send after the batch read to test the stale timestamp guard.

Replace the slow scheduler suite with independent queue, branch and landing tests. Both stale checks still give up the light slot, admit a quick job, wait for the occupied slot and complete in the expected lane.

Recheck quiet ranges and the Mac watermark after reading the upload payload, alongside cloud authorization. Test both whole and hybrid sends. Compare integer sample bounds at 16 kHz to match the language helper at fractional start times.

Delivery follow-up. The merged code passed. Correct the remaining current references and both diagram exports. One replacement test file later measured 6.95 seconds alone. Retire it and split its four real merge commands into base matching and file scope suites. Update only the explicit test paths for the merge wrapper. Keep the same five-second limit and rejection checks. Verify both suites in isolation, the full gate and independent review before landing.

The retirement scope covers current use, onboarding and guidance. Keep historical billing accurate, preserve dated records and retain compatibility checks.
