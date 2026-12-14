# Share local test capacity across worktrees [REVIEWING]

Created: 2026-12-14
Updated: 2026-12-14
Branch: t3/identify-test-gate-bottlenecks
Thread: b2e5f531-8d71-42d5-8aa4-7d9b79e07c9f
Worktree: t3-a30023b2-0444a409ef656363
PRs: [#3168](https://github.com/eric-edouard/life/pull/3168)

Keep parallel editing and review useful without letting simultaneous Life gates turn passing tests into slow-file failures. The owner requested planning and a Gemini build of the two local fixes. Hosted CI, changing thresholds and relaxing coverage are outside this change.

## Decisions

- D01. Use the existing Mac scheduler to admit one heavy test gate at a time across worktrees. A scoped check can already start six application, four static and three voice workers. Preserve parallelism within the admitted gate, quick checks, memory safeguards, priority and landing coverage. Include heavy checks invoked by a wrapped push. Avoid reacquiring a held slot. Account for existing holders during the transition. Keep independent simulator and release behavior.
- D02. After sibling steps pass, measure the candidate files one at a time within that protected run. Preserve the five slowest nonexempt files above eight seconds per report, the five-second failure rule, error propagation and cancellation. Timing is wall time and unrelated Mac activity can still affect it.
- D03. Exercise real queue ordering with isolated scheduler state and deterministic barriers. Cover failure cleanup, nested commands and the boundary between ordinary pushes and landings. Keep the existing slot regression coverage for handoff and draining under the updated capacity policy. Prove rerun order and genuine failure handling. Run the production gate and independent strict review. Check which scheduler worktrees actually use after merge. Roll back through a reviewed revert if needed. Never remove live locks.

- D04. Review identified a cached pass expiring in the light queue. Both branch and landing fixtures reproduced heavy work in light. Recheck the proof before heavy work. On a miss, exit the light job and let the original launcher queue once for the required heavy slot. A separate quick job completed while both kinds of checks waited in isolated tests.

## Milestones

- [x] M1 Confirm scope and scheduler callers · D01, D02
- [x] M2 Share capacity and serialize timing · D01, D02
- [x] M3 Verify behavior and update guidance · D03
- [ ] M4 Review and publish · D03

Gemini implemented the scheduler and serial reruns. The coordinator simplified legacy draining to the two actual retired slots and consolidated tests. Focused tests passed for priority, failed jobs, landing races, wrapped pushes, delegation and slow-file reruns.

The old scheduler admitted a competing check during branch verification. The routing test exceeded five seconds on rerun. Split its coverage across command and push tests, kept both in the scope inventory and [logged the result](https://github.com/eric-edouard/life/issues/3004#issuecomment-7693235256). The scoped branch gate passed in an exclusive turn.

Publication and live checkout verification are tracked in the PR and coordinator session. The local checkout must fast-forward after merge for worktrees to inherit the scheduler.
