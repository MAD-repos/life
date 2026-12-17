# Reduce avoidable merge waits [DONE]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/visualize-merge-speed-improvements
Work-Outcome: merge-waits | improvement | developer_tooling | delivery

## Milestones

- [x] Design · Review the three boundaries against live callers.
- [x] Changes · Exercise concurrent jobs, readiness and simulator limits.
- [x] Delivery · Record proof for independent review and landing.

## Approach

1. Keep the release mutex across phone OTA builds so another release cannot race signing, files or publication. In tools/heavy.sh allow a guarded default build during the remote compile only, via a temporary marker inside the owned release lock. The phone CI helper yields during GitHub dispatch/watch, revokes admission in finally on success, error or cancellation, then drains existing default jobs (including legacy slots) and checks memory/swap before a fallback compile only. No deadlock with the existing default double check. Bound resume, fail closed on lost ownership or resume error even through archiveWithFallback. Other releases, direct local builds and nested callers without a release lock must not yield someone else's slot. Test real shell scheduling with fake jobs, including failure, contention, cleanup and guard refusal. Keep stamp and signing checks.
2. On the standalone merge-pr --check-only path, show builders when the reviewed main PR can land without waiting on pending Life CI. Use exact PR status evidence, suppress positive advice for failed, unknown or ambiguous checks, invalid review/proof, draft, holds, conflicts, wrong target or head. No new permission or wait. Keep new failures blocking a clear verdict, preserve inherited-failure proof and production rules. Guide builders to the command before they start waiting. Test positive and negative inputs.
3. At the shared boot entry point in scripts/e2e/simulator.ts check device inventory and the existing shared memory guard inside the sim lane. Refuse a new boot at three active devices (including booting) or unsafe memory/swap, never take down another session. Three gives a test phone room alongside two interactive devices. Keep already-running targets and cleanup usable. Test boundary, reuse, unknown inventory and pressure with synthetic commands. Cover interactive sessions via repo instructions and a read-only preflight where feasible, since external device tools don't run repo code. No load-average gate.

Plan review folded in. Standalone advice must use admission checks for forks, state, branch, outstanding approvals, no-op and holds, with a bounded status read outside publication. Reject a racing boot before the test runner takes shutdown ownership. No live signing, simulator disruption or new publication authority in tests.

## Outcome

The phone release keeps its mutex and lends capacity during remote work only. Synthetic contention tests exercised admitted jobs, exclusion, drain, memory pressure and loss of ownership. High swap permits download and signing after the queue drains but holds a new fallback compile. The standalone command gave advice only after review and proof on a local Git fixture with fake GitHub responses. Both device runners check before building and before booting. Simulated devices covered the third and fourth boots, memory boundaries and ownership changes. External interactive launches use the documented preflight. No release, signing or simulator boot was needed for proof. Review and delivery are tracked on the PR.
