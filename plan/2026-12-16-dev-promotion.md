# Let builders move on while Life verifies releases [DRAFTING]

Created: 2026-12-16
Updated: 2026-12-16
Branch: t3/speed-up-swift-ci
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

## D01. Rehearse the split

Keep the live checkout and default branch on main. Ship the delivery changes through today's checks with the new behavior inactive. Respect existing holds. Before changing shared files, reconcile the Swift runner repair and the proposed squash verification work with current main. Resolve real baseline failures once. A historical naming match in prose belongs with integration maintenance. Keep detection of retired calls in executable code.

Start with a temporary local bare remote, two writers, fake CI and fake release targets. Record current proof-to-merge time and CI waiting from available traces, including unknowns. Run the same exercise through D02 and D03 before enabling either on the real repo.

## D02. Land reviewed work on dev

Branch from current dev in a worktree. Target dev for ordinary PRs. Keep normal review and intent verification. Require review of the diff and the result, resolve blockers and retain any required independent review or approval. Let the builder choose the smallest convincing proof. A fix carries its regression case. For a UI interaction show the relevant transition with synthetic data. For a request show the observed response and resulting state. Exercise rejection when changing a boundary. Label local, simulated and live evidence accurately. Keep private proof off GitHub.

Extend the [publisher](../scripts/doors/publication.py) and [PR checks](../scripts/doors/merge-pr.ts) with an explicit dev target. Preserve source, head, holds, outgoing privacy scan, conflict checks, short publication lock, uncertain-write recovery and remote verification. Check the actual combined change. If the base moves, reuse unaffected evidence and reassess changed behavior. Dev evidence never authorizes main. No full landing check, blanket lint, hosted wait, shared heavy slot or automatic full CI on dev PRs or pushes. Keep optional focused runs available. A proof needing a device may still take time.

Keep checks protecting actual access, sends, data loss, secrets, signing and publication at the point of risk. Protect changes to the verifier itself from self-approval. Only trusted maintainer code may drive privileged checks and releases. Keep the existing contributor isolation. Update [contributor instructions](../CONTRIBUTING.md), AGENTS.md, docs/builders.md, .work-on-code.json, hooks and agent defaults together. Verify a fresh builder starts on dev and stops after the verified dev merge without a main watcher.

**Prove it.** Hold the Mac job indefinitely. Two nonconflicting builders land while it waits. No full jobs start for them. A conflict, changed head, blocked review, personal fixture or attempted dev proof on main is refused. A lost merge response reconciles once.

## D03. Promote a verified snapshot

One maintainer job, initially every 30 minutes when work exists, with manual trigger and pause. Use existing scheduling and completion notifications. Skip unchanged green work. Persist the base, candidate, run, outcome and any open repair across restarts. Coalesce arrivals into the next batch. Never restart a running batch on each dev push.

1. Pin current main M and a descendant dev commit C. Run all four unfiltered [portable groups](../.github/workflows/portable.yml) on C, isolated from signing. Keep the candidate stable as dev advances. Run the full local gate with exact trusted coverage reuse and all uncovered private checks. Verify full mode, toolchain, inputs, base and tree. Reject scoped, missing, cancelled or self-certified results. Avoid repeating equivalent work on the main push.
2. Add a dedicated checked fast-forward for promotion. Preserve ancestry across batches. Do not squash the whole batch. Verify accepted changes, approvals, outgoing range, exact green C, expected M and continued membership on dev under the publication lock. Advance main only from M to C with a remote compare-and-swap. Verify the remote and retain a recovery record. Close routine main shortcuts at cutover. Keep emergency changes subject to existing explicit authority and reconcile them into dev before promoting again.
3. On failure keep main unchanged. Give one repair agent the failing revision, logs and reproduction. Fix or safely revert the offending change through dev, then verify a fresh candidate. Prioritize a broken build immediately on detection. For runner faults retry only the missing job once. Escalate persistent failures with evidence and leave further automated repair paused. Never silence checks, discard regression cases or launch unlimited agents to turn a batch green.

**Prove it.** Push D while C runs. Only C reaches main, then D in the next cycle. Inject a bad batch, stale main, cancelled job, concurrent trigger, restart and lost push response. No duplicate promotion or release. A repaired batch includes the fix and later work. Demonstrate two consecutive promotions without history drift.

## D04. Try a personal build and return to stable

Add one explicit operation to install a pinned dev revision and one to return to verified main. Reuse [Mac build and swap](../tools/build-and-swap.sh) from a clean separate checkout and [direct phone install](../scripts/release/install-phone-usb.ts) with the same commit. Build both before swapping either when requested together. Keep signing, symbols, readiness, drain, health probes and recovery. No dev public tags, stable OTA feed writes, TestFlight, relay deployment or change to the running checkout.

Persist selection per device outside Git. Coordinate with [automatic release](../tools/release-main.sh) and the phone updater so stable never silently replaces a selected dev install. Main keeps its existing release policy for other targets. Check app, connector, relay and stored data compatibility in both directions. Block unsafe live installs or downgrades and explain why. Data conversion needs separate owner approval. A binary rollback cannot undo a write.

**Prove it.** Rehearse build-only and simulated failures first. Test a stable release during dev use, one failed device, restart, incompatible data and a return to stable. Preserve the prior build and report actual device versions separately. For an authorized live trial, verify the installed commit and a working Mac to phone request after both transitions. A staged package alone proves no install.

## D05. Cut over and measure

After the rehearsal, seed protected dev at verified main and enable one pilot. Confirm writer permissions, trusted CI, scheduler and release isolation. Only then change the default work instructions and move eligible open PRs with their authors. Preserve holds, dependencies, original heads, review findings and valid evidence. Reconcile already merged work first. Leave unrelated and blocked PRs alone. Retire superseded ordinary main routes once the pilot passes.

Measure the first eight changes against the baseline. Require zero full-suite waits per ordinary builder, no full runs per dev PR, and no unverified main updates. Report time from proof to dev, age of unpromoted work, time dev is broken, reopened defects and repair cost. Tune the interval from observations.

**Recovery.** Pause promotion and new dev admissions independently. Reconcile any uncertain write against the remote. Preserve every dev commit, PR and proof. Restore the checked main workflow from the last trusted version if needed. Keep device choices intact. Never reset shared history, silently migrate data or equate a green batch with a successful install.

**Next action.** Confirm current shared changes and run D01. This plan records intended checks. No rehearsal, cutover, recurring agent or installation is evidenced here.
