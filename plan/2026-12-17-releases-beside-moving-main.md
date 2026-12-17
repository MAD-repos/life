# Releases that come out while main keeps moving [RESHAPE]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/releases-beside-moving-main
PRs: none yet

## Objective

When the owner says "release", a release comes out. Main never stops for it.

The owner's model, 17 Dec 2026: main is always a moving target and the full suite on it will always find something
broken. Repairers keep it from drifting while work keeps landing at full speed. Releases have to come out anyway.

## The flaw

A failed candidate is repaired on main, then the promoter pins **main's tip** again for "ONE combined recheck that
includes later work" (`docs/releasing.md` "Recheck"; `endRound` in `promotion-repair.ts` returns to `idle`, then
`startBatch` and `pinCandidate` in `promotion.ts` take `tips.main`). A candidate can therefore gain new failures each
round, and only passes if main happens to be fully green at that moment.

`tools/promote.sh release` also refuses unless the promoter is `idle` (`release-cut.ts`), although production's tip was
already verified. A repair in progress blocks shipping a version that passed.

## Evidence so far (UTC, 16 and 17 Dec)

| Candidate | Run | Result | Landings since the previous pin |
| --- | --- | --- | --- |
| fc85b69b87 | 49889144181 | failed, 4 groups | |
| b6208b00e1 | 49942207735 | cancelled, four server failures already logged | 45 |
| 781a111060 | 49945265646 | passed | |
| e37c03061b | 49948466030 | passed, v0.9.0 | |
| 44494f88ee | 49985768049 | failed, static | |
| 33042bdd08 | 49990100076 | failed, static (Apple cancelled) | 3 |
| 85ded6f0bf | 50018225750 | passed, v0.9.1 | 25 |
| aee2bd913a | 50024024026 | failed, server and static | 5 |
| f21c1bd343 | 50036256837 | failed, static, server, Apple | 18 |

## M1 independent review, 17 Dec, base 4b5909ac41

**Reshape before building.** Keep production on main history. Dispatch the earliest first-parent main
snapshot containing all reported fixes, immediately, including for autofix. Persist that SHA through
restart and approval. If ancestry, tracing or the production base changed, reconcile and re-cut safely.
Allow a minor release of the verified production tip during repair, preserving the publication lock,
pause ownership, exact-tip revalidation at tagging, uncertain-write recovery and public approval.
Keep existing escalation until there is evidence to change it. Measure the next batches before adding picks.

I compared the common Git directory's promotion log and saved failure bundles with first-parent history,
checked all nine run IDs above with gh run view and read the failed job logs for the cancelled run and
50036256837 (the saved early bundle only had static). Times below are UTC. I used a disposable clone
with synthetic tests. No hosted run, local promotion gate or approval was claimed for a hypothetical tree.

### What changed between checks

Count one failing static step, one named server test or one SwiftLint step as one signal. A cancelled
job is unknown. A repeated gate with different offending content counts as new. Signals share causes.

* **16 Dec, fc85 to b620 to 781a.** Four groups failed initially, with 22 entries in failing-tests.txt.
  The next run was cancelled, but four server assertions already failed on the RootView layout change
  in #3323. One repair regression, fixed by #3324 alone, then all groups passed. No reliable complete
  pick list survives the manual round. In main order, #3288 conflicted because it fixes a test from
  later #3285. Excluding that, eleven proposed picks applied (7039cc9c, 433ec8ea, 28c1eac0, 453fadd2,
  606a6979, 070cd7a4, d14770da, 07e63651, 7c592637, 1dc477d1, a763bb02), then #3289 conflicted
  in release-main-fixture.ts changed by #3277 and #3278. No defensible pass estimate from picks.
  Dispatch 19:49 to promotion 01:04 took 5h15. The separate 01:12 to 01:21 pass supplied v0.9.0.
* **17 Dec, 4449 to 3304.** One initial naming failure. #3329 applied cleanly and was itself the
  next main snapshot cd6d95b7. Its naming check passed locally. The two later landings brought three
  new signals (changed naming digest, duplicate state structure and workflow YAML). Apple was cancelled.
  #3335 and #3346 addressed those static failures. Pinning the fix would have excluded both later
  landings with identical content to a pick. Actual dispatch to promotion 05:42 to 09:31, patch tag
  09:40. At the observed 06:13 recheck, a passing 9 to 17 minute cycle like the three successes
  would finish around 06:22 to 06:30, roughly three hours earlier. Conditional on all checks and approval.
* **17 Dec, aee2 to f21c.** Initially four static steps (dupes, fallow, naming, formatting) and
  three tests (prompt docs, phone copy, settings wire). The next run had eight signals. Seven came
  with other work. #3367 introduced the Settings lint and copy changes, instructions.lock, direct
  preference semantics and tool budget pressure. #3378 introduced the fixture type errors and a
  fresh retired name in the Vault plan. The eighth was #3369 removing the MESSAGE constant.
  Across these two completed red rechecks, **10 of 11 signals were imported, one was repair-induced,
  zero were confirmed unchanged failures**. This is not eleven independent bugs. The cancelled b620
  run is separate. Earlier pinning still includes anything landing before the last required fix.

### Counterfactual tested

All eight picks #3362, #3363, #3364, #3368, #3369, #3371, #3372 and #3373 applied cleanly to aee2.
The actual main commit at #3373 (85239e85, 10:11) also includes four intervening landings and excludes
six subsequent ones. Both trees passed tools/life-naming.py --check-all. Both scored 21/22 on the
same five Bun test files (behaviour-baseline, ui-copy, direct, mcp-descriptions and derived-stores).
Both failed only MESSAGE. Adding #3388 to the picked tree produced 22/22. Reverting #3369 applied
cleanly but restored the original forbidden dependency. It is also outside production..cut.
Dropping the original feature on this evidence would be unjustified. No other original cause was
shown to persist. The 09:46 batch was still red after the 10:54 dispatch. #3388 landed at 11:04,
so even a picked follow-up could only plausibly finish around 11:14 to 11:22 at observed speeds
with immediate dispatch. No full pass or public release time can be inferred.

### Why change decisions 3, 6 and 7

Replaying a diff proves content, never authorization. A handmade commit can have that tree. A
later reverted landing could be selected again, a safeguard reverted, or a fix separated from its
prerequisite. Neither a trailer nor clean Git application proves review of that combination.
A history-only merge also records omitted work as integrated. It must never swallow a subsequent
emergency change. publication.py sync and scripts/gates/outgoing.ts both require a real merge tree.
Keep both. Defer a change by selecting an earlier complete snapshot or revert it through main's
reviewed door. Shipping existing production alone protects availability but cannot advance freshness.
More frequent tip checks still admit intervening failures. Pinning the repair boundary avoids creating
new off-main commits, remote staging refs, special folds and empty batches. It does not guarantee
progress if defects arrive before the last fix. Track those separately from post-fix arrivals.

For M2 to M5 replace the pick and fold cases below with rehearsal checks for later broken landings,
out-of-order and missing fixes, an intervening failure, restart, exact verifier approval, autofix,
a moved production base, emergency sync and release races. Keep #3397 then #3408 as the intended
base after the v0.10.0 hold. Await agreement before implementation.

## Target

| | Job | May be broken |
| --- | --- | --- |
| Main | Takes every reviewed landing, never frozen for a release | Yes |
| Repair | Fixes main through its normal door, continuously | |
| Candidate | One cut of main, plus only the fixes for its own failures | Until it passes |
| Production | The last candidate that passed in full | No |
| Public release | Production, published on the owner's word | No |

## Original decisions under review (superseded pending agreement)

1. **A candidate is cut once.** State keeps `cut` (the main commit) beside `candidate` (the commit being verified).
   Only a new batch moves `cut`.
2. **Fixes land on main first, then are picked.** The coordinator's report already names the landed commits per cause.
   The promoter applies exactly those to the candidate, in main's order, with a trailer naming the source commit. The
   deterministic autofix takes the same route. No agent writes to the candidate by hand.
3. **Fix or drop, after one round.** A cause that is still failing, or whose fix does not apply cleanly, is removed by
   reverting the landing that caused it, when that reverts cleanly and is not a security or data-loss fix. The
   coordinator names that landing in its report. Otherwise the candidate is abandoned and the next one is cut from
   current main. The change stays on main and its repair continues there.
4. **Abandoning is normal, not an alarm.** The owner is mailed only after three abandoned candidates in a row. Today's
   escalation stops the promoter until someone resumes it; that stays only for states it cannot recover from.
5. **The exact commit is verified.** A candidate with picks is a new commit: full hosted run, local checks and, for
   verifier changes, an approval bound to that commit. Nothing about what production requires gets weaker.
6. **Production accepts only traceable candidates.** `publication.py promote` requires today that the candidate is on
   main. It becomes: `cut` is on main, production is an ancestor of the candidate, and every commit in
   `cut..candidate` is a promoter-made pick of a landing on main or a revert of a landing in `production..cut`. The
   publisher proves this from Git by recomputing the pick or revert, never from a trailer or the state file alone.
7. **The fold must not undo work on main.** After such a promotion, production holds commits main lacks. Folding a
   revert with today's merge would silently remove the feature from main. Promoter-made commits fold as history only
   (main's tree unchanged, two parents). A real emergency fix on production still merges its content. If both are
   waiting, they fold in that order.
8. **Release ships what passed.** `tools/promote.sh release` works from production's tip in every phase except while a
   production or tag write is in flight. It prints the landings on main that this release does not contain.
9. **Pre-release rules apply.** No compatibility path for the old state shape: install it while the promoter is idle.

## Not in this plan

- Which lint rules block (the style split is its own work, #3411).
- Letting a verifier approval carry over to a later candidate. It would save minutes and it loosens a gate: the
  owner's decision, only if M1 shows it matters.
- A second pipeline, a long-lived release branch or a new scheduler.

## Milestones

- [x] Replay the record and review this plan · M1
- [ ] Cut once, pick fixes, drop or abandon · M2
- [ ] Traceable publish and history-only fold · M3
- [ ] Release in any phase, listing what is left out · M4
- [ ] Docs and glossary · M5
- [ ] Independent review, landing after v0.10.0 is promoted, first live batch · M6

### M1: what the replay has to answer

For each failed round above, from the saved evidence and the hosted logs:
- Which causes were already in the first cut, which came with later landings, and which were a failed or new repair?
- With the same repairs picked onto the first cut, would they have applied cleanly, and would that candidate have
  passed? Where cheap, build that candidate and run the failing checks instead of reasoning about it.
- Which failures would have led to a drop, and was the revert clean?
- How long would each release have taken, compared with what happened?

If the replay shows this design would not have shipped sooner, change the design before building.

### Checks that would expose a wrong result

Extend the promotion rehearsal with these cases:
- Main gains a new failure every round while the candidate still promotes.
- A dropped landing is absent from production, present on main after the fold, and back in the next candidate.
- A picked fix is neither duplicated nor conflicted by the fold or by the next batch's fast-forward.
- A pick that conflicts, and a revert that conflicts, abandon cleanly.
- An emergency production PR still reaches main, also when promoter-made commits are waiting to fold.
- A hand-made commit on the candidate, or a pick whose content differs from its source, is refused by the publisher.
- A restart at every new step resumes without a second pick, push or tag.
- `release` works while a batch is repairing, and refuses during a production or tag write.

## Docs to change

`docs/releasing.md` (a short "How main, repairs and releases fit together" at the top of Promotion, the Recheck step,
"Each release"), the glossary (main, production, promotion, candidate, fold), and one line each in `CONTRIBUTING.md`
and `AGENTS.md`: nobody freezes main for a release, and a candidate takes only its own fixes.

## Rollout

The promoter runs production's own copy, so this takes effect only once promoted (`docs/releasing.md`, "Bootstrap").
Land it after v0.10.0 is promoted, coordinate with #3408 and #3397 which touch the same files, then watch the first
live batch through to production. Undo is a revert PR while the promoter is idle.
