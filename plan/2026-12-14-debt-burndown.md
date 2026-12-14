# Life debt burndown [BLOCKED]

Created: 2026-12-14
Updated: 2026-12-15
Branch: t3/debt-burndown
Thread: mcp:launch:bed6526f8c7439a730b2553005d54abe7afa914d44295defa97a402d6023a1f7
Worktree: t3-02e22870-71ea424319f3cfe5
PRs: #3178 (merged `e13f8890a`), #3174 (merged `477bde430`, M4), #3183 (merged `7766d35f0`, M5), #3188 (merged `19d4964b3`, M7), #3190 (merged `375b760b1`, M8), #3191 (merged `f3bdf26b2`, M9), #3192 (merged `51c7f4fe7`, M3)
Supersedes: plan/2026-12-12-debt-burndown.md

## Objective

Clear the inherited Life `debt` backlog (54 open `debt` issues on `origin/main` `73c063ad8`, descended from `#3106`) through evidence-based triage and verified production fixes:

- Close genuinely obsolete, already-completed, superseded, or low-ROI issues originated by the retired `negative-technical-debt` and `golden-rule` skills, with honest `completed` vs `not planned` reasons and code citations.
- Never silently discard real safety or correctness risks, remove active features or tests, bypass `tools/close-epic.sh` or `retiring.json`/`exemptions.json` guards, or game issue labels.
- Implement and land all worthwhile, unblocked fixes in coherent, non-overlapping PR batches with regression proof, independent `## Focused review`, and `tools/merge-pr.sh --land`.
- Keep every real blocker (owner approval, hardware/simulator, rollout wait, active gate tracker) visible and explicitly documented.

## Current state

- **All 7 unblocked production PRs merged on `origin/main`** (tip `51c7f4fe7`):
  - `#3178` (`e13f8890a`, `Part of #3004`): split slow `codex-compat.test.ts` real-binary loopback tests into 3 fast files (`1.35s`, `2.18s`, `3.34s`).
  - `#3174` (`477bde430`, `M4`, `Part of #2777, #1638`): hardened `web-address.ts` signup/status/hourly renewal + Cert Spotter, `mac-link.ts` close-in-`finally`, `apns.ts` logging.
  - `#3183` (`7766d35f0`, `M5`, `Part of #1642`): fixed `gog.ts` `killed: null` empty-output error, `gmail-copy.ts` bounded undated cache, `integration-health.ts` revoked second Google account visibility.
  - `#3188` (`19d4964b3`, `M7`, `Part of #1647, #1285, #1450`): Phase-A stuck-week skip after 3 failures + `skippedWeeks` clearing, daytime ok-night `isBackfillTurn`, `HoldingNoun`, ask-time Apify `minimalCapUsd` / pay-per-event validation, sign-in fix card refusal test.
  - `#3190` (`375b760b1`, `M8`, `Closes #2777, #2888, #3018`, `Part of #1638`): `LifeStore+WebAddress.swift` overlap guard + 24h per-pairing cooldown + `.done` polling, `DraftBlock.swift` accessibility Dynamic Type stacking, `GATEWAY_COMMAND`/`NIGHTLY_COMMAND` wiring to `Supervisor.swift`, Keychain refresh test.
  - `#3191` (`f3bdf26b2`, `M9`, `Closes #2267`): removed dead A2UI catalog code (-1,634 net lines without touching `<state>/design/`), simplified `design-catalog-store.ts`, updated `OWNER_WRITES`/docs/wire fixtures, shrank 22 Biome + 14 SwiftLint + 1 Swift AST baselines.
  - `#3192` (`51c7f4fe7`, `M3`, `Closes #2847, #2787`): unified store-backed `agentForMatterInStore` across all 4 server callers; made `continue_on_mac` non-blocking with SQLite cursor persistence, batched `readCursorPair`, isolated per-launch Pi Terminal files, spawn-event ack, and zero-spawn `runPiTerminalLaunch` unit tests.
- **Net issue closures: 24 (`54 → 30` open `debt` issues):**
  - **Closed `completed` (10):** `#1375`, `#2151`, `#1867`, `#2991`, `#2777`, `#2888`, `#3018`, `#2267`, `#2847`, `#2787`.
  - **Closed `not planned` (14):** `#2883`, `#2885`, `#2802`, `#2943`, `#3067`, `#3062`, `#3011`, `#3015`, `#2997`, `#1985`, `#1497`, `#2983`, `#1848`, `#3038`.
- **Remaining 30 open `debt` issues:** 4 gate-tracked epics (`#2872` due Dec 24, `#2881`, `#3005`, `#3004`), 9 owner-ruling / live-eval blockers, 7 hardware / simulator / live-device blockers, 4 post-rollout / upstream waits, 5 partial parent issues with lower-ROI or visual leftovers (`#1642`, `#1647`, `#1285`, `#1450`, `#1638`), and 1 OS-level subprocess-spawn timing blocker (`#2728`).
- **Status:** `[BLOCKED]` on owner rulings, live hardware/simulators, rollout windows, and gate-tracked deadlines (nearest: `#2872` on Dec 24).

## Decisions

- **D01 · 2026-12-14 · Owner** Resume as sole owner of the Life debt backlog through execution. Clear obsolete, unused, or low-ROI issues from the retired `negative-technical-debt` and `golden-rule` skills honestly, and fix the worthwhile remainder continuously without stopping at a fixed count or waiting on old CI proposals.
- **D02 · 2026-12-14 · Agent** Never close `#2872`, `#2881`, `#3005`, or `#3004` outside their gate/epic workflows: `exemptions.json` still names `#2881` (1 row) and `#3005` (46 rows, all due Dec 31), and `retiring.json` names `#2881` (6 active >0), `#2872` (3 active >0 due Dec 24: `OldJob`, `oldJobs|oldParts`, `legacy`), `#3005` (1 active >0), and `#3004` (3 guards).
- **D03 · 2026-12-14 · Agent** Sequence code batches to avoid colliding with concurrent PRs (`#3166`, `#3170`, `#3171`, `#3172`, `#3181`, `#3186`) and serialize heavy runs through `tools/heavy.sh`.
- **D04 · 2026-12-14 · Agent** Keep builds in this warm Gemini thread and delegate independent reviews and final `intent-verifier` checks to isolated children via `model-router`.

## Full 54-Issue Disposition Map (Baseline `73c063ad8` → Delivered `51c7f4fe7`)

### Closed `completed` (10 issues)

- `#1375` (verified on main: `readFileView` unified in `#3107`), `#2151` (verified on main: `laterKeyOf` + Undo recheck), `#1867` (verified on main: UUID/push-ID race fixed), `#2991` (verified on main: `pi-runtime-spawn.test.ts` passes 8/8 in 1.71s standalone and across full suites).
- Closed by merged PRs: `#2777`, `#2888`, `#3018` (`#3190` + `#3174`), `#2267` (`#3191`), `#2847`, `#2787` (`#3192`).

### Closed `not planned` (14 issues — obsolete/superseded/low-ROI old-skill artifacts)

- `#2883`, `#2885`, `#2802`, `#2943`, `#3067`, `#3062`, `#3011`, `#3015`, `#2997`, `#1985`, `#1497`, `#2983`, `#1848`, `#3038`.

### Open — Partial Issues With Delivered Slices (5 issues)

- `#1642` (delivered in `#3183`; remaining rare no-Message-ID reply fallback).
- `#1647` (delivered in `#3188`; remaining per-source backfill line, unified unreadable copies, `read_integrations` uncached `holding`, `exportCopiesOf` I/O).
- `#1285` (delivered in `#3188`; remaining live phone wrap check).
- `#1450` (delivered in `#3188`; remaining 4 low-ROI items).
- `#1638` (delivered in `#3174` + `#3190`; remaining badge/timeout cleanups).

### Open — Gate-Tracked / Epic Trackers (4 issues — must clear gates before `tools/close-epic.sh`)

- `#2872` (**Dec 24 deadline** — 3 active `retiring.json` entries: `OldJob`, `oldJobs|oldParts`, `legacy`; needs owner migration/compatibility OK).
- `#2881` (Matters event-log epic: 6 active `retiring.json` entries + 1 `whole-reads` exemption, due Dec 31).
- `#3005` (46 Dec 31 `fallow`/`fallow-memory-zones` exemptions + 1 active `retiring.json` entry).
- `#3004` (Rule 13 slow/flaky log + 3 voice `retiring.json` guards, due Dec 31; `codex-compat` split landed in `#3178`).

### Open — Real Blockers: Approvals, Hardware, Rollout & OS Perf (21 issues)

- **Owner ruling / approval / live model eval (9):** `#2985` (worktree resume policy), `#2588` (Gmail archive schema + observer prompt), `#1427` (new connector Undo writes), `#3008` (Pendant copy wording), `#2524` & `#2898` (live model evals / replay gates), `#2419` (main-session prompt receipt impact), `#2224` (settled check wire contract change), `#1749` (eval fixture / web-search behavior).
- **Hardware / simulator / live device (7):** `#2460`, `#2693`, `#2775` (Windows), `#2465` (Android live UI pass), `#3017` (live Mac UI + Keychain), `#2788` (live `claude://resume`), `#2694` (0 iOS simulators configured).
- **Post-rollout / upstream waits (4):** `#3020` (`names.last_seen` drop post-relay deploy), `#2887` (`PhoneSettings.firstMoveKey` post-phone run), `#2769` (`askToldStep` post-store confirmation), `#2142` (`pi-coding-agent` upgrade past `1.6.0`).
- **OS subprocess launch ceiling (1):** `#2728` (Bun/macOS child-spawn latency on `pi-connection`/`codex-app-runtime`, >30s even with cached fakes).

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
- [x] M10 Reconcile backlog and verify intent · D01 D02

## Resume

All unblocked debt batches are landed on `origin/main` (`51c7f4fe7`). Resume when the owner clears a blocker (nearest deadline: `#2872` Dec 24 legacy reader removal approval) or grants access to Windows/Android/simulator/live-eval targets. Never close `#2872`, `#2881`, `#3005`, or `#3004` outside `tools/close-epic.sh`.
