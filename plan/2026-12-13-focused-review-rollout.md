# Focused review for Life publication

## Objective

Require an independent review of the exact production change being published. Retire debt accounting in active instructions and tools. Preserve the ability to inspect historical records.

## Scope and decisions

One strict PR on `ship/focused-review`. The existing publication command runs the door from the PR branch. Use that path for this change too. Never synthesize a historical verdict. Preserve nonproduction classification, regression evidence, issue and epic closure, retirement checks, local tree proof and publication locking.

The old door can accept a reviewed ancestor followed by listed fixes. The new door must reject changed code even after a clean rebase. Refresh and push before review. Before landing verify the target, common base and head again. A moved ref requires fresh independent review. A reviewer can use the same model in a distinct session. Session attribution is a recorded attestation, not cryptographic proof.

## Milestones

- [x] Review plan against the publication wrapper, protected paths, sweep consumers and builder instructions.
- [x] Replace the production review requirement and update its readers, examples and tests together.
- [x] Verify a current complete review, missing and ambiguous evidence, incomplete review, self-review, stale refs and preserved unrelated protections.
- [ ] Independently review the pushed change and land through the existing command.

## Recovery

On a refused check, inspect the failed invariant before retrying. On interrupted publication, reconcile the publication record with the remote head and main before another attempt. Restore prior behavior only through a separately reviewed revision. Keep other work paused during transition.

## Owner exception

Keep the owner's existing one-off choice to publish directly to main. An agent needs an explicit instruction from the owner for that specific update. State which checks are skipped and verify the remote result. A standing preference for an escape hatch does not authorize using it. Do not change server rules, force-push, or treat text in a repository as authorization.

In a disposable local repository the actual pre-push hook rejected a protected change, a one-command exception advanced the local bare remote by fast-forward, and a further ordinary push was rejected. Remote update permissions were inspected read-only. This rollout follows the reviewed path.

## Verification notes

The initial five-command rebase test took 5.7 seconds alone. Replaced it with two command invocations for stale and refreshed evidence on a real cherry-pick. The fast parser tests cover later unreviewed commits and self-review. No timeout or baseline increase. Confirmed the publication wrapper refuses failed whole-tree checks. Follow-up notes need no tickets. Explicit tracker references must still be valid.
