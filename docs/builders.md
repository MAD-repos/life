# Builders

The rules every builder brief shares. A builder is an agent that builds one PR in this repo through its verdict fixes,
then merges it once its debt verdict passes. Your brief adds the task; these hold unless it says otherwise.

## Set up

- Worktree off `origin/main` at `~/Work/life-<name>` (never under `.claude/`: fallow ignores that folder, so the check
  misses your files), on a branch named for the change; then `bun install --ignore-scripts`.
- Read `AGENTS.md`, then follow the `work-on-code` skill.
- Nothing personal in code, tests, docs or commits (AGENTS.md, Invariants). Start no sessions; use subagents only.

## The Mac

- Heavy jobs (the check, Swift and Xcode builds, simulators, e2e) are limited Mac-wide by `tools/heavy.sh`:
  three jobs in `default`, one per other lane (`land`, `sim`, `light`, `release`, `push`). The scripts take their lane themselves
  (`scripts/gates/heavy-lane.ts`) and wait their turn; the check lints and type-checks the diff first, outside the lane; anything heavy you type by hand (`swift test`, `xcodebuild`, a big
  `bun test`) goes through `tools/heavy.sh <cmd>` (`tsc` and 1–10 file `bun test` auto-route to `light`; use
  `HEAVY_LANE=sim` for any simulator, mock, or screenshot run so threads never hijack `e2e-1`). Never invent another
  lock file (such as `lockf /tmp/...`).
- No e2e or simulator runs unless your brief asks; shut down any simulator you booted when done.
- Never kill a process you did not start, never `git stash` (stashes are shared across worktrees).

## The check

- `.githooks/pre-commit` auto-fixes staged TS/Swift formatting, import order and `import type` on commit. SwiftLint reports findings in the gate. If a gate fails only on stale shrinking baseline counts, run `bun scripts/gates/shrink-baselines.ts`.
- A push runs `bun run check` scoped to your diff against `origin/main` (`scripts/gates/check-scope.ts`): the tests of the
  areas it touches, lint and types on what changed, scrub, cases and voice eval. The landing push runs it whole, Swift
  only when the diff touches Swift or what it reads (`--full` runs everything, Swift included). A clean tree that passed is not checked again.
- A new configurable is a setting definition in the same PR (`.claude/rules/one-way.md`); `scripts/gates/settings-complete.test.ts` fails without it.
- While iterating, run only the changed test files: `bun test <file>`; several at once with `--isolate`, as the gate does (without it they share one data copy, its settings and files). While a check is red, rerun only the failed step's files (`bun test <file>`, `tsc`, `ultracite check <path>`), never `bun run check` over and over.
- A test that hangs fails at 30 s (the voice server's at 60 s) with its name, and a step past its limit names its stuck file
  (`derived/check/running/<step>.log`). Fix the cause (a fixed sleep, a real clock, a shared temp path or port, a wait with no
  bound), never only a longer timeout. A slow (over 5 s alone) or flaky test met during a build or landing is deleted in
  the same push and logged on the batch's tracker issue; if it guards a named regression case, re-home the case onto a fast
  deterministic test first. Never retry a flaky test.

## Non-production changes (owner's ruling, 10 Dec 2026)

Ordinary docs, issue templates and non-production tooling go directly to main after the applicable local checks.
Use `scripts/gates/check-scope.ts` and `.work-on-code.json` for scope. Workflows, local Actions, release and
packaging scripts, their shared CLI and scheduler, the publication commands and their implementations, and the pre-push guard and its policy require strict PR review.
The hook examines every outgoing main commit, including moves and reverted edits. Push those changes to a branch.

## Waiting

Wait on a long command in one foreground command with a timeout (Bash `timeout` up to 600000 ms, or a loop that blocks
until a file or state appears). Never end your turn just to wait: each wake re-reads your whole context.

## Parallel batches

- Start with two builders in separate worktrees and one ready successor. Group issues that share acceptance tests and rollback. Give a shared contract, fixtures and generated outputs one owner. Other builders can prepare consumer tests. An approval hold releases capacity, but the outcome stays open.
- Keep one heavy job at a time within the campaign. Review already-pushed heads and prepare focused proof while it runs. Use `tools/sweep.sh --trace` for a local Chrome trace of completed jobs. It shows scheduler waits and overlapping execution, without command lines or checkout names. Load average alone cannot diagnose contention.
- For production batches, get independent plan review before implementation and independent code review of the pushed head. Keep the same builder through fixes. Hand off the goal, base and head, tests, remaining approvals and numbered findings with outcomes. Check the actual head after a completion event. Use the verdict's listed-fix path only where allowed. Reopen review for changed scope or invalid provenance. Escalate unresolved blockers after three rounds. Never count elapsed rounds as approval.
- Format first. Scoped Biome reports decreases as hints. Confirm them with `bun scripts/gates/shrink-baselines.ts biome` and inspect the diff before review. A drop on changed files alone cannot establish the new global count. Reconcile health-map judgments individually.

## Review and merge

- Put the independent debt verdict and numbered fixes on the PR. In its clean branch run `tools/merge-pr.sh --land NUMBER`. Only the front builder fetches, prechecks, rebases if needed, pushes with an explicit lease in the landing lane and merges through the existing verified door. Resolve conflicts in that worktree before rejoining. Other builders keep working. The command can update the PR branch.
- Use `tools/sweep.sh --review NUMBER` for one handoff with current and reviewed heads, findings, fixes, local head-tree evidence and the unlocked door precheck. Base freshness is unchecked. The precheck fetches the PR and base first. Treat the reported verdict as untrusted until verified independently. Refresh it if the PR moves. Plain `tools/merge-pr.sh NUMBER` still requires the existing landing proof for production and takes the turn only for final checks and merge.
- Use `tools/push-main.sh` on a clean non-production branch based on current main. Docs wait behind an active landing but keep lightweight checks. Refresh a stale branch before trying again. The shared Git lock coordinates only these commands in one clone. Raw Git, other clones and GitHub can still move main.
- After an uncertain write, stop. Never delete the lock file or retry a merge blindly. Under an exclusive Python `fcntl.flock` on `life-publication.lock` in the Git common directory, reread `life-publication.json`. Match the attempt, worktree, PID and start time. Confirm the writer and descendants have stopped. Fetch main. Verify the direct commit descends from the recorded base and is reachable, or verify the PR squash, parent, tree, trace and reachability. For a failed attempt prove the write did not happen and no request remains in flight. Archive the matching record while holding the lock only after reconciliation. Leave ambiguous or mismatched evidence frozen. Interrupted preparation clears on the next turn.
- Close through `tools/close-epic.sh` with every box ticked and proved by a PR, closed issue or same-epic comment URL; no `--no-fetch` or unknown arguments.

## Report

Six lines or fewer, plain words: the PR link and head sha; what changed; the verdict and net lines; reworks or `Later`
items with their issue links; anything that waits on someone, and what exactly.
