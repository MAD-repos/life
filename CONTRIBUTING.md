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

Add a case that would have caught the bug. Run single-file tests locally for fast iteration, and offload full suites and heavy checks to GitHub runners (`gh workflow run portable.yml --ref <branch>` or PR checks). Inspect commands and dependencies before broader checks. [The check](docs/operations.md#the-check) can include live evaluations. For attention changes, run `bun test --isolate ./scripts/evals/matter-eval.test.ts` offline and leave the live evaluation to the maintainer. Never copy owner data or credentials to make a check pass. Say what changed, what you checked and what remains unverified, especially private or Mac-only behavior. Use ordinary Git authorship. Keep historical review findings and reassess affected conclusions when inputs change.

## Submit work

Open a PR from a fork if available, or send the maintainer a patch from `git format-patch --stdout <base>..HEAD` through an approved private channel. Keep private source private. Contributors have no main, tag, Actions, signing or release access. Keep write access restricted until [release secrets](docs/releasing.md) are isolated and tag and runner permissions have been tested.

A maintainer inspects the submitted diff, dependencies, scripts and workflows in isolation before running anything privileged. Apply trusted commits with `git am` or `git cherry-pick` to a maintainer topic branch. Compare authors and the complete diff against the submission, reassess any conflicts and open a same-repository PR. The local publisher only accepts this kind of PR. Complete private checks on the accepted revision. Resolve blockers and honor owner holds before publishing.

## Owner publication

Use a clean branch. Direct pushes must include current `origin/main`. For routine, reversible changes use `tools/push-main.sh`. Only known prose, presentation, test and utility paths qualify. Check the entire history being pushed. Use a PR whenever effects are uncertain or involve access, private data, sends, persistence, migrations, runtime prompts, dependencies, gates, signing or release. A harmless-looking filename never authorizes those effects.

From the accepted PR branch use `tools/merge-pr.sh NUMBER`. If main advanced, a clean Git merge with confirmed mergeability runs the checks against the proposed squash in a temporary checkout. The branch stays untouched. Both publishers prepare relevant checks before taking the shared lock. If the target moved, refresh the branch, reassess and retry. See [recovery](docs/builders.md#review-and-merge) for uncertain writes. Close an epic with `tools/close-epic.sh` after proving completion and clearing retirement searches.

GitHub restricts main updates to the owner. Local tools coordinate one clone and enforce evidence for participating writers. A bypassed or missing hook cannot prevent raw owner writes from elsewhere. Main can release automatically after ten quiet minutes. Keep signing, release checks and health probes intact.
