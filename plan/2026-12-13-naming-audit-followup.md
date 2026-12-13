# Naming audit follow-up [REVIEWING]

Created: 2026-12-13
Updated: 2026-12-13
Branch: fix/life-naming-audit
Thread: 95406a13-dbd4-4b79-9c05-58847cc196aa
Worktree: t3-a914f92a-3d1653d85ba5afc4

## Objective

Resolve the ten audit groups across installed consumer instructions and Life. Preserve stored records, replay keys, historical evidence, valid unrelated operations and the existing public contract.

## Current state

[Agent-config #253](https://github.com/eric-edouard/agent-config/pull/253) merged after Gemini reviewed 6ab4d24052a0dd296179f2c8bd152728499cf634 against ab51cc7582c1b4b83eab631d4affaea9ee844e3e. Life refreshed after #3147. The Life check passed. Independent review and deployment remain.

## Decisions

D01 · 2026-12-13 · Owner approved the audit follow-up. Two sequential changes, one per repository. Use Gemini Neon for these reviews.
D02 · 2026-12-13 · Agent. In agent-config correct the direct event entry, arguments, help and guidance. Exercise synthetic cursor forwarding, refusal and shutdown without live events. Prefer current local discovery. Check separate v5 ownership without removing integrations or exercising writes.
D03 · 2026-12-13 · Agent. In Life distinguish provider reachability from readiness, budget combined rebill options, correct final-step and button descriptions. Rename active tool symbols and misleading request/assignment terms across callers, tests and docs. Derive spelling checks from the mapping. Preserve independent operations and exempt evidence only by context. Test failed responses, verify labels and limits, run naming and affected client/server checks. Revert code on regression, no data rollback.

D04 · 2026-12-13 · Plan review. Keep any HTTP response as reachability, label it reachable only, keep setup failures. Bump plugin and digest together. Run repo-local spelling checks, inspect evidence deltas, check consumer instructions separately. Run Swift checks. No new wire aliases.
D05 · 2026-12-13 · Plan review. Test the watcher with isolated HOME and PATH, guard missing entry, use action log for routing, leave unverified build unknown and check requestsForOwner at closure. Prefer local tools, document external discovery limitations. Prepare both PRs sequentially. Stop at the legacy merge gate without owner exception. After authorized merge fast-forward, preserve local lock edits, run installer and verify plugin and app deployment separately.

D06 · 2026-12-13 · Agent. Disambiguated appointment snapshot and candidate readers from the calendar tool. Kept the health query and historical records. A reviewed send-rule evidence digest changed only because its chat writer identifier changed. Updated the verification fixture digest for the new symbol checks.

D07 · 2026-12-13 · Current workflow. Use focused review on the current merge base and head, then the normal merge tool. Supersedes the legacy gate concern in D05. Agent-config owns watcher, instructions and wrapper tests (blocked by none). Life owns code, docs and naming checks (delivery follows the watcher). No changes to voice recordings or backups.

D08 · 2026-12-13 · Owner approved reusing verified prompt evidence, merging after checks and installing both fixes. Document the exact prior source revision and hashes. Keep original model calls unchanged. Revert to the prior signed build on failed installation. No data changes.

D10 · 2026-12-13 · Focused review. Restore ordinary verification verbs in the helper reference and exercise the real retirement scanner on caller spellings and the narrow health query exception. Recheck the new head before landing.

## Open questions

External v5 is managed separately by Codex Apps. No binding to the local deployment was established. Leave it unchanged and direct agents to local discovery.

## Milestones

- [x] M1 Reconcile audit · D01
- [x] M2 Repair watcher and guidance · D02
- [x] M3 Correct Life behavior and naming · D03
- [ ] M4 Test and independently review · D01
- [ ] M5 Deliver and verify · D01

## Outcome

Synthetic watcher delivery, cursor, refusal, missing entry, lost thread and shutdown passed. Independent review caught a macOS shell assertion and missing state guidance, fixed and rechecked. No retired tools found in the updated external instructions.

Life passed the strict naming scan, 16 Python tests, 407 targeted Bun tests, 1,160 Swift package tests including one expected timeout, and the iPhone simulator build for testing. Broader checks identified naming-related baseline changes, resolved in targeted reruns. Prompt evidence initially blocked the gate. Verified 21 original receipts covering 42 calls against the base. Of 17 hashed files only two differ, by one function identifier and comments. No new model calls.

On Life main 421d2ca058fb526a94860130690ca3a79a510657, all 33 focused merge and safety tests passed. The combined naming scan was empty. Offline verification confirmed all original receipts and call files are unchanged and valid for the original code. The validator identified 21 receipts whose code hash changed. Re-attested only that hash with provenance under D08. No bypass or fresh calls.

D09 · 2026-12-13 · Agent. Publish the same checked tree from a fresh branch on the focused review base. The original planning commits predate the required session trailers and remain intact on the planning branch. The watcher is installed and passed its synthetic test.
