# Fast signal before and after landing on main [DONE]

Created: 2026-12-17
Updated: 2026-12-17
Branch: plan/landing-signal

Main lands on focused review and proof, and the promoter runs full suites before production (D7). On 16-17 Dec
that let static mistakes reach main faster than repair rounds could clear them. This plan gives every landing fast,
relevant signal without bringing back a hosted CI wait.

## Evidence (16-17 Dec, the whole promoter record)

- 13 of 16 attributed promotion causes were static or Linux gate-test misses, each caught locally in 12-56 s
  (`life-naming.py --check-all`, `check:dupes`, Biome, repo gate tests). Only the Kit deadlock (#3354) needed the
  hosted 3-core runner, and one `xcodebuild` break needed Xcode.
- The main door checks review and proof only (`scripts/doors/merge-pr.ts` `reviewEvidenceOf`,
  `scripts/doors/publication.py` `prepare`). A PR squash never runs pre-push.
- Ceilings and digests pass per PR and fail combined: #3327, #3328 and #3332 landed within 76 s; #3326's head lacked
  #3329 and #3331.
- Clean batches promote in 9-13.5 min. Batch 44494f88 took 3h58m: two repair rounds, 59 min of it a hang waiting for
  the apple job's 60-min timeout.
- `portable.yml` cancels in-progress runs per ref: 21 of 35 main push runs since 16 Dec 23:00 were cancelled.
- Repair causes are not kept after promotion (`life-promotion.json` drops `.repair`; the log has no report lines), so
  none of this can be measured from the promoter itself.
- #3330, #3331 and #3338 merged while a hosted run on their head was red or running and went red.

## Decisions

- D1 (owner, 17 Dec): the door runs fast checks before main, measure-only first, then refusing. This partly reverses
  D7's "no landing check": the cost is ~1-2 min local, no hosted wait, against 13 of 16 causes and hours per round.
- D2 (owner, 17 Dec): release-main keeps shipping main as today.
- D3 (owner, 17 Dec): build and cache folders are excluded from Spotlight; worktrees are not pruned. Done on the Mac.
- Dropped after independent critique: rekeying naming digests (they already hash line text, never positions; a change
  would weaken the verifier) and queueing `scrub-check --mask` (pipe filters; queueing stalls release builds).

## Changes

1. **Door check, measure mode first** (strict: `scripts/doors/`). A fixed set, not `check-scope.ts`'s scoped steps
   (those carry no naming step and run dupes only on a fallow config change, `check-scope.ts:328`, `:616-641`, so they
   would have missed #3355, #3362 and #3371):
   - `python3 tools/life-naming.py --check-all`
   - `bun run check:dupes`
   - Biome on the changed files, YAML included, plus its ceilings
   - the repo gate tests that read the changed paths (`PRODUCTION_STATIC_TESTS` or the diff's edge tests)

   It runs directly, outside `heavy.sh` and never through `check_candidate`/`LAND_CHECK` (that path adds a worktree,
   `bun install` and the land lane D7 removed, `publication.py:18`, `:128-162`). Measure mode runs **after** the land,
   on the landed sha, from one persistent door worktree (deps reinstalled only when `bun.lock` changes), so it never
   widens the door's moved-main window (`publication.py:184-189`) and never refuses. It appends one line per landing to
   `<git common dir>/life-door/measure.jsonl`: PR, landed sha, each check's result and wall time, install time, load.
   Specifics (plan recheck):
   - Trigger: `publication.py` `main()` starts the measure **detached after the lock's `with` block exits** (never
     inside it, never inheriting the lock fd); its exit code never reaches the builder. It measures the squash sha
     `merge-pr.ts` verified (`merge-pr.ts:516`), captured by `publication.py`, never the moving `origin/main` tip.
     Direct pushes (`direct`) also get a line, marked `direct`.
   - The door worktree has its own lock in `<git common dir>/life-door/`, never the publication lock; measures queue
     on it. A missing or stale registered worktree is recreated (`git worktree prune` scoped to it, then add).
     `bun install` runs when `bun.lock`'s hash differs from the last successful install's.
   - Each failing check is also run on the landed sha's first parent; the line marks it `new` (parent passes) or
     `inherited` (parent fails), so a red main doesn't count every later landing.
   **Refusing mode is a later, separately reviewed decision** made from that log: check inside the lock (exact tree,
   caps landings near 30/h at 2 min) or check outside and recheck only when main's new commits touch what the checks
   read. The log's wall times and landing rate decide.
2. **Apple job timeout 60 to 30 min** (strict: `.github/workflows/portable.yml:128`). The job-level timeout covers the
   shared check job: across 42 recent apple jobs the longest non-hung run took 907 s; only the two hangs (3621 s,
   3626 s) exceeded it. Application tops out at 297 s.
3. **Repair causes kept** (strict: `scripts/doors/promotion-*.ts`). First check what the `${candidate}-repair`
   evidence folder already keeps (`promotion-repair.ts:102`). On report, append each cause (id, status, landed shas,
   introducing PR when known, landed before or after the cut: the candidate sha's commit time) to the promotion log,
   kept after promotion.
4. **Wording and review rule** (docs, with C1's measure PR): CONTRIBUTING's "no landing check" (`CONTRIBUTING.md:35`)
   names the post-land measurement; a known red hosted run on the reviewed head blocks `Result: clear`; agent-config
   `work-on-code` stops saying pre-push runs checks and says to run what the repo's publication path requires.

5. **Faster repair loop and clearer door errors** (strict: `tools/promote.sh`, `scripts/doors/`; owner yes 17 Dec).
   - A coordinator's `promote.sh report` starts the next promoter step at once (detached `promote.sh now`) instead of
     waiting up to 5 min for the LaunchAgent tick; the step still takes the same lock and runs the same checks.
   - The door's focused-review refusals show the exact accepted shape (today #3354 took three refusals over
     `Proof:` vs `### Proof`).
   - The repair coordinator brief (`promotion-repair.ts`) says: land fixes on focused proof; list hosted runs as pending.

6. **Promotion approval reuses independent reviews** (strict: `scripts/doors/promotion.ts` approval brief; owner asked
   for speed and token savings without lower quality, 17 Dec). The approval of f21c1bd34 took ~10 min and reran 79
   tests at load 40-80, re-reviewing #3379 whose exact head already had an independent strict review. The brief lists
   each PR in `production..candidate` that touches a verifier path, with its `Reviewer:` and `Reviewed head:` from the PR
   body, and says a review whose head equals the landed PR head is evidence to reuse; the approver decides what to
   recheck and still owns the verdict. No acceptance rule changes in code.

Dropped after plan review:
- Per-landing hosted runs on main: main push runs trigger on Swift paths only and run only the apple group
  (`portable.yml:7-15`, `hosted-plan.ts:143-151`), so they would never see the static causes; GitHub also cancels
  older pending runs in a group regardless. C1 covers static.
- Wrapping agent-device in the sim lane: it is one short CLI call per tap, and `heavy.sh:10` forbids holding `sim`
  across turns. The sim-lane failure rate (56 of 80 jobs in 24 h, from `heavy.sh`'s `history.jsonl`) is a separate
  investigation, tracked outside this plan.

## Evidence table (causes 16-17 Dec)

Sources: `.git/life-promotion/*/failure.md` and `failed-jobs.log`, hosted run logs, introducing PRs found with
`git log -S` and blame. 13 of 16 were caught locally in under a minute on Linux; the exceptions are the Kit deadlock
(#3354, hosted 3-core only), swiftlint ceilings across PRs (Mac, ~10 s, needs the combined tree) and one `xcodebuild`
break (#3356, needs Xcode).

| cause | introduced by | check | local time |
|---|---|---|---|
| naming digest / investigate | #3291, #3326, #3351, #3328/#3332 | `life-naming.py --check-all` | ~16-22 s |
| unregistered connector tools | #3336, #3337 | same | ~16 s |
| Biome line cap, YAML empty map | #3338, #3342, #3326 | Biome | seconds scoped, ~45 s full |
| duplicate code | #3326, #3327 | `check:dupes` | ~12-18 s |
| gate tests (clock, suppressions, ceilings, prompts doc, CONNECTOR_WRITES) | #3330, #3336, #3337, #3351, #3323, #3327 | single `scripts/gates/*.test.ts` | <5 s each |
| swiftlint ceilings | #3334, #3336, #3337, #3339 together | `swift-lint.ts` | ~10 s, Mac |
| Kit deadlock | latent since 2-11 Dec | hosted apple | n/a |
| xcodebuild | #3356 | Xcode build | ~2 min hosted |

## Milestones

- [x] Plan review · P0
- [x] Door check in measure mode · C1 (#3382, 844c19cbab)
- [x] Apple timeout 30 min · C2 (#3379, f21c1bd343)
- [x] Repair causes logged · C3 (#3379, f21c1bd343)
- [x] Wording and review rule · C4 (#3382; agent-config fd54228, d9da3b3, 0375357)
- [x] Repair loop and door errors · C5 (#3396, 28cb1a7817)
- [x] Approval reuses independent reviews · C6 (#3397, e1d1b2590a)
- [~] Refusing-mode decision from the measure log · C1R: superseded on 17 Dec by the owner's ruling that style never blocks (plan/2026-12-17-style-listed.md); the measure stays report-only

## Verification

- C1: run the fixed set on the landed shas of #3291, #3326, #3336, #3338, #3351 and #3327; each is marked `new`, its
  parent passes the same check, and the failure output names the expected cause; #3354 passes. The log gets one line per landing with wall times; no landing is refused or delayed.
- C2: the job's `timeout-minutes` reads 30. C3: a synthetic report's cause lines survive a promotion in a fixture.
- After 3 days: static causes at promotion that the measure log flagged at landing, against those it missed.

## Next

Builders per change in separate worktrees per change in separate worktrees; strict PRs get a separate Reviewer.

Follow-ups from #3382 review (P3, not blocking): bound the door measure's `git fetch origin <sha>` (core/git.ts has no timeout); a TS test for merge-pr's `Verified remote squash` line on the lost-response path.
- Main's inherited dupes and real-time-in-tests failures, first caught by the door measure: fixed in #3398 (a1f2ffd8c8).
- Same-step recheck: #3408 built and reviewed clear; its fate now belongs to the Astra release thread (frozen candidate design).
- Was next after C6 lands: the kicked step only runs `endRound`; pin and dispatch still wait for the next tick (~5 min). Let `endRound`'s recheck branch start the batch in the same step (strict, serialize after #3397 since both touch promotion.ts).
