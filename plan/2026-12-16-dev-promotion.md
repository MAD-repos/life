# Let builders move on while Life verifies releases [READY]

Created: 2026-12-16
Updated: 2026-12-16
Branch: t3/speed-up-swift-ci (plan), t3/life-dev-promotion (implementation)
Work-Outcome: dev-delivery | performance | developer_tooling
Work-Outcome: verified-promotion | hardening | infrastructure
Work-Outcome: personal-dev-builds | improvement | developer_tooling

A builder can show the requested behavior, land on `dev` and take another task while the Mac runner is busy. One integration job earns the right to move `main`. The owner can try a chosen dev revision on Mac and iPhone before that happens.

## Milestones

- [ ] Rehearse the split · D01
- [ ] Land reviewed work on dev · D02
- [ ] Promote a verified snapshot · D03
- [ ] Try a personal build and return to stable · D04
- [ ] Cut over and measure · D05

D01 through D03 are the first delivery. Run D04 independently so personal builds never delay builder relief. Pilot the workflow before broad cutover.

## D01. Rehearse the split

Keep the live checkout and default branch on main. Ship the delivery changes through today's checks with the new behavior inactive. Respect existing holds. Before changing shared files, reconcile the Swift runner repair and the proposed squash verification work with current main. Resolve real baseline failures once. A historical naming match in prose belongs with integration maintenance. Keep detection of retired calls in executable code.

Start with a temporary local bare remote, two writers, fake CI and fake release targets. Record current proof-to-merge time and CI waiting from available traces, including unknowns. Run the same exercise through D02 and D03 before enabling either on the real repo.

## D02. Land reviewed work on dev

Branch from current dev in a worktree. Target dev for ordinary PRs. Keep normal review and intent verification. Require review of the diff and the result, resolve blockers and retain any required independent review or approval. Let the builder choose the smallest convincing proof. A fix carries its regression case. For a UI interaction show the relevant transition with synthetic data. For a request show the observed response and resulting state. Exercise rejection when changing a boundary. Label local, simulated and live evidence accurately. Keep private proof off GitHub.

Extend the [publisher](../scripts/doors/publication.py) and [PR checks](../scripts/doors/merge-pr.ts) with an explicit dev target. Preserve source, head, holds, outgoing privacy scan, conflict checks, short publication lock, uncertain-write recovery and remote verification. Check the actual combined change. If the base moves, reuse unaffected evidence and reassess changed behavior. Dev evidence never authorizes main. No full landing check, blanket lint, hosted wait, shared heavy slot or automatic full CI on dev PRs or pushes. Keep optional focused runs available. A proof needing a device may still take time.

Keep checks protecting actual access, sends, data loss, secrets, signing and publication at the point of risk. Protect changes to the verifier itself from self-approval. Only trusted maintainer code may drive privileged checks and releases. Keep the existing contributor isolation. Update [contributor instructions](../CONTRIBUTING.md), AGENTS.md, docs/builders.md, .work-on-code.json, hooks and agent defaults together. Verify a fresh builder starts on dev and stops after the verified dev merge without a main watcher.

Pass the actual target base through check-trees.ts, ts-static.ts and baselines.ts. Use a short lock and a recoverable publication record per target, so an uncertain main update pauses only main. Extend [outgoing inspection](../scripts/gates/outgoing.ts) and the pre-push hook to distinguish dev admission, main synchronization and promotion. Require a matching authorized record for each branch write. For server-side PR squashes enforce the equivalent checks in the publisher, since GitHub never runs a local hook.

Use a separate dev trailer with reviewed head, verdict and a safe proof reference. Verify it against the accepted PR and actual resulting tree. Reject missing, forged or stale evidence. A trailer alone grants no permission. Update [merge tracing](../scripts/doors/merge-trace.ts) to distinguish reviewed dev squashes from a verified main range. Preserve PR numbers and report outstanding issue closures only after checking main.

**Prove it.** Hold the Mac job indefinitely. Two nonconflicting builders land while it waits. No full jobs start for them. A conflict, changed head, blocked review, personal fixture or attempted dev proof on main is refused. A lost merge response reconciles once. Refuse a raw dev push through the hook, a stale trailer and a main update with only dev evidence. Confirm another builder can land during main recovery.

## D03. Promote a verified snapshot

One maintainer job, initially every 30 minutes when work exists, with manual trigger and pause. Use existing scheduling and completion notifications. Skip unchanged green work. Persist the base, candidate, run, outcome and any open repair across restarts. Coalesce arrivals into the next batch. Never restart a running batch on each dev push.

1. **Keep the histories connected.** Pin current main M and a descendant dev commit C. When main advances separately, fast-forward dev if possible. For divergence, add a checked two-parent merge of M into dev, preserving both histories. Resolve conflicts through review. Never squash that sync. Re-pin after it lands.
2. **Verify from trusted main.** Run promotion, approval checks and evidence validation from a clean M checkout against a separate C checkout. Use M's strict policy to cover the full range including workflows, gates, proof selectors, hooks, publisher, packaging, signing and release code. Include hosted-proof.ts and hosted-plan.ts. Require independent approval bound to C for changes to this trust boundary before executing them with privileges. Prevent candidate code from accessing publisher credentials. Never let a change weaken its own acceptance criteria.
3. **Run one immutable batch.** Create a unique candidate branch at C, dispatch all four unfiltered [portable groups](../.github/workflows/portable.yml) there, and isolate concurrency from dev, main and other runs. Verify repository, workflow, event, ref, run identity, head SHA, tree and completed job conclusions. Retain the result before deleting only the owned temporary ref. Never use release tags or signing credentials.
4. **Account for every step.** Today's [explicit full check](../scripts/gates/check.ts) disables [hosted reuse](../scripts/gates/hosted-proof.ts). Introduce promotion mode selecting every full step. Deduct only demonstrated equivalent successes with matching inputs, base, coverage and toolchain. Always run uncovered private checks locally. Keep explicit full mode intact. No partial, filtered, scoped, cancelled or self-certified proof. For changed verification machinery require independent trusted coverage or stop. Keep the main-only Swift cache warm with a separate nonblocking Apple refresh when inputs change, without repeating all groups on main.
5. **Publish exactly C.** Under the main lock confirm M, green C, approvals and continued ancestry on dev. Fast-forward only from M to C with an expected-old-value check. In the hook, admit the whole code range only with that verified promotion record, retaining privacy inspection on every commit. Leave ordinary direct-push restrictions intact until those routes close. Verify the remote, record the range and time, then reconcile any outstanding issue references. Never grant a blanket owner bypass.
6. On failure keep main unchanged. Give one repair agent the failing revision, logs and reproduction. Fix or safely revert the offending change through dev, then verify a fresh candidate. Prioritize a broken build immediately on detection. For runner faults retry only the missing job once. Escalate persistent failures with evidence and leave further automated repair paused. Never silence checks, discard regression cases or launch unlimited agents to turn a batch green.

**Prove it.** Push D while C runs. Only C reaches main, then D in the next cycle. Inject a bad batch, stale main, cancelled job, concurrent trigger, restart and lost push response. No duplicate promotion or release. A repaired batch includes the fix and later work. Inject an emergency main commit, sync it and demonstrate two consecutive promotions without history drift. Refuse a candidate that edits the verifier to declare success. Admit a checked production code batch that an ordinary direct push would reject.

**Hosted pilot.** A fake remote cannot prove GitHub behavior. Dispatch a real synthetic candidate while another commit lands on dev. Confirm the original run survives and verifies C, the exact full step inventory runs once, private checks stay local and a subsequent candidate restores the main Swift cache. Confirm unrelated pushes cannot sign or release. Record evidence before enabling unattended promotion.

## D04. Try a personal build and return to stable

Add one explicit operation to install a pinned dev revision and one to return to verified main. Reuse [Mac build and swap](../tools/build-and-swap.sh) from a clean separate checkout and [direct phone install](../scripts/release/install-phone-usb.ts) with the same commit. Split out a Mac build-only step and use the phone’s `--no-install` so both builds succeed before swapping either when requested together. Keep signing, symbols, readiness, drain, health probes and recovery. No dev public tags, stable OTA feed writes, TestFlight, relay deployment or change to the running checkout.

Persist selection per device outside Git. Coordinate with [automatic release](../tools/release-main.sh) and the phone updater so stable never silently replaces a selected dev install. Skip pinned targets without advancing their release or failure markers. Preserve the ten-minute quiet period from observed main movement or recorded promotion time, even for an old commit. Keep other targets on main. Before either app launches, compare installed and target revisions for migration and schema changes and check app, connector, relay and stored data compatibility in both directions. Block unsafe live installs or downgrades and explain why. Data conversion needs separate owner approval. A binary rollback cannot undo a write.

**Prove it.** Rehearse build-only and simulated failures first. Test a stable release during dev use, one failed device, restart, incompatible data and a return to stable. Preserve the prior build and report actual device versions separately. For an authorized live trial, verify the installed commit and a working Mac to phone request after both transitions. A staged package alone proves no install.

## D05. Cut over and measure

After the rehearsal, seed protected dev at verified main and enable one pilot. Protect dev from deletion and force pushes. Verify direct writer restrictions and test bypass behavior, including agents sharing owner credentials. Local hooks alone cannot enforce server policy. Document any residual owner bypass. Confirm trusted CI, scheduler and release isolation. Only then change the default work instructions and move eligible open PRs with their authors. Preserve holds, dependencies, original heads, review findings and valid evidence. Reconcile already merged work first. Leave unrelated and blocked PRs alone. Retire superseded ordinary main routes once the pilot passes.

Measure the first eight changes against the baseline. Require zero full-suite waits per ordinary builder, no full runs per dev PR, and no unverified main updates. Report time from proof to dev, age of unpromoted work, time dev is broken, reopened defects and repair cost. Tune the interval from observations.

**Recovery.** Pause promotion and new dev admissions independently. Reconcile any uncertain write against the remote. Preserve every dev commit, PR and proof. Restore the checked main workflow from the last trusted version if needed. Keep device choices intact. Never reset shared history, silently migrate data or equate a green batch with a successful install.

**Independent review.** Review of 82c90a1f5 requested changes. This revision addresses ancestry, dispatch identity, full coverage, verifier trust and publication evidence. The checks above must still prove each assumption during implementation.

**Next action.** Confirm current shared changes and run D01. This plan records intended checks. No rehearsal, cutover, recurring agent or installation is evidenced here.
