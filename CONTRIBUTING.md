# Contributing to Life

Use your own editor, agent and review process. Start with [Life’s boundaries](AGENTS.md#boundaries) and the instructions in the area you change. Work outside the running checkout. Use only synthetic fixtures. Never bring personal data, account tokens or signing keys into a development environment.

## Try a change

From a fresh clone with Git and Bun, in an isolated account without Life data or credentials, try a small word clipping change in `apps/server/src/core/clip-words.ts` and check its examples.

```sh
git switch -c word-clipping
bun install --frozen-lockfile --ignore-scripts
git config --local core.hooksPath .githooks
bun test --isolate ./apps/server/src/core/clip-words.test.ts
```

Add a case that would have caught the bug. Run single-file tests locally for fast iteration, and dispatch a hosted group when you want one (`gh workflow run portable.yml --ref <branch> -f group=<group>`). Full suites run on promotion, not per PR. Inspect commands and dependencies before broader checks. [The check](docs/operations.md#the-check) can include live evaluations. For attention changes, run `bun test --isolate ./scripts/evals/matter-eval.test.ts` offline and leave the live evaluation to the maintainer. Never copy owner data or credentials to make a check pass. Say what changed, what you checked and what remains unverified, especially private or Mac-only behavior. Use ordinary Git authorship. Keep historical review findings and reassess affected conclusions when inputs change.

## Submit work

Open a PR from a fork if available, or send the maintainer a patch from `git format-patch --stdout <base>..HEAD` through an approved private channel. Keep private source private. Contributors have no main, tag, Actions, signing or release access. Keep write access restricted until [release secrets](docs/releasing.md) are isolated and tag and runner permissions have been tested.

A maintainer inspects the submitted diff, dependencies, scripts and workflows in isolation before running anything privileged. Apply trusted commits with `git am` or `git cherry-pick` to a maintainer topic branch. Compare authors and the complete diff against the submission, reassess any conflicts and open a same-repository PR. The local publisher only accepts this kind of PR. Complete private checks on the accepted revision. Resolve blockers and honor owner holds before publishing.

## Owner publication

Builders branch from `origin/main`, land on main and move on; the owner's own devices follow main. Public releases ship production, which only receives main snapshots the promoter verified in full ([Promotion](docs/releasing.md#promotion)).

A PR to main lands on its review and its shown outcome, with no landing check or CI wait. Its body needs a `## Focused review` of the exact head with `Reviewed head: <sha>`, `Result: clear` and its proof, in any order: a `Proof:` line or a `### Proof` section, as long and rich as it needs (Markdown, screenshots, video, diagrams, rich HTML). Prefer a real end-to-end demonstration: the UI journey with synthetic data, or a request's observed response and resulting state. A fix carries its regression case. A boundary change shows its rejection too. Say whether the proof was local, simulated or live. Show rich proof to the owner in T3 directly; publish only synthetic or sanitized evidence (no private data, secrets or local paths). The squash references the PR's proof, never copies it. Then `tools/merge-pr.sh NUMBER` from the PR branch: it keeps holds, conflicts, the privacy scan of every commit, retirement checks, the lock and lost-response recovery. Stop once your PR is on main; nothing waits for production.

For routine, reversible changes use `tools/push-main.sh` from a clean branch containing current `origin/main`. Use a PR whenever effects are uncertain or involve access, private data, sends, persistence, migrations, runtime prompts, dependencies, gates, signing or release. A harmless-looking filename never authorizes those effects.

An emergency fix that cannot wait for promotion is a PR to `production`. It takes the full landing check (a clean Git merge runs the checks against the proposed squash in a temporary checkout) and folds back into main automatically. If a target moved, refresh the branch, reassess and retry. See [recovery](docs/builders.md#review-and-merge) for uncertain writes. Close an epic with `tools/close-epic.sh` after proving completion and clearing retirement searches.

GitHub restricts main and production updates to the owner. Local tools coordinate one clone and enforce evidence for participating writers; the pre-push hook refuses a production write without the promoter's evidence. A bypassed or missing hook cannot prevent raw owner writes from elsewhere. His own Mac, iPhone and relays follow main after ten quiet minutes; production is for public releases. Keep signing, release checks and health probes intact.
