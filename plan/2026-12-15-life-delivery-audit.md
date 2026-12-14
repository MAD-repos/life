# Life delivery audit and plan [IMPLEMENTING]

Created: 2026-12-15
Updated: 2026-12-15
Branch: t3/life-scope-app-guides
PRs: [#3194](https://github.com/eric-edouard/life/pull/3194), [#3196](https://github.com/eric-edouard/life/pull/3196), [#3197](https://github.com/eric-edouard/life/pull/3197)
Thread: 6f6831da-bfe3-4360-bc09-70253cdb6201
Worktree: life-delivery-audit

## Milestones

- [x] Trace the reported rebase and review
- [x] Measure checks and inspect Life’s workflow
- [x] Run read-only Claude diagnostics and audits
- [x] Save the recommendations and verify the plan
- [x] Amend contributor guidance and remove routine gates from the proposal
- [x] Verify and publish the amended plan
- [x] Separate Life rules and enable contributor handoff
- [x] Protect publication and scope checks
- [x] Prove reuse, recovery and direct delivery
- [x] Land the change and verify main
- [ ] Compare seven days of delivery outcomes

## Resume here

Compare the two seven-day windows around 2026-12-14 18:47:41 UTC (squash 0752e2a6d). The one-time follow-up is scheduled for December 22 at 02:10 Bangkok time.

## Outcome

The published tree matched the checked candidate. The live checkout advanced to the same revision. Follow-up documentation corrects the Voice instructions and attention evaluation timing. The iOS helper and SwiftUI tooling are optional. The contributor path uses offline attention fixtures and leaves live model checks to the maintainer. The comparison remains open.

The Markdown-only #3197 took 159.4 seconds for Swift tests alone. The check selector now treats root contributor guides in iOS and the Voice services as instructions. Keep PR admission, content scanning and instruction tests. Retain product checks for mixed changes. Track this adjustment separately in the comparison.

Disposable trials passed. An isolated clone without account credentials or private skills installed with scripts disabled, ran the three example tests and pushed a topic. Raw main was refused. A maintainer applied the patch with the same author and tree. The owner publisher ran 200 tests across 17 files and confirmed the utility change on a disposable main. On a second remote the plan alone ran scrub. Reapplying the same utility diff on top reused the existing proof, ran cases and scrub and confirmed the new head. Both 161-file diffs of #3186 produced the same proof key. The publication tests cover stale inputs, refusal and interruption. No contributor was granted access.

Review of 8ee473f3a required isolated handoff, identical checks for both writing modes and an explicit local enforcement limit. All three adopted. Raw owner writes outside the local tools cannot be prevented by a local hook.

The owner approved implementation of A through D after the amendment. Start at 89387027c. Use one strict PR for the atomic change to both producers and consumers. Keep current release protections throughout.

### Publication decision for review

Use GitHub's owner-only main rule and existing publication tools. Refuse raw main pushes without a matching active direct publication record. Restrict direct production to positively identified low-risk paths and effects. Check each outgoing commit and both sides of moves, including temporary changes. Require PRs for protected, mixed-risk or unknown paths. Check outgoing blobs for privacy even on branch pushes. Prepare checks on the exact clean candidate outside the publication lock. Inside, fetch again and verify base, head, materialized tree and proof, stopping on drift. Preserve write reconciliation. Keep GitHub head pinning and squash verification.

Use one versioned pass format in the shared Git directory. Match platform, toolchain/environment, scope and both base and head inputs, excluding only ordinary top-level plan Markdown from expensive input identity. Recheck privacy, external inputs and plan changes. Require explicit full runs to execute all steps. Never use legacy or partial records as exhaustive proof. Keep broad coverage for changes with unbounded impact. Test using synthetic repos, including the two historical PR trees.

**December 15 amendment.** The first audit proposed cleaning up instructions and improving reuse while keeping a PR and a whole landing check for production. That would still make the common case pay twice. The new target is direct delivery for routine owner changes, one set of relevant checks and no required agent choreography. Contributors bring their own tools. Life protects the result. The tradeoff is that some unrelated regressions may first appear overnight.

Audit target was `8618a1758`. Rechecked relevant policy at `89387027c`. Start with A and B together. Prioritize C immediately after, without waiting for a second contributor or a week of data. Use D to decide what to keep.

## What happened on [#3186](https://github.com/eric-edouard/life/pull/3186)

Two successful branch pushes requested landing coverage outside the publication lock. The scheduler recorded 265 seconds ending at 00:31:37 Bangkok and 282 seconds ending at 00:36:44 on December 15, both with zero queue wait. The first check included 5,994 passing tests. A [plan addition](https://github.com/eric-edouard/life/commit/8618a1758170de21852d46b704437a38da954a1c) reached main during that run.

- The PR changed 161 files, including prompts and Swift inputs. Its binary diff was identical before and after rebasing (`51c7f4fe7..179083983` and `8618a1758..c96ebf5dc`). The head trees differed only by the new plan. Both have full Darwin passes with Swift. The [scope selector](../scripts/gates/check-scope.ts) returned broad coverage for both PR diffs and non-production for the single plan. A plain push alone would still select broad tests on this PR.
- The [pass lookup](../scripts/gates/check-trees.ts) requires an exact tree. The [publication lock](../scripts/doors/publication.py) protects a final check inside `tools/merge-pr.sh --land` against participating writers. An early `HEAVY_LANE=land` branch push reserves machine capacity only. A participating docs push can still advance main. The second push's 282 seconds include transport and overlap with review. They are an upper bound on repeated work, not proven wall time savings.
- [Life’s review rule](../AGENTS.md#workflow) already leaves new reviews to the builder unless explicitly required. The [door](../scripts/doors/door-helpers.ts) validates exact revisions when full clearance is claimed. This change's [plan](https://github.com/eric-edouard/life/blob/c96ebf5dc918c7099664f561a5040d1158e100d0/plan/2026-12-14-unify-agent-replies.md#L75) called for reviewed changes. The review found a reopened draft that stayed hidden and a notification deletion limit of 100. Both were reproduced. Reuse unaffected findings and never present stale clearance as current.

## What the wider sample says

24 hours ending December 15 at 00:45 Bangkok. Local scheduler history grouped by lane using the existing inspector's direct Bun check command match. Times are seconds. The window spans changes to scheduling and review. Jobs overlap and multiple attempts can belong to one PR.

| Job                                        | Runs | Median wait | P90 wait | Median run | P90 run |
| ------------------------------------------ | ---: | ----------: | -------: | ---------: | ------: |
| Default check                              |  168 |          27 |      294 |         87 |     209 |
| Landing check                              |  105 |           0 |      118 |         93 |     195 |
| Light check                                |   95 |           0 |        0 |          3 |       6 |
| Git push explicitly using the landing lane |   22 |           0 |      191 |        141 |     300 |

Of 368 direct check jobs, 97 exited nonzero and used 9,436 seconds. Separate cancellations, genuine failures and infrastructure failures before drawing conclusions. The 22 outer pushes include 12 from the #3186 worktree. Keep wrappers separate from checks. Existing MCP totals for the prior seven-day window included 1,043 direct checks across five observed days with a 72-second median run and 105-second P90 wait.

Only one pair of 293 retained whole Darwin pass records matched outside the top-level plan directory with equal Swift flags. It was the reported pair. This comparison misses failed and unrecorded attempts and has no time denominator. In the same 24-hour Git window, 40 of 50 main changes touched production, two of those selected broad branch coverage, and three of the ten non-production changes touched plans alone. See the earlier [parallel delivery analysis](../docs/research/2026-12-13-verification-and-merging/synthesis.md) for separate historical examples.

## A. Give Life and each contributor separate responsibilities

Keep [AGENTS.md](../AGENTS.md) short. Explain the product, architecture, data invariants, prohibited actions, owner approvals and how to find applicable checks. Put contributor instructions in one place. Retire duplicated process from [builders.md](../docs/builders.md), [operations](../docs/operations.md#the-check) and scoped rules. Keep precise recovery steps for uncertain writes.

Remove Life's dependency on private skills, including for planning, model choice, independent verification and reporting. Each contributor chooses their editor, agent, review strategy, task tracking, parallelism and communication. The owner's Agent Config continues to apply independently. Keep shared machine resource limits in the scheduler. Remove prescriptions about builder counts, session identity, waiting loops and report length.

## B. Let another contributor work from a clean clone

Write a short `CONTRIBUTING.md` with setup, synthetic examples, relevant local commands, expected evidence, how to submit a PR and what only a maintainer can do. Keep the setup useful to a human with no agent. Use ordinary Git attribution. Remove mandatory agent trailers and reviewer model, family and session fields from [the merge checks](../scripts/doors/door-helpers.ts) and their fixtures.

Use fork or private patch handoff only. Release secrets and unrestricted tags make contributor write access unsafe today. Keep owner-only publication. For forks, document the current [same-repository restriction](../scripts/doors/publication.py) and a maintainer handoff that preserves authorship and the reviewed diff. No automatic execution of contributor code with owner data, secrets, signing tools or privileged runners. Use synthetic fixtures in isolation. A maintainer first inspects changes, including dependency and script changes, before promoting a trusted revision. Report unavailable private checks as unverified.

**Acceptance test.** From a fresh clone with no private skills, T3, personal data or credentials, make a small fix and run the relevant synthetic checks. Demonstrate the PR handoff with a disposable remote. Verify the contributor cannot publish to main or access private release steps. No new contributor platform or CI migration.

## C. Make routine owner changes cheap

**Target for a small reversible fix.** One fast-forward publication, zero mandatory PRs, zero repository-mandated agent calls, zero full suites, one relevant check per changed input. Commit and checkpoint freely. A branch push should be cheap enough to use as a backup. No new risk form, server or permission prompt.

| Change                                     | Proposed blocking work                                                                                                                                                |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ordinary plan or reference prose           | Scan outgoing content for credentials and private data. Run a document check only if affected. No app checks, baseline scan, heavy slot or PR.                        |
| Owner's bounded fix, test or UI adjustment | Direct to main by default. Check affected types, lint, behavior, contracts and builds once. A presentation edit can require a focused UI check. No blanket app build. |
| Contributor change                         | PR plus maintainer acceptance. Same relevant technical checks, with trusted checks completed by the maintainer. No agent metadata or required second model.           |
| Protected or unclear impact                | Keep the protected PR path, actual approvals and relevant safety checks. Run broad coverage when the impact cannot be bounded.                                        |

Apply the highest risk across the full outgoing range, including moves, deletions and intermediate commits. Protect permissions, data access, external sends, persistent writes, migrations, runtime prompts, dependencies, checks themselves, signing and publication. A Markdown prompt or a one-line change to a gate can be consequential. Use the existing scope rules and actual effects. Keep direct pushes fast-forward only and limited to the owner. No blanket bypass.

### Gates to remove or narrow

1. **Stop checking every checkpoint.** Drop the pre-commit suite instruction. Keep fast staged formatting. Strip product tests and builds from ordinary branch pushes. Retain outgoing content checks before data leaves the machine. Move required behavior checks to publication if no matching proof exists. The existing publication commands must enforce required proof even when a hook is missing.
2. **Remove routine PR ceremony.** Extend the existing [direct publisher](../tools/push-main.sh) to bounded owner work. Remove mandatory plans, model-based epic signoff, review formatting, PR prose, issue-link and regression-ID rituals as generic merge blockers. Preserve real unresolved blockers, regression coverage, explicit owner holds and proof before closing work. Never convert an optional review into a prerequisite for a fast path.
3. **Replace whole-suite landing with affected checks.** Use the [current selector](../scripts/gates/check-scope.ts) for both direct and PR publication. Account for generated files, wire fixtures, prompts, Swift file reads and other non-import dependencies. Stop running unrelated voice, Swift, design, infrastructure, architecture and baseline checks. Enforce affected invariants. Keep the exhaustive suite, repository-wide debt scans and broad end-to-end coverage in existing nightly QA or on explicit request.
4. **Drop fixed repetition.** Retire automatic ten runs for new tests and three for edited tests. Run once by default. Investigate a credible race or flaky failure with targeted repetitions. Move unrelated timing budgets and flake hunts out of the merge path. Stop forcing deletion of unrelated slow tests. A relevant failing assertion still blocks. A retry cannot erase it. Show the failed step and narrow reproduction, replacing the obsolete “rule 13” message.
5. **Stop invalidating unaffected work.** A new SHA alone triggers reassessment. Preserve review findings and reuse matching results. Recheck changed inputs and external state. A plan-only rebase like #3186 should run the privacy and publication checks without replaying 5,994 tests. Confirm identical relevant inputs, scope and environment, including the base-relative diff. Reuse only when the existing records can support that conclusion. If uncertain, check the affected area or fall back to broader coverage. Never relabel stale clearance or copy a pass to another tree.
6. **Shorten the publication lock.** Prepare expensive evidence before taking the shared turn. Under the lock, refresh the target, validate the resulting change and evidence, perform the required final checks and confirm the write. Release the turn before any expensive retry. A concurrent relevant change invalidates its affected proof. Keep the shared heavy slot, exact publication identity, remote confirmation and uncertain-write recovery.

### Fix evidence gaps before trusting faster paths

- A targeted landing skipped some targets but could record the same flags as an exhaustive run. A disposable fixture showed the reader selecting light work for `--full --unless-passed` after a simulated targeted pass. Make explicit `--full` exhaustive. The plain nightly run was not implicated. Align [selection](../scripts/gates/check-trees.ts), [execution](../scripts/gates/check.ts) and [merge proof](../scripts/doors/merge-pr.ts). Scoped evidence must describe its actual coverage. Discard incompatible old records.
- [Pre-push](../.githooks/pre-push) inspects outgoing main paths but runs checks on the checkout. Bind checks to what is actually being published. Exercise different refs, multiple refs, deletes, tags, dirty inputs and changed bases against a disposable remote. No false merge was observed.
- [Automatic releases](../docs/releasing.md) can follow main after ten quiet minutes, before nightly QA. Preserve required pre-release checks, health probes, signing isolation and recovery. Never defer a check needed to prevent live data loss, unauthorized action or exposure until after deployment.

**Rollout.** Use current strict delivery rules for changes to safeguards. Inspect the concrete trust decision independently before changing it. First prove publication checks cover every input currently checked only on push. Then remove redundant branch work, narrow landing checks and enable bounded direct delivery. Remove obsolete rules and tests in the same change as their replacements. Use existing commands. Avoid adding a second checking system. Do not trade repeated suites for a new mandatory approval chain.

**Prove it.** Replay the #3186 pair offline. The plan-only rebase should preserve expensive results. Change a wire fixture, dependency, protected path or required test and demonstrate that stale proof is rejected. Exercise a concurrent main update, a missing hook and an interrupted write. Verify ordinary prose stays light and a routine production fix reaches the intended revision with no PR. Test on disposable targets before any live cutover.

## D. Check whether delivery actually improves

Use existing scheduler, Git, review, merge and release records for the seven days before and after each material rollout. Include direct updates in the denominator. Compare like changes by risk and platform. Measure request-to-delivery median and P90, queue time, expensive runs per change, model use, interventions, reopened work, regressions and distinct problems caught by each remaining gate. Keep overlapping work separate and unknowns explicit. A lower PR count alone proves nothing.

Restore the specific safeguard immediately for a false pass, lost approval, unsafe publication or missed critical regression. If routine quality slips, inspect the escape and restore the narrowest check that would have caught it. Compare delivery times again. No new audit service or scheduled agent.

### Comparison record

Use the squash time of this plan’s implementation on main as the cutover. Compare the seven days immediately before and after that instant in the existing workflow inspector. Keep this snapshot as a cross-check in case local history rolls off. The initial seven days ending 2026-12-14 18:00 UTC produced the following in the local coverage database and Git.

| Signal                                                                         | Sample |  Median |      P90 |
| ------------------------------------------------------------------------------ | -----: | ------: | -------: |
| Life check queue                                                               |  1,046 |     0 s |    105 s |
| Life check execution                                                           |  1,046 |    72 s |    202 s |
| Life thread creation to PR merge                                               |     40 | 5,336 s | 18,329 s |
| Observed checks per uniquely matched PR worktree                               |     22 |       6 |       13 |
| Fresh input plus output tokens per measured delegated task on a Life PR parent |     72 |  98,968 |  326,834 |

Git showed 578 first-parent commits, 170 without a PR suffix and zero explicit revert subjects. Count commits separately from deliveries. Use the local push ranges in `life-pushed-main` and verified squash trailers to identify updates. One fast-forward can contain several commits. Missing traces stay unknown. The inspector covered 210 Life PRs, 202 classified as code. Its 176 Life reviews included 61 blocked, 35 clear, 80 unknown and only one tagged finding. A blocked review alone cannot establish a distinct defect.

Reproduce using `workflow_insights` brief for Life job timings and the local `coverage.sqlite` tables. Filter deliveries and review metadata to eric-edouard/life. Use nonempty born and merged timestamps for the thread proxy. Match jobs of kind check and light by unique worktree within each thread interval, excluding intervals starting before the first observed job. Match tasks via gate_tasks.parent to distinct Life delivery parents and require a duration and complete usage. Scheduler data covers only five active dates. Exclude enclosing pushes from check time. For both windows separate direct and PR changes by affected paths and platform, compare release incidents, explicit reverts and confirmed fixes, and sample actual interventions and reopened work where traceable. Mark missing request times, owner interventions, retry reasons and uncaptured regressions unknown. Do not infer performance gains from missing samples.

## Audit scope and handoff

Claude Code 2.1.346 ran `claude doctor`, `/doctor`, `/doctor prompt-audit`, `/claude-api prompt-audit` and `/claude-api harness-audit` read-only. Installation passed. The scoped reviews covered Life developer rules, tooling feedback and delivery machinery. No product prompt, private memory, global session or runtime audit. Two Swift testing skill manifests exist, with no demonstrated impact on merge times. The audits did not identify a need for another mandatory agent or a model override.

Preserve audit findings as historical evidence. Record deployment and the comparison window at publication.
