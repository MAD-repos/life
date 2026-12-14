# Life delivery audit and plan [PAUSED]
Created: 2026-12-15
Updated: 2026-12-15
Branch: t3/life-delivery-audit
Thread: 6f6831da-bfe3-4360-bc09-70253cdb6201
Worktree: life-delivery-audit

## Milestones

- [x] Trace the reported rebase and review
- [x] Measure checks and inspect Life’s workflow
- [x] Run read-only Claude diagnostics and audits
- [x] Save the recommendations and verify the plan

## Scope

Audit Life's development workflow. No implementation, changes to checks or intervention in active PRs.

**Start here after approval.** Remove repeated work before expanding caching. First clarify when to check, review and land. Then fix the evidence gaps below. Keep the existing publication lock and independent judgment on consequential changes. Audit target was `8618a1758`. Refresh the baseline before implementation.

## What happened on [#3186](https://github.com/eric-edouard/life/pull/3186)

Two successful branch pushes requested landing coverage outside the publication lock. The scheduler recorded 265 seconds ending at 00:31:37 Bangkok and 282 seconds ending at 00:36:44 on December 15, both with zero queue wait. The first check included 5,994 passing tests. A [plan addition](https://github.com/eric-edouard/life/commit/8618a1758170de21852d46b704437a38da954a1c) reached main during that run.

- The PR changed 161 files, including prompts and Swift inputs. Its binary diff was identical before and after rebasing (`51c7f4fe7..179083983` and `8618a1758..c96ebf5dc`). The head trees differed only by the new plan. Both have full Darwin passes with Swift. The [scope selector](../scripts/gates/check-scope.ts) returned broad coverage for both PR diffs and non-production for the single plan. A plain push alone would still select broad tests on this PR.
- The [pass lookup](../scripts/gates/check-trees.ts) requires an exact tree. The [publication lock](../scripts/doors/publication.py) protects a final check inside `tools/merge-pr.sh --land` against participating writers. An early `HEAVY_LANE=land` branch push reserves machine capacity only. A participating docs push can still advance main. The second push's 282 seconds include transport and overlap with review. They are an upper bound on repeated work, not proven wall time savings.
- [Life’s review rule](../AGENTS.md#workflow) already leaves new reviews to the builder unless explicitly required. The [door](../scripts/doors/door-helpers.ts) validates exact revisions when full clearance is claimed. This change's [plan](https://github.com/eric-edouard/life/blob/c96ebf5dc918c7099664f561a5040d1158e100d0/plan/2026-12-14-unify-agent-replies.md#L75) called for reviewed changes. The review found a reopened draft that stayed hidden and a notification deletion limit of 100. Both were reproduced. Reuse unaffected findings and never present stale clearance as current.

## What the wider sample says

24 hours ending December 15 at 00:45 Bangkok. Local scheduler history grouped by lane using the existing inspector's direct Bun check command match. Times are seconds. The window spans changes to scheduling and review. Jobs overlap and multiple attempts can belong to one PR.

| Job | Runs | Median wait | P90 wait | Median run | P90 run |
| --- | ---: | ---: | ---: | ---: | ---: |
| Default check | 168 | 27 | 294 | 87 | 209 |
| Landing check | 105 | 0 | 118 | 93 | 195 |
| Light check | 95 | 0 | 0 | 3 | 6 |
| Git push explicitly using the landing lane | 22 | 0 | 191 | 141 | 300 |

Of 368 direct check jobs, 97 exited nonzero and used 9,436 seconds. Separate cancellations, genuine failures and infrastructure failures before drawing conclusions. The 22 outer pushes include 12 from the #3186 worktree. Keep wrappers separate from checks. Existing MCP totals for the prior seven-day window included 1,043 direct checks across five observed days with a 72-second median run and 105-second P90 wait.

Only one pair of 293 retained whole Darwin pass records matched outside the top-level plan directory with equal Swift flags. It was the reported pair. This comparison misses failed and unrecorded attempts and has no time denominator. In the same 24-hour Git window, 40 of 50 main changes touched production, two of those selected broad branch coverage, and three of the ten non-production changes touched plans alone. See the earlier [parallel delivery analysis](../docs/research/2026-12-13-verification-and-merging/synthesis.md) for separate historical examples.

## Proposed work in order

### 1. Remove conflicting instructions and premature landing runs

Keep [AGENTS.md](../AGENTS.md#boundaries) short and make [builders.md](../docs/builders.md#the-check) the one place for the workflow. Replace the strict pre-commit blanket command with focused proof while editing and a required hook check on the committed tree. Dirty runs cannot earn a reusable pass and pre-commit formatting can change the inputs. Preserve missing-hook fallback and required checks before publication.

Use focused tests while iterating. Push normal branches with the existing scope selector. Ask for review on a specific remaining risk or requirement. Resolve known blockers before expensive final checks. Reserve landing for the ready PR through the existing serialized command. Correct [operations guidance](../docs/operations.md#the-check) and the [missing-proof message](../scripts/doors/merge-pr.ts) that encourage an extra landing push. Keep the lock out of review and editing. On broad diffs measure both branch and landing runs to ensure the new sequence actually reduces work.

On failure show the failing step, log and narrow retry. Replace the dangling “rule 13” in [check-runner](../scripts/gates/check-runner.ts) with the real guidance. Keep uncertain-write reconciliation mandatory. Exercise an ordinary edit, a failing test, a docs-only change, a concurrent docs push, a stale claimed review and a genuine blocker.

### 2. Correct the meaning of a pass before expanding reuse

- A targeted landing can skip design, infrastructure and unaffected Swift targets while recording full and Swift flags. In an isolated Git fixture the existing reader selected the light lane for `--full --unless-passed` after a simulated targeted landing record. Cold and dirty controls selected heavy work. Prefer making explicit `--full` exhaustive even with reuse requested. Plain nightly `--full` was not implicated. Verify the distinction across [selection](../scripts/gates/check-scope.ts), [execution](../scripts/gates/check.ts) and the merge door.
- [Pre-push](../.githooks/pre-push) inspects outgoing main paths but runs checks on the checkout. A different pushed ref can be checked against the wrong inputs. No false merge was observed. Reproduce with a local bare remote and test multiple refs, tags, deletes and dirty trees before restricting pushes. Preserve release workflows and the final head, base and squash-tree checks.

### 3. Measure before adding a rebase shortcut

Compare matched PRs for a week with existing scheduler, review and merge records. Track request-to-merge times where known, median and P90 queue and run time, expensive attempts per PR, verified repeat causes, reviewer catches, regressions, interventions and tokens. Separate broad prompt changes, Swift and ordinary code. Compare non-overlapping intervals. Missing outcomes remain unknown.

If repeated plan-only invalidations still materially delay delivery, first replay them offline. Require unchanged PR inputs and coverage, ordinary plan Markdown only, clean trees and equivalent environment. Recheck external inputs, privacy, baselines, cases, voice eval and the actual merge result. Any ambiguity, relevant input change or missing proof requires the normal gate. Never copy a pass to a different tree or widen the exception to arbitrary docs. Keep the single heavy slot. Defer new schedulers, CI migrations and cache infrastructure.

Use a strict PR for gate changes. Review consequential changes to what is trusted before implementation. Roll back individual changes for missed failures, stale evidence, unsafe publication or increased end-to-end time. Preserve regression cases, local signing boundaries and live target proof.

## Audit scope and handoff

Claude Code 2.1.346 ran `claude doctor`, `/doctor`, `/doctor prompt-audit`, `/claude-api prompt-audit` and `/claude-api harness-audit` read-only. Installation passed. The scoped reviews covered Life developer rules, tooling feedback and delivery machinery. No product prompt, private memory, global session or runtime audit. Two Swift testing skill manifests exist, with no demonstrated impact on merge times. No new mandatory review, regression metadata gate or model override recommended.

The next authorized action would be the instruction cleanup in step 1. This plan alone authorizes no rollout.
