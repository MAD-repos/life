# Style findings are listed, real risks block [PLANNED]

Created: 2026-12-17
Updated: 2026-12-17 (reshaped after plan review of 5e09989a98)
Branch: plan/style-listed

## Why

On 17 Dec the owner said "yes", in their own words in the overseer thread, to this rule:
- Style findings never block a merge or a release. They go on a list that a daily cleanup works through.
- Build and test failures, privacy and security, behaviour changes made without the owner's OK, and risk-type lint still block. Risk-type lint includes unsafe concurrency and suppressions that hide it.

v0.10.0 was held up by findings that no user can feel. For example, swiftlint `explicit_type_interface` reported 8,742 findings against a ceiling of 8,683.

## Decisions

- **D1. One classification, applied inside the runners that already exist.**
  - `scripts/gates/finding-classes.ts` holds the data for each rule, taken from `plan/2026-12-17-style-listed-rules.json`. Every rule currently in a baseline has a class: Biome (188 rules and plugins), swiftlint (production and test prefixes split) and Swift AST.
  - **Defaults for rules not in the data:**
    - a Biome `style`, `complexity`, `performance`, `format` or `assist` rule is listed;
    - any other unknown rule blocks, including an unknown nursery rule.
  - **"Flag" means it keeps blocking** and goes on the owner's list below.
  - **How keys are classified:**
    - Biome plugin keys `path:message` are classified by their message.
    - Swift AST keys `rule:file:line` by their rule id.
    - swiftlint keys by `production/` and `tests/` plus the rule name.
    - fallow keys by their category.
- **D2. Ceilings are the list. Raising a ceiling still blocks.**
  - A listed finding over its ceiling is printed as `listed:` and does not fail.
  - Every rise in a baseline or ceiling file still fails, as `baselines.ts` checks today. Once over-ceiling findings are listed, nobody needs to raise a ceiling, so the list's input can't be erased.
  - There is no separate list file. The daily cleanup runs the gates and reads the `listed:` lines.
- **D3. No merge-time check for now, and #3411 is closed.**
  - #3411 edits `publication.py`, which the release thread owns.
  - Promotion's hosted static group already blocks privacy (what-leaves, scrub) and every risk rule before production.
  - The owner's proposal mentioned a fast merge-time check for real blockers. Having none for now is **flagged as their decision**, not settled here.
- **D4. Dated rows are listed. New rows and expired waivers are handled strictly.**
  - **What is due:**
    - `retiring.json` has 22 rows due 2026-12-24 and 46 due 2026-12-31. Only rows with uses left fail: 2 on 24 Dec, 6 on 31 Dec.
    - `exemptions.json` has 46 rows due 2026-12-31: 45 layer-zone waivers and 1 `whole-reads`.
  - **When dates pass:**
    - A past-due row, or a row naming a closed issue, is listed.
    - An expired waiver stays in force.
    - A row that is new against the base and already past due still blocks, so no fresh waiver can get in.
  - **Shown separately for the owner, because they touch data:**
    - The 2 rows due 24 Dec with uses left (#2872 `OldJob` and `oldJobs` in `apps/ios/Kit/Sources/Upload`) read the phone's "completed parts whose audio isn't sent". They are the first to expire.
    - The 5 owner-pinned compatibility rows of 11 Dec protect old audio and paid transcripts.
    - In both cases a date that forces deletion is the risk, so listing them protects data.
    - The 45 layer-zone waivers back the "dependencies point one way" invariant. They stay in force past their date.
- **D5. Listed test files and sections are skipped in the normal suites.**
  - They use `listedTest = test.skipIf(!process.env.LIFE_LISTED)`. Blocking sections stay as they are.
  - `biome-suppressions.test.ts` is split into its risk-rule part (which blocks) and its style-rule part (which is listed).
  - There is no extra step. The daily cleanup runs `LIFE_LISTED=1 bun test <files>`.
- **D6. Out of scope.**
  - Untouched: `promotion.ts`, `promotion-repair.ts`, `publication.py`, every workflow file, and every ceiling or baseline value.
  - The daily cleanup thread is set up separately.

## Blocks or listed (summary; full data in the JSON)

| Area | Blocks | Listed |
|---|---|---|
| Builds and tests (tsc, xcodebuild, swift test, every unit/integration test, evals, behaviour-baseline, prompt versions, regression cases) | all | - |
| Privacy and security (what-leaves, scrub, outgoing, noSecrets, door policy, write list, plugin boundary, provider imports, release signing and tag rules) | all | - |
| Data and invariants (memory writers, reads and folds, archive rules, shared helpers, wire fixtures, store zones, import cycles, fallow boundaries and policy, unresolved imports, deps, ignore markers) | all | - |
| Biome nursery (101) | 17, e.g. noFloatingPromises, noMisusedPromises, useAwaitThenable, useAtomicUpdates, noUnsafePlusOperands, noMapSpread, noThisOutsideOfClass, useControlLabel, + 15 flagged | 69 (explicit types, test assertion style, naming, redundant code, Tailwind/CSS) |
| Biome other and plugins (87) | 26: correctness, security, risky suspicious (noFocusedTests, noConditionalExpect, useArraySortCompare, noLoopFunc), the invariant plugins (send door, rejected work, model tools, recorded content as data, archive tx, layer sqlite, MCP registrar and zod) + 10 flagged | 51: format, assist, style, complexity, performance, noShadow, noExportsInTest, noMisplacedAssertion, no-async-xOf and 3 placement plugins |
| Swift (114) | 13: production force_try/force_unwrapping, IUOs, unhandled throwing task, discarded observer, optional data string, accessibility label/trait, Swift AST try-optional, unchecked-sendable, detached-task, fixed-height + 8 flagged | 93: style rules incl. explicit types, ACL, length, test force_*, ceilings, ambient-now, literal-sleep, spacing |
| fallow complexity, file length, shallow dirs, unused; dupes; line caps; periphery unused; swift format | - | all |
| naming: connector tool registration set | blocks | - |
| naming: retired names, evidence digests, names.test | - | listed |
| Hygiene and docs (real-time-in-tests, test-spawns, prompts doc, instruction paths, health map, glossary sync, brand, design system, gallery, ui-copy repeats) | - | all |
| Dated rows (D4) | new past-due rows | past-due and closed-issue rows |
| Ceiling and baseline rises | all | - |

**Flagged, so they keep blocking.** The owner decides on each:
- **Biome:**
  - noExplicitAny, noUnsafeReturn, noUnsafeTypeAssertion, useStrictBooleanExpressions, noMixedReturns, noUselessRecursion, noBreakInNestedLoop, noConfusingArraySplice, noProcessExit, usePromiseRejectErrors, useNullishCoalescing, noUnnecessaryConditions;
  - noConsole and the server-console plugin (logs can reach mail), epoch date, platform seam;
  - noUndeclaredClasses, useReactCompiler, Tailwind static classes, useBaseline, useJsonImportAttributes, noArraySortForMinMax.
- **Swift:** no_empty_block, private SwiftUI state, Codable raw values, incompatible_concurrency_annotation, nav stack only in router, async orchestration in body, dispatch-main, optional-pairing target.
- **Other:**
  - design types, a build that never ships;
  - `scripts/gen` freshness tests, since some feed shipped Swift;
  - ui-copy "never name the Mac" and chat marks, which is the owner's wording;
  - brand drift.

## Changes

| # | Where | What |
|---|---|---|
| C1 | new `scripts/gates/finding-classes.ts` | The data and `classOf(tool, key)`, with the key parsing from D1. |
| C2 | `scripts/gates/findings-baseline.ts`, `scripts/gates/ts-static.ts` | Classify by key before problems become strings. `checkFindingBaseline`, `changedBiomeProblems` and the scoped `reportScopedBiome` path print listed findings and fail only on blocking ones. Rises stay blocking. This covers the full check, the scoped check, the preflight, hosted groups and promotion for Biome, fallow, dupes, swiftlint, Swift AST and periphery. |
| C3 | `scripts/gates/baselines.ts` | `datedProblemsOf` lists past-due and closed-issue rows, except rows new against the base. Nothing else changes. |
| C4 | `scripts/gates/check-runner.ts`, `scripts/gates/hosted-check.ts`, `tools/life-naming.py` | A step whose findings are all listed, dupes and swift format, records instead of failing. A crash in those tools is also only listed. naming: `--check-all` exits non-zero only on registration-set findings; retired-name and evidence findings print as listed. |
| C5 | Listed tests | The `listedTest` swaps, and the `biome-suppressions` split. |
| C6 | `scripts/gates/retiring.ts` (`checkRetiringMerge`) | Date and closed-issue errors become listed. Parse errors, removed entries and rising uses stay blocking. |
| C7 | Docs | CONTRIBUTING "What blocks", the glossary entry "listed finding", one AGENTS.md line, and the gate descriptions in `.claude/rules/`. |

The estimate is about 450 lines, most of it data.

## Proof

- Unit tests for `classOf`:
  - each key format (plugin message, Swift AST rule:file:line, swiftlint prefixes, fallow categories);
  - the defaults;
  - a raised ceiling still fails.
- Seeded runs, local only:
  - scoped `bun run check` with one new `useExplicitType` finding: passes and prints `listed:`;
  - the same run with a new `noFloatingPromises` finding: fails;
  - `bun scripts/gates/hosted-check.ts static` with style seeds (a swiftlint `explicit_type_interface` rise, a Swift AST `ambient-now`) passes;
  - the same run with risk seeds (production `force_unwrapping`, `useAwaitThenable`, the send-door plugin, a new past-due exemption row) fails.
- Clock set to 2026-12-25: the past-due rows are listed, not failures.
- Hosted static and application groups are dispatched on the branch and listed as pending.

## Milestones

- [x] Plan review (one reviewer, full code access): reshape. Blockers 1-9 are folded in above.
- [ ] Table sent to the overseer
- [ ] C1–C7 in one PR, reviewed. It lands after v0.10.0 is promoted, before 24 Dec.
- [ ] #3411 closed with a pointer here
