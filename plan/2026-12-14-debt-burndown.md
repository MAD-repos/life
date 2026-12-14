# Life debt burndown [BLOCKED]

Created: 2026-12-14
Updated: 2026-12-15
Branch: origin/main (delivered via per-batch PRs #3178–#3201)
Thread: mcp:launch:bed6526f8c7439a730b2553005d54abe7afa914d44295defa97a402d6023a1f7
Worktree: t3-02e22870-71ea424319f3cfe5
PRs: #3178 (merged `e13f8890a`), #3174 (merged `477bde430`, M4), #3183 (merged `7766d35f0`, M5), #3188 (merged `19d4964b3`, M7), #3190 (merged `375b760b1`, M8), #3191 (merged `f3bdf26b2`, M9), #3192 (merged `51c7f4fe7`, M3), #3193 (merged `b0707dadb`, M11), #3195 (merged `1de8eaddd`, M12), #3201 (merged `61d8590df`, M12)
Supersedes: plan/2026-12-12-debt-burndown.md

## Objective

Clear the inherited Life `debt` backlog (54 open `debt` issues on `origin/main` `73c063ad8`, descended from `#3106`) through evidence-based triage and verified production fixes:

- Close genuinely obsolete, already-completed, superseded, or low-ROI issues originated by the retired `negative-technical-debt` and `golden-rule` skills, with honest `completed` vs `not planned` reasons and code citations.
- Never silently discard real safety or correctness risks, remove active features or tests, bypass `tools/close-epic.sh` or `retiring.json`/`exemptions.json` guards, or game issue labels.
- Implement and land all worthwhile, unblocked fixes in coherent, non-overlapping PR batches with regression proof, independent `## Focused review`, and `tools/merge-pr.sh --land`.
- Keep every real blocker (owner approval, hardware/live device, rollout wait, active gate tracker) visible and explicitly documented.

## Current state

- **All 10 unblocked production PRs merged on `origin/main`** (through `61d8590df`):
  - `#3178` (`e13f8890a`, `Part of #3004`): split slow `codex-compat.test.ts` real-binary loopback tests into 3 fast files (`1.35s`, `2.18s`, `3.34s`).
  - `#3174` (`477bde430`, `M4`, `Part of #2777, #1638`): hardened `web-address.ts` signup/status/hourly renewal + Cert Spotter, `mac-link.ts` close-in-`finally`, `apns.ts` logging.
  - `#3183` (`7766d35f0`, `M5`, `Part of #1642`): fixed `gog.ts` `killed: null` empty-output error, `gmail-copy.ts` bounded undated cache, `integration-health.ts` revoked second Google account visibility.
  - `#3188` (`19d4964b3`, `M7`, `Part of #1647, #1285, #1450`): Phase-A stuck-week skip after 3 failures + `skippedWeeks` clearing, daytime healthy-night `isBackfillTurn`, `HoldingNoun`, ask-time Apify `minimalCapUsd` / pay-per-event validation, sign-in fix card refusal test.
  - `#3190` (`375b760b1`, `M8`, `Closes #2777, #2888, #3018`, `Part of #1638`): `LifeStore+WebAddress.swift` overlap guard + 24h per-pairing cooldown + `.done` polling, `DraftBlock.swift` accessibility Dynamic Type stacking, `GATEWAY_COMMAND`/`NIGHTLY_COMMAND` wiring to `Supervisor.swift`, Keychain refresh test.
  - `#3191` (`f3bdf26b2`, `M9`, `Closes #2267`): removed dead A2UI catalog code (-1,634 net lines without touching `<state>/design/`), simplified `design-catalog-store.ts`, updated `OWNER_WRITES`/docs/wire fixtures, shrank 22 Biome + 14 SwiftLint + 1 Swift AST baselines.
  - `#3192` (`51c7f4fe7`, `M3`, `Closes #2847, #2787`): unified store-backed `agentForMatterInStore` across all 4 server callers; made `continue_on_mac` non-blocking with SQLite cursor persistence, batched `readCursorPair`, isolated per-launch Pi Terminal files, spawn-event ack, and zero-spawn `runPiTerminalLaunch` unit tests.
  - `#3193` (`b0707dadb`, `M11`, `Closes #1642, #1450`, `Part of #1647, #2872`): added strict `GMAIL_ID` fallback in `gmail-send.ts` (`gmail-reply-without-message-id`); finished remaining `#1647` slices (`exportCopiesOf` I/O rethrow, `cachedNonBlocking` bounded cache for `holdingOf`, unified `backfillLineOf`, deduplicated `coverage.ts` scan) and closed `#1647` via `tools/close-epic.sh`; added disk-backed `healBridges` config-rewrite + `0600` backup test (`heal-bridges-rewrites-config`); reworded `speakers.ts` + `openapi.json` and ratcheted its `#2872` `retiring.json` row to `max: 0`; shrank 8 Biome baselines.
  - `#3195` (`1de8eaddd`, `M12`, `Part of #1638`): added atomic `SecItemUpdate` recovery for corrupted non-32-byte `MacLinkSecret` Keychain items (`mac-link-secret-corrupted-recovery`), bounded `MacLinkURLProtocol` dial retry timeout to remaining deadline budget, shrank 3 SwiftLint baselines.
  - `#3201` (`61d8590df`, `M12`, `Closes #2694`): ran `bun run e2e:phone P1 U1` on the live `iPhone 18 Pro` (`iOS 27.2`) simulator, caught a live iOS routing bug where `LifeRefPage` let a held ending check in `opening.asks` hijack bare `life:matter_…` answer links, added `LifeRefPage.forLink` (`matter-link-beats-ending-check`), and verified 2/2 simulator flows passing.
- **Net issue closures: 28 (`54 → 26` open `debt` issues):**
  - **Closed `completed` (14):** `#1375`, `#2151`, `#1867`, `#2991`, `#2777`, `#2888`, `#3018`, `#2267`, `#2847`, `#2787`, `#1642`, `#1450`, `#1647` (via `tools/close-epic.sh`), `#2694`.
  - **Closed `not planned` (14):** `#2883`, `#2885`, `#2802`, `#2943`, `#3067`, `#3062`, `#3011`, `#3015`, `#2997`, `#1985`, `#1497`, `#2983`, `#1848`, `#3038`.
- **Remaining 26 open `debt` issues:** 4 gate-tracked epics (`#2872` due Dec 24, `#2881`, `#3005`, `#3004`), 10 owner-ruling / deploy-approval / live-eval blockers (including `#1638`, code complete, waiting only on `life-push` Fly deploy approval), 7 hardware / live-device / live-visual blockers (including `#2693` Windows + live vector p50 after macOS compiled-helper smoke test passed at `14.51 ms` p50, and `#1285` live phone wrap check), 4 post-rollout / upstream waits, and 1 OS-level subprocess-spawn ceiling (`#2728`).
- **Status:** `[BLOCKED]` on owner approvals, live hardware/visual checks, rollout windows, and gate-tracked deadlines (nearest: `#2872` on Dec 24).

## Rulings

- **D01 · 2026-12-14 · Owner** Resume as sole owner of the Life debt backlog through execution. Clear obsolete, unused, or low-ROI issues from the retired `negative-technical-debt` and `golden-rule` skills honestly, and fix the worthwhile remainder continuously without stopping at a fixed count or waiting on old CI proposals.
- **D02 · 2026-12-14 · Agent** Never close `#2872`, `#2881`, `#3005`, or `#3004` outside their gate/epic workflows: on `origin/main` `61d8590df`, `exemptions.json` still names `#2881` (1 row) and `#3005` (46 rows, due Dec 31), and `retiring.json` still holds active (`max > 0`) rows for `#2872` (2 rows of 21 total, due Dec 24: `OldJob` max 7 and `oldJobs|oldParts` max 6 in `apps/ios/Kit/Sources/Upload`), `#2881` (5 active of 39 total), `#3005` (1 active of 4 total), plus `#3004` (3 `max: 0` guards).
- **D03 · 2026-12-14 · Agent** Sequence code batches to avoid colliding with concurrent PRs (`#3166`, `#3170`, `#3171`, `#3172`, `#3181`, `#3186`, `#3198`) and serialize heavy runs through `tools/heavy.sh`.
- **D04 · 2026-12-14 · Agent** Keep builds in this warm Gemini thread and delegate independent reviews and final `intent-verifier` checks to isolated children via `model-router`.

## Full 54-Issue Disposition Map (Baseline `73c063ad8` → Delivered `61d8590df`)

### Closed `completed` (14 issues)

- Verified already complete on main (4): `#1375` (`readFileView` unified in `#3107`), `#2151` (`laterKeyOf` + Undo recheck), `#1867` (UUID/push-ID race fixed), `#2991` (`pi-runtime-spawn.test.ts` passes 8/8 in 1.71s).
- Closed by merged PRs or `tools/close-epic.sh` (10): `#2777`, `#2888`, `#3018` (`#3190` + `#3174`), `#2267` (`#3191`), `#2847`, `#2787` (`#3192`), `#1642` (`#3183` + `#3193`), `#1450` (`#3188` + `#3193`), `#1647` (`#3188` + `#3193`, closed via `tools/close-epic.sh`), `#2694` (`#3201`, verified with live `iPhone 18 Pro` simulator `bun run e2e:phone P1 U1` 2/2 pass).

### Closed `not planned` (14 issues — obsolete/superseded/low-ROI old-skill artifacts)

- `#2883`, `#2885`, `#2802`, `#2943`, `#3067`, `#3062`, `#3011`, `#3015` (low-ROI B-APPLE verification checklist), `#2997`, `#1985`, `#1497`, `#2983`, `#1848`, `#3038`.

### Open — Gate-Tracked / Epic Trackers (4 issues — must clear gates before `tools/close-epic.sh`)

- `#2872` (**Dec 24 deadline** — 2 active `retiring.json` rows left of 21 total: `OldJob` max 7 and `oldJobs|oldParts` max 6 in `apps/ios/Kit/Sources/Upload`; `speakers.ts` row ratcheted to `max: 0` in `#3193`; needs owner migration/compatibility approval before deleting old upload queue readers).
- `#2881` (Matters event-log epic: 5 active `retiring.json` rows of 39 total + 1 `whole-reads` exemption, due Dec 31).
- `#3005` (46 Dec 31 `fallow`/`fallow-memory-zones` exemptions + 1 active `retiring.json` row of 4 total).
- `#3004` (Rule 13 slow/flaky log + 3 `max: 0` voice `retiring.json` guards, due Dec 31; `codex-compat` split landed in `#3178`).

### Open — Real Blockers: Approvals, Hardware, Rollout & OS Perf (22 issues)

- **Owner ruling / deploy approval / live model eval (10):** `#1638` (all code complete across `#3174`, `#3190`, `#3195`; only owner approval to deploy `life-push` on Fly remains), `#2985` (worktree resume policy), `#2588` (Gmail archive schema + observer prompt), `#1427` (new connector Undo writes), `#3008` (Pendant copy wording), `#2524` & `#2898` (live model evals / replay gates), `#2419` (main-session prompt receipt impact), `#2224` (settled check wire contract change), `#1749` (eval fixture / web-search behavior).
- **Hardware / live device / live visual checks (7):** `#2460`, `#2775` (Windows), `#2693` (macOS compiled helper smoke test + synthetic 5,000-row FTS p50 `14.51 ms` verified on `1de8eaddd`; Windows compiled-helper smoke test + live unloaded vector-enabled p50 remain), `#2465` (Android live UI pass), `#3017` (live Mac UI + Keychain), `#2788` (live `claude://resume`), `#1285` (code complete in `#3188`, `SpendLine.swift` has no `.lineLimit`; live phone wrap visual check remains).
- **Post-rollout / upstream waits (4):** `#3020` (`names.last_seen` drop post-relay deploy), `#2887` (`PhoneSettings.firstMoveKey` post-phone run), `#2769` (`askToldStep` post-store confirmation), `#2142` (`pi-coding-agent` upgrade past `1.6.0`).
- **OS subprocess launch ceiling (1):** `#2728` (Bun/macOS child-spawn latency on `pi-connection`/`codex-app-runtime`, >30s even with cached fakes).

## Outcome

- Independent `intent-verifier` Round 1 flagged remaining unblocked code/verification slices on `#1642`, `#1647`, `#1638`, `#1450`, `#2872` (`speakers.ts`), `#2693` (macOS half), and a false "0 simulators" claim on `#2694`.
- Repair waves M11–M13 resolved every flagged item: `#3193` closed `#1642`, `#1450`, and `#1647` (via `tools/close-epic.sh`) and ratcheted `#2872`'s prose row to `max: 0`; `#3195` completed `#1638`'s remaining code items; the `#2693` macOS compiled-helper smoke test + 5,000-row synthetic FTS benchmark passed (`138.96 ms` cold, `14.51 ms` warm p50, `125.70 ms` 3x concurrent, 0 errors); and running `bun run e2e:phone P1 U1` on the live `iPhone 18 Pro` simulator uncovered a real iOS bare-matter-link routing bug, which `#3201` fixed (`matter-link-beats-ending-check`, 2/2 simulator flows green) to close `#2694`.

## Milestones

- [x] M1 Reload skills and triage 54 issues · D01 D02
- [x] M2 Write plan and close 13 obsolete issues · D01 D02
- [x] M3 Fix agent routing and tick block · D03 D04 (merged in #3192 `51c7f4fe7`, `Closes #2847, #2787`)
- [x] M4 Fix web address and Mac-link safety · D03 D04 (merged in #3174 `477bde430`, `Part of #2777, #1638`)
- [x] M5 Fix Gmail reliability and send guard · D03 D04 (merged in #3183 `7766d35f0`, `Part of #1642`)
- [x] M6 Fix Later/Undo and thread settled state · D03 D04 (`#2151`, `#1867` closed `completed`; `#2224` blocked on owner ruling)
- [x] M7 Fix backfill, pollers, and sign-in tests · D03 D04 (merged in #3188 `19d4964b3`, `Part of #1647, #1285, #1450`; `#1848` closed `not planned`)
- [x] M8 Fix Supervisor, DraftBlock, Apify, evals · D03 D04 (merged in #3190 `375b760b1`, `Closes #2777, #2888, #3018`, `Part of #1638`; `#1749` blocked on owner ruling)
- [x] M9 Verify runtime flakes and A2UI cleanup · D03 D04 (merged in #3191 `f3bdf26b2`, `Closes #2267`; `#2991` closed `completed`; `#3038` closed `not planned`; `#2728` documented)
- [x] M10 Reconcile backlog and run Round 1 intent verification · D01 D02
- [x] M11 Close remaining TS debt slices and #1647 epic · D01 D02 D03 (merged in #3193 `b0707dadb`, `Closes #1642, #1450`, `Part of #1647, #2872`; `#1647` closed via `tools/close-epic.sh`)
- [x] M12 Close #1638 code items and #2694 simulator E2E · D01 D03 (merged in #3195 `1de8eaddd`, `Part of #1638`, and #3201 `61d8590df`, `Closes #2694`)
- [x] M13 Verify #2693 macOS compiled helper search smoke test and synthetic p50 · D01
- [x] M14 Update burndown plan, #3106, and run Round 2 blind intent verification · D01 D02 D04

## Resume

All unblocked debt batches are landed on `origin/main` (`61d8590df`). Resume when the owner clears a blocker (nearest deadline: `#2872` Dec 24 old upload queue reader removal approval, or `#1638` `life-push` Fly deploy approval) or grants access to Windows/Android/live-eval targets. Never close `#2872`, `#2881`, `#3005`, or `#3004` outside `tools/close-epic.sh`.
