# Fast signal before and after landing on main [DRAFTING]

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

1. **Door check, measure mode** (strict: `scripts/doors/`). For a main PR, `prepare()` runs the static and gate-test
   families that `check-scope.ts` already selects for the diff, on the tree merged onto current main, through the
   existing `check_candidate` worktree path in the land lane. Measure mode records result, time and retries and never
   refuses. Refusing mode prints the rule, file and line and the fix command. Off switch kept.
2. **Per-landing hosted signal** (strict: `.github/workflows/portable.yml`). Cancel in progress only for non-main refs,
   so each main landing gets its own result. Merges never wait on it.
3. **Apple job timeout** (strict): 60 to 30 min (average run 642 s), so a lone hang costs half as much.
4. **Repair cause log** (strict: `scripts/doors/promotion-*.ts`). On report, append each cause (id, status, landed
   shas, introducing PR when known, landed before or after the cut) to the promotion log, kept after promotion.
5. **Review rule** (docs): a known red hosted run on the reviewed head blocks `Result: clear`. CONTRIBUTING and
   `docs/releasing.md` describe the door check once it refuses; agent-config `work-on-code` stops saying pre-push runs
   checks and says to run what the repo's publication path requires.
6. **Simulator queue** (`tools/heavy.sh` callers): agent-device and e2e simulator runners take the existing sim lane;
   find why 56 of 80 sim-lane jobs failed in 24 h and fix the cause or file it.

## Milestones

- [ ] Plan review · P0
- [ ] Door check in measure mode · C1
- [ ] Main runs not cancelled, apple timeout 30 min · C2
- [ ] Repair causes logged · C4
- [ ] Simulator queue and sim failures · C6
- [ ] Wording and review rule · C5
- [ ] Door refusing after ~20 measured PRs · C1R

## Verification

- C1: replay the door in measure mode on the merge commits of #3291, #3326, #3336, #3337, #3338, #3342 and #3351;
  each is flagged, #3354 passes. Median added time under 2 min; retry rate recorded. Refusing only after ~20 live PRs.
- C2: two landings in a row each finish a run on main. C3: the job's `timeout-minutes` reads 30.
- C4: a synthetic report writes cause lines that survive a promotion in a test fixture.
- C6: an agent-device run holds the sim lane; the sim-lane failure rate over the next 24 h against 70% today.
- After 3 days: count promotion causes that landed after the cut and were static. Target 0.

## Next

Independent plan review, then builders per change in separate worktrees; strict PRs get a separate Reviewer.
