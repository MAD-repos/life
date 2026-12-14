# Life iOS chat, requests and matters visual polish [IMPLEMENTING]

Created: 2026-12-14
Updated: 2026-12-14
Branch: t3/life-mobile-screen-design-comparison
Thread: mcp:launch:fc456936f654c1878629f08062afd0d5e41f2ccc16636ced77b84e1703210c70
Worktree: t3-824baf93-a93c5eb672d33c22

## Objective

Run a safe, inert-replay visual polish loop across the Life iPhone app's conversation view (`ChatPage`, bubbles, stacked drafts, staged sends, scrolling, keyboard, composer), owner-request cards (`CardFullScreenView`), and matters (`MatterFullScreenView`), guided by the owner's selected Taste direction within existing Life designs and tokens. Capture at least 10 distinct in-conversation video flows and ~10 meaningful static stills, feed timecoded frame sequences and stills one by one to the dedicated Astra visual critic thread, implement verified SwiftUI polish fixes (max 3 review cycles per video flow), and deliver through the standard production PR gate (`bun run check`, fresh focused review, `tools/merge-pr.sh --land`, `intent-verifier`).

## Current state

Refreshed `agent-config` MCP to release `d4782421a1dc7b049503b81fd18642545696a601` and aligned with `origin/main` (`99c55edf1`: Life Design + Impeccable + Taste, Frontend Design excluded). Completed 3 full visual review & polish cycles across all 21 flows/screens (`S01`–`S11`, `V01`–`V10`) one-by-one with Astra (9/11 stills fully accepted, `V01`–`V10` major regressions and final Cycle 3 catches fixed including `V02` `"Sending 3 of 3"` → `"✓ Sent"` direct transition, `V05` same-frame redrafting banner dismissal, and `V10` reaction-bar top clearance), verified zero external/upload calls across all runs, released the Simulator back to sibling thread `1584d4fd-97d5-48f2-a9e1-a0431852a1ce`, and cleared all SwiftLint/AST/design-system/brand/thread-covers/scrub gates (shrinking 7 stale baselines). Proceeding with M6 rebase onto `origin/main`, full `bun run check`, PR creation, independent focused code review, merge via `tools/merge-pr.sh --land`, and `intent-verifier`.

## Decisions

D01 · 2026-12-14 · Owner. Keep the Taste visual direction as targeted polish within Life's existing design system (`life-design`, `surfaces.md`, `apps/ios/AGENTS.md`, `Palette`/`Metrics`/`Typography`, zero-borders rule, Liquid Glass chrome, accessibility, Reduce Motion, keyboard, swipe, and precise draft/send identity). No redesigns, no feature cuts, no invented problems to hit a quota.

D02 · 2026-12-14 · Agent. Run all baseline and post-fix captures strictly against the DEBUG-only in-process `E2ELife` fake Life (`life-*.e2e.test`) with zero live credentials, zero paired production UI interaction, and zero outbound network reachability. Harden `E2ELife` (`#if DEBUG`) so any non-`.e2e.test` host fails closed, `-e2eReset` clears `DeviceToken`, `SyncStore` skips env token import in E2E mode, `POST /files` fails closed, and unscripted write MCP tools (`act_in_chat`, `submit_request_for_owner`, `answer_request_for_owner`, `change_todo_item`, `correct_memory`, `change_directory_entry`, `delete_from_memory`, `apply_owner_instruction`, `change_registered_agent`, `remove_or_restore_life_appointment`, `revoke_paired_app`, `open_mac_setup_step`, `change_design`, `save_owner_words_to_memory`, `adapt_message_to_chat_language`) fail closed unless explicitly scripted by an inert local replay scenario. Add inert local replay support for scripted `submit_request_for_owner`, step-keyed `events/poll` (`chat.changed`), per-chat `read_messaging_chat_page`, per-matter `read_matter`, and paced SSE `answer_request_for_owner` progress.

D03 · 2026-12-14 · Agent. Preserve geometry from read-only snapshots (message lengths, script mixes, multi-bubble runs, stacked drafts, complex Ask needs/markdown/options, diverse Matter states) in minimized, masked private local replay fixtures outside the repository. Verify zero personal names, aliases, phones, emails, handles, or chat IDs remain before any model review. Avoid touching composer dictation hunks (`DictationField.swift` and `FieldDictation/*`) while the concurrent Apple dictation branch is active.

D04 · 2026-12-14 · Agent. Keep baseline capture objective (actions, timing, state only; zero pre-review diagnoses). Extract chronological, timecoded PNG sequences around every transition from each captured MP4 and submit one example at a time to the dedicated Astra visual critic thread. Cap at 3 review cycles per video flow with early stop once clear. Separate visual critique from final independent focused code review and `intent-verifier`.

## Open questions

None.

## Milestones

- [x] M1 Fast-forward worktree, audit outbound paths and create plan · D01 D02
- [x] M2 Harden DEBUG E2E fail-closed capture path and verify safety · D02
- [x] M3 Prepare masked private replay fixtures, 21 manifests and frame extractor · D03 D04
- [x] M4 Capture baseline 10 chat videos and 11 static stills · D02 D04
- [x] M5 Run one-by-one Astra visual review and SwiftUI polish loop (max 3 cycles per flow) · D01 D04
- [ ] M6 Run checks, fresh focused code review, land PR and independent verification · D01 D02

## Outcome

M5 complete; entering M6 (rebase onto `origin/main`, full `bun run check`, PR + independent focused review + landing + `intent-verifier`).
