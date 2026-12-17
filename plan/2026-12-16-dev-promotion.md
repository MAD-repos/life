# Let builders move on while Life verifies releases [IN PROGRESS]

Created: 2026-12-16
Updated: 2026-12-16
Branch: t3/life-dev-promotion
Work-Outcome: main-delivery | performance | developer_tooling
Work-Outcome: verified-promotion | hardening | infrastructure
Work-Outcome: personal-dev-builds | improvement | developer_tooling

A builder shows the requested behavior, lands on main and takes another task. One background promoter earns the right to move production, which releases ship. The owner can try a chosen main revision on Mac and iPhone before that, and return to stable.

## Decisions

- **D1 · 2026-12-16 · Owner.** No dev branch. Main is the fast branch; a `production` branch gets only verified snapshots and drives releases. Production's own commits (an emergency fix) fold back into main. His message was cut off after "folded into main when"; read as: when production has commits main lacks. Confirm.
- **D2 · 2026-12-16 · Owner.** Avoid conflicts with #3257; stacked on it, then rebased once it and #3264 landed on main.
- **D3 · 2026-12-16 · Agent.** Commits no door admitted (GitHub's merge button, as #3257 and #3264 landed) are listed, never blocking, like merge-trace: a repair agent can't rewrite history, and full verification plus the verifier-change approval still cover the range.
- **D4 · 2026-12-16 · Agent.** GitHub already closes issues when a PR merges into main (the default branch); the promoter does no issue closing.
- **D5 · 2026-12-16 · Agent.** The full landing check stays only for emergency PRs to production. Main PRs land on a focused review of the exact head plus a `Proof:` line.
- **D6 · 2026-12-16 · Owner (via coordinator).** Cheap batched repairs, before activation:
  - One pinned candidate per batch (every 30 min when main changed). Healthy batches make zero model calls except a required independent approval.
  - Infrastructure failures retry separately and never count as a repair attempt.
  - A failed batch collects every failure, log and relevant diff, keeping private evidence local. Safe deterministic autofixes (format, lint `--write`) run first, without a model.
  - The remaining failures go to ONE Neon coordinator per batch. It groups failures by root cause, with one repair per cause and at most four concurrent workers on independent changes, isolated and coordinated on overlapping files.
  - Routing goes through the model-router at dispatch: Hydrogen for mechanical lint, simple types and stale fixtures; Neon for broken tests and integration regressions; Opus or Astra only for hard architectural failures. No paid fallback, and the private routing config stays outside Life.
  - A verifier or gate change still needs an independent Astra approval tied to the exact candidate.
  - Persisted `repairing` state records the batch, workers, attempts and outcomes. Main keeps admitting work. A main move is never mistaken for repair completion and never starts a new batch mid-repair.
  - Restart, lost responses and failed launches are reconciled without duplicate workers or getting stuck.
  - Two real failed attempts on a cause trigger an escalation with evidence, and the automatic loop stops.
  - Repairs never weaken tests or gates, drop regression cases, or change intended behavior.
  - Each repair is focused, proved and lands through main. One combined verification batch includes later work, and only that exact snapshot reaches production.
  - Synthetic regressions cover concurrent main movement while repairing, deduplication, bounded routing, restart and launch failure, and the combined recheck.

- **D7 · 2026-12-16 · Owner (via coordinator).** Operating model:
  - Main IS the dev branch. Reviewed work with proof lands there without waiting for CI, cache, cleanup, promotion or devices.
  - Personal Mac and iPhone delivery follows main directly. The Continuous Delivery thread (54f83b8d) owns implementing and activating it, including the live checkout.
  - In parallel, this thread verifies pinned batches of main and repairs failures through main. Only fully verified snapshots advance production.
  - Public releases ship from production only when the owner chooses. No extra branch.
  - Personal delivery and public releases stay independent. The promoter keeps its trusted production checkout, separate from the live checkout.
- **D8 · 2026-12-16 · Owner.** Proof on a reviewed landing has no size or one-line limit: rich Markdown, images, video, diagrams and HTML are all accepted, and absent or empty proof is refused (#3267). The 300-character cap was this thread's own unapproved choice.

## Milestones

- [x] Rehearse the split (synthetic) · D01
- [x] Land reviewed work on main without the landing check (implemented) · D02
- [x] Promote a verified snapshot (implemented, rehearsed) · D03
- [x] Try a personal build and return to stable (implemented, rehearsed with fake builds) · D04
- [x] Batched repairs with persisted repairing state (D6, implemented and rehearsed; follow-up PR, before activation) · D03
- [ ] Hosted pilot on real Actions · D03
- [x] Land on main: #3265 squash `f491a7c74` (landed through its own review door; the independent review covers it with D6) · D05
- [x] Cutover 1/2: `production` created at `f491a7c74`; both rulesets and `release-manual` cover production; live checkout on `production` · D05
- [ ] Independent review of 9a6beedc7..D6 head: blocked with 9 P1 and 3 P2 findings; fixing them (#1, #2, #3, #4, #5, #6, #7 and #10 done, rehearsal 12/12), then a delta recheck and landing D6 · D05
- [ ] Rich proof (D8, #3267): delta recheck, then land · D05
- [ ] Trusted bootstrap (production gets the reviewed D6 through one verified promotion: the hosted pilot), then the private launcher and `tools/promote.sh install` · D05
- [ ] Reconcile with Continuous Delivery's tools/promote.sh and docs/releasing.md changes before activation · D05
- [ ] Measure the first eight changes · D05

## What exists (branch t3/life-dev-promotion)

- `scripts/doors/publication.py`: targets main and production, a lock and record each. Main PRs: admit, `merge-pr.ts --check-only` (review evidence), no landing check, privacy scan, merge. Production PRs: the full landing check. `promote P C evidence`, `sync P M` (fold), `reconcile <target>`. `tools/promote.sh pause admissions` stops main PR admissions.
- `scripts/doors/merge-pr.ts`: `reviewEvidenceOf` for main; squash trailer `Reviewed-landing: <head> <tree> clear` plus `Shown-outcome:`; production keeps `Merged-through-door:`.
- `scripts/gates/outgoing.ts` (pre-push hook): production writes need the promoter's record and green evidence for exactly P..C; folds must be Git's own two-parent merge; production can't be deleted; seeding only at main.
- `scripts/doors/promotion.ts`, `tools/promote.sh`: the promoter (steps in `docs/releasing.md`, "Promotion"). State, evidence, approvals and log in the Git common directory.
- `scripts/gates/check.ts --promotion`: full steps less hosted groups proved on C.
- `.github/workflows/portable.yml`: no PR runs; main pushes only refresh the Swift cache when Swift inputs change; dispatch for promotion and focused runs.
- `tools/release-main.sh`, `tools/build-and-swap.sh`, `release.yml`, `release-notes.ts`: follow production; quiet period from observed movement; pinned targets skipped.
- `tools/try-dev.sh`: personal builds (phone build first, Mac build and swap, phone install), pins, contract/data block both ways, `stable`.

## Evidence

Local, synthetic:

- Promotion rehearsal (`scripts/doors/promotion-rehearsal.test.ts`): file-only origin, two writers, trusted production checkout, real publisher and pre-push hook, fake GitHub runs. 6/6: raw production push refused; only the pinned snapshot promoted while a third builder lands; next cycle carries it; runner fault rerun once; failure keeps production, one repair agent, repeat escalates once by mail; fix plus later work promoted; emergency production fix folded then two clean promotions; verifier change waits for an approval bound to C (another commit's approval refused); lost push response reconciled once; stale evidence refused; untraced commit listed and verified.
- Publisher 11/11, door hardening 20/20 (fixture retargeted to production), merge door/trace 16/16, hosted plan/check/proof 21/21, release notes and script helpers, try-dev 4/4.

- Repair rehearsal (D6), 10/10 with the cases above plus: a runner fault retried once, then evidence (failure, logs, files, autofix patch) and one coordinator a duplicate cannot claim; main moving while repairing starts and counts nothing; one combined recheck including later work promotes the fix; two unsuccessful attempts escalate once and stop; a failed or lost launch is retried without duplicates, then escalates; infrastructure failures retry without a model; healthy batches make no model call.

Live: #3265 merged (`f491a7c74`); `production` branch, rulesets and `release-manual` policy set. Found already disabled in launchd and left so: `com.ericedouard.life-release`, `com.ericedouard.life-pull` (an existing hold).

Not yet evidenced: hosted pilot, promoter LaunchAgent, private launcher, any real device install. Routing limits (eight workers, model tiers) are in the coordinator's brief and the private launcher, not enforced by Life's code.

## Cutover (needs the branch landed first)

1. Create `production` at main; add it to the "Only the owner can update" and "Protect" rulesets; allow branch `production` in the `release-manual` environment.
2. Land this PR through today's door (it still requires the landing check).
3. Switch the live checkout `~/Work/life` to `production` (life-pull then pulls production); `tools/promote.sh install`.
4. Report the verified revision and any remaining holds here, and steer coordinator 956cbadc if it's running (it wakes the feature owners; this thread doesn't). If the steer is rejected as idle, run `run_scheduled_task_now` on `scheduled-task:command:mcp:1d386b09-652f-4747-9278-54e554448d1c:schedule-task:life-9a6beed-cutover-handoff-single`. If that can't start, say so. Don't announce a release if only the cache cleared.
5. Builders follow CONTRIBUTING from then on. Retire nothing else until the first eight changes are measured.

**Recovery.** `tools/promote.sh pause promotion|admissions`. The promoter reconciles only its own writes; anything ambiguous stays frozen (`docs/builders.md`). Device choices persist in `~/.local/state/life-release/pin/`.

- **D9 · 2026-12-16 · Owner.** Repair starts on the first failed job, not the finished run. The coordinator is Opus or Neon by live usage. It writes a scope map so workers never conflict, starts every cause at once (eight workers at most). Mechanical fixes land unreviewed (the recheck proves them); the coordinator checks fixes touching tests or behaviour for a bent expectation; strict paths keep strict review. Worker tiers: mechanical → Composer 2.5 (free); real debugging → Hydrogen or Sonnet; genuinely hard → Opus or Neon. An idle main (no new commit) makes no model call.

- **D10 · 2026-12-17 · Owner.** Readable versions: every promotion is the next patch, tagged `vX.Y.Z` and named in its branch and run ("Promote v0.9.1 · 12 changes"). A public release is a minor bump the owner asks for by saying "release" (`tools/promote.sh release`), with an Opus-written, extensive and fun changelog; `release.yml` fires on `vX.Y.0` only. README's badge shows production's verification, not main's cache runs.

**Follow-up after the review fixes (coordinator, 2026-12-16).** Quota-aware coordinator selection: the private launcher offers Opus 5.5 Overflow as well as Neon for `coordinate`, so the router uses expiring eligible quota first. Approval stays separate and independent (Astra), with no paid fallback. This is private launcher configuration, outside Life. The Swift freeze was lifted by the owner, and the coordinator runs the feature handoff, so this thread sends none.

**Shared blocker (fixed in this PR).** Main 9a6beedc7 failed SwiftLint `type_body_length` on `CatalogView` (5 over) and `accessibility_label_for_image` (18 over a ceiling of 17), so main's Swift cache wasn't saved. Nothing was in flight. `CatalogSample` moved to its own file and the checkmark got a label; `check:swiftlint` is 13 below its ceiling and no threshold changed.

**Next action (owner: merge to main ASAP).** Land this PR. Then do cutover steps 1–3 without installing the promoter, run D6 as a follow-up PR before `tools/promote.sh install`, and run the hosted pilot.
