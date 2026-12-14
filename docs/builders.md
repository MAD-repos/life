# Builders

The rules every builder brief shares. A builder is an agent that builds one PR in this repo through any review fixes,
then merges it once its focused review clears. Your brief adds the task; these hold unless it says otherwise.

## Set up

- Worktree off `origin/main` at `~/Work/life-<name>` (never under `.claude/`: fallow ignores that folder, so the check
  misses your files), on a branch named for the change; then `bun install --ignore-scripts`.
- Read `AGENTS.md`, then follow the `work-on-code` skill.
- Nothing personal in code, tests, docs or commits (AGENTS.md, Invariants). Start no sessions; use subagents only.

## The Mac

- Heavy jobs (the check, Swift and Xcode builds, simulators, e2e) are limited Mac-wide by `tools/heavy.sh`:
  one job at a time in `default`, one per other lane (`land`, `sim`, `light`, `release`, `push`). The scripts take their lane themselves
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
  bound), never only a longer timeout. A test over 5 s alone still blocks landing. If it also exceeds 5 s alone on the base and the
  change cannot affect it, land its deletion separately first, then refresh and recheck the original branch. Otherwise
  delete it in this push. Delete flaky tests in the same push. In both cases re-home any named regression on a fast deterministic
  test before deletion and log it on the batch tracker (slow tests on #3004). Never retry a flaky test.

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
- For production batches, follow the plan review rule in `AGENTS.md`. Get one fresh independent focused review of each pushed PR head. End every commit on a production PR branch with a builder session trailer (`Agent-Thread: <id>` or `Agent-Session: <id>`) so the door can check reviewer session independence (same model is allowed; distinct session is required). Keep the same builder through fixes. Hand off the goal, target ref/tip, merge-base, head, tests, remaining approvals and findings with outcomes. Check the actual head and target tip after every completion event. Any head change or target movement invalidates prior clearance and requires a fresh review against the new full 40-char SHAs. Escalate unresolved blockers after three rounds. Never count elapsed rounds as approval.
- Format first. Scoped Biome reports decreases as hints. Confirm them with `bun scripts/gates/shrink-baselines.ts biome` and inspect the diff before review. A drop on changed files alone cannot establish the new global count. Reconcile health-map judgments individually.

## Review and merge

- Record one `## Focused review` section in the PR body with exact fields: `Reviewer: <provider>/<model>`, `Reviewer session: <id>` (distinct from every `Agent-Thread:` / `Agent-Session:` trailer in `base..head`), `Target ref: <ref>`, `Reviewed target: <ref> <40-char tip SHA>`, `Reviewed base: <40-char merge-base SHA>`, `Reviewed head: <40-char head SHA>`, exact lines `Checks: bun run check passed`, `Coverage / Gaps: full diff + callers/tests checked; no gaps`, and `Result: clear`. Attestation limit: commit trailers and PR body text are self-attested; the door verifies internal consistency against git history, not host-level isolation.
- Keep explicit P0, P1 and P2 finding labels for unresolved blockers only. The gate checks the entire unfenced PR body, including follow-ups. Put examples inside fenced code blocks.
- Refresh onto current `origin/main`, push, and obtain a fresh `## Focused review` BEFORE running `tools/merge-pr.sh --land NUMBER` from the clean PR branch. `--land` checks the exact tree with `HEAVY_LANE=land bun run check --unless-passed` and refuses branches behind `origin/main` or with stale review evidence rather than auto-rebasing. If `origin/main` moves, rebase, push, re-review against the new full SHAs, and rejoin. Other builders keep working.
- Use `tools/sweep.sh --review NUMBER` for one handoff with current head, base, reported review fields, local head-tree proof and the unlocked door precheck (`--check-only --ignore-base`, which still rejects stale review targets, stale heads, self-reviews and incomplete coverage). Treat the reported fields as self-attested until verified against host records if needed. Plain `tools/merge-pr.sh NUMBER` requires the same landing proof and fresh `## Focused review` and takes the turn only for final checks and merge.
- Use `tools/push-main.sh` on a clean non-production branch based on current main. Docs wait behind an active landing but keep lightweight checks. Refresh a stale branch before trying again. The shared Git lock coordinates only these commands in one clone. Raw Git, other clones and GitHub can still move main.
- After an uncertain write, stop. Never delete the lock file or retry a merge blindly. Under an exclusive Python `fcntl.flock` on `life-publication.lock` in the Git common directory, reread `life-publication.json`. Match the attempt, worktree, PID and start time. Confirm the writer and descendants have stopped. Fetch main. Verify the direct commit descends from the recorded base and is reachable, or verify the PR squash, parent, tree, trace and reachability. For a failed attempt prove the write did not happen and no request remains in flight. Archive the matching record while holding the lock only after reconciliation. Leave ambiguous or mismatched evidence frozen. Interrupted preparation clears on the next turn.
- Close through `tools/close-epic.sh` with every box ticked and proved by a PR, closed issue or same-epic comment URL; no `--no-fetch` or unknown arguments.

## Report

Six lines or fewer, plain words: the PR link and full head sha; what changed; the focused review result, reviewer and checks; any `Later`
items with their issue links; anything that waits on someone, and what exactly.
