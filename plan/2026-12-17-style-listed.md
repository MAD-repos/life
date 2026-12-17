# Style findings are listed, real risks block [PLANNED]

Created: 2026-12-17
Updated: 2026-12-17
Branch: plan/style-listed

## Why

The owner ruled on 17 Dec, in his own words in the overseer thread ("yes" to the proposal):
- style findings never block a merge or a release; they go on a list that a daily cleanup works through;
- build failures, test failures, privacy and security, behaviour changes without his OK, and risk-type lint (unsafe
  concurrency, suppressions that hide it) still block;
- a merge-time check looks only for real blockers it can catch in seconds.

Evidence:
- v0.10.0 was held by findings no user can feel. Example: swiftlint `explicit_type_interface` counted 8,742 against a
  ceiling of 8,683.
- Of the last 200 hosted runs, 75 failed and 86 were cancelled.

## Decisions

- **D1. One classification table, consumed by the runners that already exist.**
  - Nothing new decides pass or fail.
  - An unknown rule or key defaults to **blocks**. Unclear rules block and are flagged for the owner (table below).
- **D2. The existing ceilings and baselines are the list's input.**
  - A listed key over its ceiling is printed and appended to a cleanup list.
  - No ceiling is raised.
  - A listed table that rises no longer fails.
  - Risk tables still fail on any rise, including a cap bumped in the same PR (`baselines.ts`).
- **D3. Drop #3411's merge-time door.**
  - Everything it could refuse (naming, Biome style, Swift AST and swiftlint ceilings) is now listed.
  - The only blockers catchable in seconds are already caught before any PR lands: scrub (pre-push, on outgoing objects) and what-leaves (a gate test). Types takes too long on the loaded Mac.
  - #3411 is closed, not landed.
  - The post-landing door measurement (#3382) stays report-only, and plan landing-signal's C1R (refusing mode) is dropped.
- **D4. Dated rows are listed, and an expired waiver keeps waiving.**
  - Past-due rows in `retiring.json` and `exemptions.json`, and rows that name a closed issue, become cleanup items, not failures.
  - Today: 23 `retiring.json` rows are due 2026-12-24 (#2872, #2984), 48 more on 2026-12-31 (#2881, #3004, #3005), and 46 `exemptions.json` rows on 2026-12-31. Any row with uses left fails promotion from 25 Dec on the calendar alone, so this must land before 24 Dec.
  - **Rows that touch security or data**, shown separately for the overseer:
    - 5 `retiring.json` rows are the owner-pinned compatibility of 11 Dec: `storeOldJobAudio`, pre-word-time voice notes, samples without a turn, `lifelog` manifests, `speakerKinds` reader. Their date forcing a deletion is the risk, because stored audio and paid transcripts would lose their reader. Listing them protects data. They are flagged for the owner as "remove only with the archive migration".
    - 46 `exemptions.json` rows waive a blocking check: 45 are layer-zone boundaries (`fallow`, `fallow-memory-zones`, voice split #3005), and 1 is `whole-reads` on `apps/server/src/memory/matters/` (#2881). Once past due, the waiver stays in force and the row is listed. No new waiver is allowed without a row, as today.
    - None of the dated rows guards privacy, sends or secrets.
- **D5. Listed test files and sections still run, in a report-only step.**
  - They run under `listedTest` (`test.skipIf(!process.env.LIFE_LISTED)`) in the normal suites. A separate `listed tests` step runs them with `LIFE_LISTED=1` and never fails the run.
  - Files stay where they are, so script-folders' "test beside its script" rule still holds.
- **D6. Risk-table exact-equality ratchets become ≤.** A cleanup PR that lowers a count is no longer refused for not
  lowering the table in the same PR. Lowering the table stays the cleanup's job.
- **D7. Out of scope.**
  - Not touched: `promotion.ts`, `promotion-repair.ts`, `publication.py` (the Astra thread owns them), portable.yml, release.yml, production.yml.
  - The daily cleanup thread is set up separately: scheduled, reading the list.

## Blocks or listed

| Check | Class | Why |
|---|---|---|
| tsc types, xcodebuild, swift test (all), openapi, py compile, identity and voice tests, periphery's builds | blocks | Build and tests |
| Every other unit and integration test (apps, scripts/evals, release, door and gate tooling) | blocks | Tests |
| Biome correctness, security (incl. noSecrets), suspicious (except noConsole and noMisplacedAssertion), risk nursery (noFloatingPromises, noMisusedPromises, useAwaitThenable, noUnsafeReturn, noUnsafeTypeAssertion, useStrictBooleanExpressions, noImpliedEval, noUnmodifiedLoopCondition, noPromiseExecutorReturn, useAtomicUpdates), plugin invariants (send door, rejected work, model tools, recorded content as data, archive tx, layer sqlite, epoch date, server console) | blocks | Risk lint and invariants |
| Biome format, assist, style, complexity, performance, style nursery, noConsole, noMisplacedAssertion, no-async-xOf plugin | listed | Style |
| Biome nursery rule on neither list | blocks | Unknown → blocks |
| biome-suppressions and swift-suppressions on risk rules | blocks | They hide risk |
| biome-suppressions on noBarrelFile, noNamespaceImport, style rules | listed | Style |
| fallow boundaries, policy violations, unresolved imports, missing deps, fallow-ignore markers | blocks | Layer invariants and packaged-app build |
| fallow complexity, 800 lines, shallow directories, unused files/exports/types; dupes; line-caps; imports.test 800 lines, 600 chars, unique names | listed | Size and style |
| what-leaves, scrub, outgoing (pre-push) | blocks | Privacy |
| behaviour-baseline, prompt-versions, regression cases, voice and attention evals | blocks | Behaviour changes need his OK |
| Memory writers, reads, folds, derived stores, archive surface rules, shared phone/sha/JSONL helpers, layer-homes wire-schema rule, store zones, import cycles | blocks | Data correctness |
| Door policy, write list, plugin boundary and release, provider imports, model runtime boundaries, answer taps, relay wire, voice token hash, script-helpers' release/signing/tag rules, stale script paths in workflows | blocks | Security and invariants |
| bounded-caches, query plans, whole reads, memory index work | blocks | Scale |
| Wire fixtures, Swift enums and ref kinds, ask coverage, push categories, setup pages, shipped tool names, e2e owner requests | blocks | Wire and behaviour |
| swiftlint production force_try/force_unwrapping, IUOs, unhandled throwing task, discarded observer; Swift AST no-try-optional, unchecked-sendable, detached-task, dispatch-main, async-in-body, decoder-in-wire, urlsession-in-views, preview-inside-debug; swift-toolchain Swift 6 strict and warnings-as-errors | blocks | Crash and concurrency |
| swiftlint style rules (incl. explicit types, ACL, length); swift-ceilings; Swift AST ambient-now, default-file-manager, literal-sleep, spacing, nav-stack, legacy observation, grab-bag; periphery unused findings; swift format | listed | Style |
| naming: connector tool registration set | blocks | Connector behaviour |
| naming: retired names, evidence digests, names.test | listed | Naming |
| Dated exemptions and retiring rows; real-time-in-tests, test-spawns, test-only-exports, prompts doc, instructions paths, health map, glossary and doc-sync sections; brand, marks, design system, gallery; ui-copy repeats and apostrophes | listed | Hygiene, docs and visuals |
| Merge door review evidence and approvals | blocks | Owner approval chain |

**Unclear, so they block, flagged for the owner:**
- design types (a build, but never shipped);
- swiftlint incompatible_concurrency, no_empty_block, optional_data_string_conversion, private SwiftUI state, Codable raw values;
- `swift-no-standard-defaults` (can split app/extension state);
- `scripts/gen` freshness tests (some feed shipped Swift);
- ui-copy "never name the Mac" and chat marks (his wording);
- brand drift (visual, but he approved it).

## Changes

| # | Where | What |
|---|---|---|
| C1 | new `scripts/gates/finding-classes.ts` | The table as data. `isListed(tool, key)`. `appendListed()` writes to `<git common dir>/life-cleanup/listed.jsonl` locally, and to the step summary on hosted runners. |
| C2 | `scripts/gates/findings-baseline.ts` | Split problems in `checkFindingBaseline` and `changedBiomeProblems`. Listed problems are printed and appended; only block problems set the exit code. This one point covers Biome, fallow, dupes, swiftlint, Swift AST and periphery in `bun run check`, hosted runs and promotion. |
| C3 | `scripts/gates/baselines.ts` | `risesOf` lists rises in listed tables and keys. `datedProblemsOf` becomes listed (D4). This also covers the merge door's `checkBaselinesMerge`. |
| C4 | `scripts/gates/check-runner.ts`, `scripts/gates/hosted-check.ts` | A whole listed step (dupes, swift format, listed tests) records instead of failing. |
| C5 | Listed tests | `listedTest` helper, swapped in one line at a time on the listed tests and sections. |
| C6 | `scripts/doors/merge-pr.ts` | `checkRetiringMerge` errors become listed warnings. |
| C7 | Risk-table tests | Exact equality becomes ≤ (D6). |
| C8 | Docs | CONTRIBUTING "What blocks", glossary "listed finding", one AGENTS.md line, `.claude/rules/` where a gate is described. |

Estimate: about 400 lines, mostly data and one-line swaps. No config, workflow or ceiling files change.

## Proof

- Unit tests for `isListed`, including defaults for unknown keys. The split in C2 and C3 is tested both ways: a listed key over its ceiling passes and is appended; a risk key over its ceiling fails.
- Replay main at the commit that held v0.10.0 (after #3393): the style failures become listed, and a seeded `noFloatingPromises` rise and a seeded `force_unwrapping` in production still fail.
- With the clock set to 2026-12-25, dated rows are listed and not failed.
- Static checks on the touched files. Hosted static and application groups dispatched on the branch, listed as pending.

## Milestones

- [ ] Plan review (one reviewer, full code access)
- [ ] Table sent to the overseer
- [ ] C1–C8 in one PR, reviewed. It lands after v0.10.0 is promoted and before 24 Dec.
- [ ] #3411 closed with a pointer here
