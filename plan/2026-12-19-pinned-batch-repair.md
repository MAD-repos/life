# A failed batch is repaired on its own snapshot [IN PROGRESS]

Created: 2026-12-19
Branch: t3/pinned-batch-repair
Work-Outcome: pinned-batch-repair | reliability | developer_tooling

Main keeps merging at full speed. A failed promotion batch stops tracking main: its recheck verifies its pinned
snapshot C plus only its own fixes, picked onto C, so new breakage on main can't enter it. Production takes that
tree, then folds back into main as an emergency fix already does. The next batch starts from main's tip and repairs
what broke there.

## Why

18 and 19 Dec: 26 failed promotion runs, production stuck from 18 Dec 14:11. Each round's fixes landed on main and the
recheck pinned the first main snapshot holding them, which also held every landing of that hour, some broken. Every
round fixed all its causes and still hit the 4-round cap twice.

## Decisions

- **D1 · 2026-12-19 · Owner.** "I want to keep moving on main … keep merging as fast as possible … if there's a
  promotion … we just fix that one up until it's promoted and all of the rest can stay broken and keep being repaired
  in the meanwhile in the background." This relaxes the 16 Dec rule that production only takes main snapshots:
  production may take C plus picks of main commits, verified in full, folded back after.
- **D2 · Agent.** Picks are plumbing, no worktree: `git merge-tree --write-tree --merge-base f^ S f`, then
  `commit-tree -p S` with the fix's message and a `Picked-from-main: <f>` trailer. Fixes go in main's first-parent
  order; one already in C is skipped.
- **D3 · Agent.** Fallback, never a stall: a pick that conflicts, a fix that is a merge or off main's first-parent line,
  or production moving (an emergency fix) since the pin takes today's path (the first main snapshot holding all
  fixes) for that round.
- **D4 · Agent (plan review).** The publisher admits a candidate that descends from production and whose first-parent
  line reaches a main commit; the evidence for that exact tree is what gates the push. The pre-push hook already asks
  only for ancestry from production and the promoter's verified evidence; unchanged.
- **D4b · Agent (plan review).** The fold: when every production commit main lacks is a pick whose `Picked-from-main`
  source is on main, the fold commit takes main's tree as is (its content is already there; a 3-way merge can conflict
  when two rounds touched the same lines). `assertProductionFold` admits exactly that shape too. Any other production
  commit (an emergency fix) folds by Git's own merge, as today.
- **D4c · Agent (plan review).** State keeps the original pin (`pinned`) apart from the patched candidate; each round
  rebuilds the picks from the pin and persists the patched sha (commit-tree is not deterministic across runs).
- **D5 · Agent.** The patched candidate exists only in the promoter's checkout (a local ref,
  `refs/life-promotion/picked`, keeps it from gc until the batch ends or falls back). At dispatch `startRunOn` always
  deletes the `promote/v<version>` branch through the API, then pushes the candidate there instead of creating the
  branch (no ruleset covers `promote/*`); the push is bounded at 5 minutes, and a refused or timed-out push is an
  infrastructure failure that retries the same candidate. Local private checks run on it as on any candidate. Tags,
  approval range (C..S narrowing an approval of C) and fold are unchanged.
- **D6 · Agent.** Escalation is per cause (two failed attempts), as today. The 4-round batch cap was the symptom of
  main leaking in; it becomes a safety cap of 8 rounds.
- **D7 · Agent.** The coordinator's brief: reproduce on the pinned candidate, land each fix on main as its own
  commit, self-contained on the pin (no helper main added since), and report the main commit that fixes a cause even
  when another builder landed it.
- **D8 · Agent (plan review).** Bootstrap: production runs its own promoter, so this change takes over through the
  documented bootstrap (`docs/releasing.md`, "Bootstrap"): `step` from a clean worktree at the reviewed main commit,
  which repairs today's stuck batch by picks and promotes it.

## Milestones

- [x] Plan review (changes needed: bootstrap, fold conflict, state fields; folded in as D4b, D4c, D8)
- [x] Picked recheck + publisher admission + brief + caps, with tests
- [x] Rehearsal: main keeps breaking during repair and the batch still promotes C + fixes; overlapping fixes fold; a conflicting pick falls back; an emergency move mid-recheck; a restart keeps the patched sha; the next batch after the fold
- [x] Docs: `docs/workflow.md`, `docs/releasing.md`
- [ ] Independent strict review, land, then the live batch uses it
