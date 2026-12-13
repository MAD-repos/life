# Finish naming and retire legacy state [IMPLEMENTING]

Created: 2026-12-13
Updated: 2026-12-13
Branch: t3/joint-naming-rehearsal
Thread: 95406a13-dbd4-4b79-9c05-58847cc196aa
Worktree: t3-a914f92a-3d1653d85ba5afc4
PRs: [#3134](https://github.com/eric-edouard/life/pull/3134), [#3137](https://github.com/eric-edouard/life/pull/3137), [#3141](https://github.com/eric-edouard/life/pull/3141), [#3143](https://github.com/eric-edouard/life/pull/3143)

## Objective

Give fresh installs, upgrades and restores the same vocabulary and behavior. Preserve evidence, audio,
permissions and pending work. No silent changes to who can act, spend or send. One coordinator owns
delivery. This plan supersedes both execution queues and retains their detailed requirements.

## Delivery

The joint switch landed in #3141. The first Mac startup refused a residual SQLite shared-memory
index before publishing any files. The previous app resumed. #3143 fixed normalization on private
copies and added regression coverage for both stale indexes and committed WAL rows.

A raw snapshot passed all 21 interruption checkpoints and an unchanged second run. The installed
app completed the conversion after a verified backup. Database integrity, record counts, worktree
registration, local Git isolation, helper startup and the 90-second stability check passed.
The phone updates its local cache on first launch of the matching client. Automatic releases stay off.
Post-delivery intent verification is tracked separately in the coordinating thread.

## Starting state

At b32608408, the [naming plan](2026-12-12-life-naming.md#clean-break-amendment--2026-12-13)
records 18 completed milestones. The [retirement plan](2026-12-13-legacy-retirement.md#milestones)
records one complete and six open. Counts are not estimates of remaining effort. Use both inventories,
all prior review resolutions and the single [conversion manifest](../docs/plans/2026-12-10-final-archive-migration/2026-12-13-migration-manifest.md)
as acceptance criteria. Both original recovery schedules are disabled. The two patches apply together. S1 on the restored snapshot passed 75 focused tests and offline validation of all 57 prompt versions including the 42 saved outcomes. The inventory differed only on three newly documented historical inputs. See the verified S1 snapshot below. Host staging landed in #3134. Voice preservation landed in #3137. The combined candidate remains local.

| Evidence                                                                                        | What it proves                                                                                                     | Still open                                                         |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| #3123 at 112b7ebf4, #3126 at 1c4da04be                                                          | Earlier rename and closure attribution landed                                                                      | Persisted state and active contracts                               |
| #3131 at 9ffda01c8, #3132 at 56e1ecf5f                                                          | Isolated staging, disabled settings and historical assignment protection                                           | Startup, restore and rollback                                      |
| Naming v4 on f96675b6f, SHA256 52800e6709f8218aeda4abb523d07b0c23189620a573e2eae21c08809e26943f | 722 files, includes B5 once. Prior verification found 42 passing saved outcomes for 21 stages and 70 offline tests | No merge. Verify against current tree. Never stack earlier patches |
| B6 replay tests, SHA256 1af0e4c894f0cee20746de11836577af78c060b5a0050312748ecccc269941ee        | Two unmerged test files, previously tested in isolation                                                            | Integrate at memory step, prove converted behavior                 |
| Manifest B8 and retirement D15                                                                  | Missing pack falsely held, retry failed to restore it. Corrupt job bytes survived retry and restore                | No repair patch. Preserve both recovery paths until proven         |

## Decisions

- D01 · 2026-12-13 · Owner. One plan, sequential work. Retire the two timers. A child owns one bounded result.
  Record a blocker and its release condition once. Recheck only on new evidence. No autonomous retry schedule.
- D02 · 2026-12-13 · Owner. One current model. Retain old names only as conversion inputs, refusal cases,
  immutable evidence or external formats. Preserve transcripts as history and start fresh sessions after the move.
  Keep naming D24–D33 and retirement D01–D19 except prior parallel orchestration. No unapproved live migration.
- D03 · 2026-12-13 · Agent. Validate naming in isolation first. Keep that candidate out of intermediate releases.
  Land additive preservation work on current main in dependency order. Reapply the candidate once to the result,
  resolve shared paths semantically and verify the exact combined revision before the one reader switch.
- D04 · 2026-12-13 · Agent. Keep the 17 evaluation inputs under the D19 digest. Verify saved receipts offline
  before any refresh. On drift identify the change and authorization first. Never repeat an unchanged paid run.

- D05 · 2026-12-13 · Owner. This coordinator implements every step sequentially. No delegated builds.
  Fresh Astra reviewers only for required reviews and verification. Fewest safe PRs and one final switch.
  Combine S2 with S5 preservation in a single voice PR when independent of the other changes.
  Combine S3 and S4 staging where they share one host contract. Keep work in plan order.
- D06 · 2026-12-13 · Independent review. S1 must preserve pending asks on a locked launch. Test unlock
  without restart, a failed conversion write, refresh and save. Do not overwrite before successful hydration.
  S3 must bound historical steps at v5, reserve v6 for naming, and stage B3 and B4 only after v6.
  Test an old backup with later steps registered, fresh parity and a no-op repeat. No startup registration until S6.

- D07 · 2026-12-13 · Agent. Cache files, client upgrades and conversion of old notification taps belong to
  LifeCache. The new target has its own measured 419-line ratchet. Transport, thread state and wire limits
  fell. No existing allowance rose. Decode durable asks before writing, withhold writes while protected,
  retry on unlock and foreground. A pairing reset must never revive the old queue.
- D08 · 2026-12-13 · Agent. Use only naming v5 on bf6ba80d2, SHA256
  da2c54ed1f7752e84e63e623994b4ec1b4922d532ce8986de22e59fcbc0622bb.
  Verified reverse and reapply. Keep the private patch outside Git until S6. This supersedes v4, preserves
  B5 and excludes the separate B6 fixtures. Recheck all overlapping files before integration.

- D09 · 2026-12-13 · Agent. S2 stays with S5 for one voice PR. Test a failed pendant upload after
  the imported job succeeds, restart and re-pair. Reconcile sealed packs on the next server inventory.
  Export and import check bytes independently against snapshot receipts. SQL status counts alone
  cannot authorize retirement. Keep both job recovery paths. Measure full-library verification cost
  before landing. S5 must prove the remaining reconciliation and refusal cases.

- D10 · 2026-12-13 · Agent. B1 has a fixed historical sequence. N2 owns v6. B3 and B4 share
  v7 on the isolated copy only. Reject multiple candidate owners without a pin or explicit ID. Keep
  unclaimed requests unclaimed. Only a unique runtime across matching sessions establishes the provider.
  Check restored file bytes before rehoming notes. Exercise the memory lock on scratch data only.
  No real startup registration or permanent writer changes until S6. Reconcile the v5 historical
  schema, fresh v7 columns, triggers, future writes, provider grouping and v7 repeat checks there.

- D11 · 2026-12-13 · Agent. The first PR combines service and memory preservation. Confirmed
  identical provider evidence can repeat. The provider is unknown if matching records disagree.
  Reused both B6 fixtures. The current collection contract uses undefined when file reads are off.
  Compare untouched correction and reply bytes before any service move. Keep all four historical
  reply readers until the full window and period-cursor comparisons pass on converted inputs.
  The in-place index rebuild, original and staged cursor boundaries and activation proof stay open.

- D12 · 2026-12-13 · Review of #3134. Keep billed amounts visible regardless of turn or day order.
  Test ownership and raw counts through the staged request file. Damage a scratch copy and verify
  that restore leaves every destination untouched.

- D13 · 2026-12-13 · Agent. #3134 landed as 0fb92a5f. Restore refuses altered scratch files.
  Re-homed the slow Codex send refusal case in the hook command test under #3004. Keep the
  remaining cursor and index comparisons at S6 because they need the joint reader candidate.
- D14 · 2026-12-13 · Agent. Reuse inventory digests only in this process on unchanged disk files.
  A synthetic 128 MiB across 32 files took 94 ms then 3 ms. A same-size overwrite was rejected.
  Verification of uploads, exports and imports always reads bytes. No live library benchmark.
  During replay, reject lost timestamps inside the final page transaction. Never report a retained
  owner turn as new. Explicit removals cancel only their own retained mark.

- D15 · 2026-12-13 · Review of #3137. Persist pack invalidation before snapshot success.
  Validate the staged database on resume. Verify a successful restore with independent receipts,
  refuse missing packs and protect unrelated replay timestamps when one turn is removed.

- D16 · 2026-12-13 · Agent. #3137 merged with the five-second rule enforced. The combined
  candidate now creates the same v7 service schema as a staged upgrade. Verify v5 and v6 separately.
  No startup conversion. S4 covers isolated replay, S6 covers installation and approval.

- D17 · 2026-12-13 · Agent. The three reply consumers keep different processed prefixes. Test
  extraction selection and the exact unread suffix of each across staging. Preserve original reply
  files in place. A move to another inode needs separate cursor reconstruction before activation.
- D18 · 2026-12-13 · Agent. Under naming D24, D25 and D33, shorten the pending requests tool
  description to stay within the existing 15,400-character limit. Retain free text, one question
  at a time, order, pagination and counts. Only its description fingerprint changes. The original
  17 prompt inputs and offline evaluation receipts still match. No new evaluation spend.
- D19 · 2026-12-13 · Agent. A synthetic experiment restored original files and Git pointers twice
  at each of eight interruption points. It tested a recovery sequence outside Life. Still require
  integrated lock, snapshot, startup, restore and interruption tests before the approved switch.

- D20 · 2026-12-13 · Agent. A repeated owner is admissible only when the sole assignment open at
  the request instant matches the original first assignment. Reject overlaps, gaps and contradictions.
  Preserve pins. The private rehearsal passed all four stages. No owner records in this checkout.
- D21 · 2026-12-13 · Agent. Install only the affected entries while holding writer locks. Leave reply
  files, corrections and archive in place. Retain originals and a fixed inventory outside the data repo.
  Recover interrupted publication before startup. A failed release may not restart an incompatible binary.
  Restore verifies exported bytes first and converts copies before publication. Refuse unsupported stores.
  Synthetic proof covered all 21 interruption points, restart, a second launch, mixed input, lock contention,
  Git registration, an older export and refusal before publication. Production remains gated on approval.

- D22 · 2026-12-13 · Agent. The encrypted restore case exceeded five seconds on Sunday.
  Re-home it in encrypted-restore.test.ts with a fixed weekday and the same six real assertions.
  The existing Sunday test retains pruning checks. 4.05 s alone versus 5.4 s. See #3004.

- D23 · 2026-12-13 · Owner approved the rehearsed list and activation after recovery tests, review and
  verified backup. Cover request history, ledger, service history, settings, credentials, registered
  worktree, chat reachability, spending reports, notification history and phone cache keys.
  Stop on mismatch. Exclude archive, original recordings and imports.
- D24 · 2026-12-13 · #3141 review. Refuse unconverted exports, rehome internal paths, validate restored
  stores, detect unchanged filenames, check both helper generations, reject unknown billing bases and
  prove exclusion under each writer lock and concurrent startup.

- D25 · 2026-12-13 · Owner includes verified new activity in the same stores. No new stores or unresolved records.

- D26 · 2026-12-13 · #3004. Keep all 21 interrupted switches in a dedicated rollback suite. Separate
  recovery and lock tests. Re-home encrypted restore with a lower-cost synthetic key. Under two seconds
  each on the focused run. The owner permits a pause for activation. Leave automatic releases disabled.

## Milestones

- [x] S1 Naming candidate · D01 D02 D04 D06. Blocked by: none. Local proof only. Reconcile v4 with main.
      Fix Swift lint and target budgets without increasing allowances. Verify client cache conversion, original
      pairing, locked-device retry, tap-only notifications, iOS and Android wire fixtures, prompt receipts,
      reserved names, send guard, CLI denial and retirement scan. Preserve navigation, cost and readiness behavior.
- [x] S2 Audio integrity · D02 D03. Blocked by: S1. Additive PR. Finish retirement M2 and B8 in voice backup,
      jobs and phone tests. Reproduce both failures permanently. Verify bytes against independent records on
      list, retry, export and restore. Test partial uploads, restart, re-pairing, imported and pendant jobs.
- [x] S3 Settings and service · D02 D03 D06. Blocked by: S2. Additive PR. Retirement M3, B1–B4 and N1–N2.
      Test historical v5 before v6, WAL snapshots, pins, provider uncertainty, cap attribution, completion times,
      unclaimed requests and disabled connectors. Wire staging under lock only. Keep activation disabled.
- [x] S4 Memory and replay · D02 D03. Blocked by: S3. Additive PR. Retirement M4, B5–B7 and N3–N4.
      Reuse B6 fixtures. Prove window order, correction history, pending sends, payment controls, silent inbox,
      ledger snapshots, cursor rebuild and index parity. Never write the archive.
- [x] S5 Voice preservation · D02 D03. Blocked by: S4. Additive PR. Retirement M5–M6, B8–B11.
      Prove complete audio restoration, source maps, job separation, speaker evidence, stable order, null timings,
      binary contracts and replayed marks without rebilling. Use the Voice REST boundary.
- [x] S6 Joint switch · D02 D03 D04. Blocked by: S5. D23 authorizes activation after checks.
      One PR for naming M19 and retirement M7. Test fresh, upgrade, restore, interruption between installs,
      whole-root rollback including Git pointers, second run with zero changes, mixed-version refusal and no
      dispatch, send, spend or notification. Verify original and staged bytes separately. Remove old readers,
      temporary rehearsal and allowances only after parity. Repeat affected client, migration and permission
      proofs on the combined tree. Require repository checks, independent verdict and post-merge intent verification.

- [x] S7 Request vocabulary and migration code · D28 D29 D30. Blocked by: S6.
- [x] S8 Targeted verification · D28 D29 D30. Blocked by: S7. Rehearsal, live synthetic cases and regression tests.
- [x] S9 Repository checks · D28 D29 D30. Blocked by: S8.
- [x] S10 Review and landing · D28 D29 D30. Blocked by: S9.
- [ ] S11 Activation and independent verification · D28 D29 D30. Blocked by: S10.

## Earlier stage results

S4 passed on the staged candidate. The extraction windows selected three, two and zero fixture units.
Summary, mentions and histories kept two, one and zero unread rows respectively, with no reset.
The combined client passed 674 connector tests. Its cache budget fell from 419 to 414 lines.
The v7 candidate remains local. No live files, helper state, archive or pairing were changed.

Host preservation passed the scoped repository gate on b4082e79f with 3371 application tests and
413 static tests. An additional focused run covered 67 checks on projections, changed periods, derived
stores, payment preview and indexes. Evidence is synthetic. No production reader was removed.

S3 local proof only. 72 tests passed for restore, staging, settings, spend and timing. The rehearsal
reads committed WAL state before the writer closes. A project remains open until assignment closure.
The normal startup path remains unchanged. The original release gate still applies.

S2 and S5 local proof. 27 server tests and four phone uploader tests passed, including changed bytes with
matching size, a corrupt manifest-consistent restore, interrupted upload, restart and pairing changes.
24 feed tests and 51 naming, voice note and export tests passed. No service restart or live verification. The reviewed voice PR passed the full landing gate and merged as 076967d73.

S1 local proof only. 674 connector tests, 99 server and gate tests, Android wire tests and iOS Release
simulator build passed. SwiftLint matched after lowering five counts. The full naming scan returned no
violations. Verified 57 prompt version records offline with no paid refresh. The Release build preceded
the final decoder access modifier and test cleanup. Rerun on S6. No reader switch shipped.

## Debt plan

Size: big
Risk: strict (stored data, permissions, sends, backup and restore)
Signed: codex/gpt-6.3-astra (effort: medium), thread: Investigate Renaming Change Outcome (95406a13-dbd4-4b79-9c05-58847cc196aa)
Inventory: rg 'rehearseNaming|stageNaming' apps/server/src/host/backups/final-migration.ts:67,88,
scripts/gates/swift-toolchain.test.ts:234–235, apps/voice-server/src/backup/backup.test.ts:90.
Use the full caller inventories in both linked debt plans and manifest rows N1–N4 and B1–B11.
Shape: one host coordinator, versioned store steps, one vocabulary across callers, typed conversion at the boundary.
State: existing store owners retain writes. Only the host owns the activation journal and sealed snapshot inventory.
Deletes: aliases, overlapping readers, obsolete recovery paths after parity, temporary synthetic command and allowances.
Behavior: reject ambiguous inputs before writes. Preserve original transcripts, external formats and all actions in flight.
Net lines: naming snapshot +8813 / −4071, replay tests +594 / −4. Measure remaining deltas per PR.
Regression case: none: coordination only. Each production fix carries its own named case.

### D27 · 2026-12-13 · S6 activation correction

The installed helper refused a copied SQLite shared-memory file before publication. A byte copy reproduced it.
The owner authorizes verified new activity, the listed stores and a brief pause. Raw files stay under app locks.

## Debt plan

Size: medium
Risk: strict (migration)
Signed: codex/gpt-6.3-astra (effort: medium), thread: Investigate Renaming Change Outcome (95406a13-dbd4-4b79-9c05-58847cc196aa)
Inventory: rg 'normalizeDb|sqlite_sidecar_present|checkDbAndSidecars' under apps/server/src.
host/backups/migration-snapshot.ts:133,161,219 prepares private copies. agent-service/naming-migration-state.ts:252 and naming-migration-data.ts:621 reject sidecars. migration-install.ts:83 preserves originals.
Shape: use one copy normalizer. Require confirmed DELETE mode and integrity, close the handle, then remove only disposable shared memory and empty WAL on that private copy. Reject nonempty residual journals. Rehearse using raw files, including WAL.
State: none
Deletes: assumption that SQLite deletes every shared-memory file when leaving WAL mode.
Behavior: preserve the last committed WAL rows and original files on failure. Keep all refusal checks. No new live targets.
Net lines: expected +54 / -5
Regression case: naming-wal-copy

### D28 · 2026-12-13 · Active request vocabulary

Independent verification found the old noun in the phone's naming callback. Reopen S6 for a
contextual scan of the same concept in client and server code, current examples, help and tests.
Preserve unrelated choices, API terms controlled by providers, immutable evidence and historical inputs.
No changes to external calendar identities or existing user-authored content. A derived index rebuild
and any correction label conversion require separate approval before activation.

## Debt plan

Size: medium
Risk: strict (agent service, owner request callers)
Signed: codex/gpt-6.3-astra (effort: medium), thread: Investigate Renaming Change Outcome (95406a13-dbd4-4b79-9c05-58847cc196aa)
Inventory: rg -i decision apps packages scripts. LifeStore+Actions.swift:145 binds the request from ThreadRequests.swift:439.
NotificationViewController.swift:46 and CardFullScreenView.swift:373 name the same model.
memory/owner-requests/submitted-request-state.ts and host/matters/matter-rows.ts:42 name request folds and counts.
Shape: reuse RequestForOwner and the existing vocabulary consistently. Inspect compound identifiers and prose separately.
State: no new source of truth. Stored formats remain gated on approval.
Deletes: private synonyms for owner requests and obsolete references in help.
Behavior: preserve delivery, action handling, privacy, IDs and test intent. No replay or backfill.
Net lines: expected +550 / -550
Regression case: request-vocabulary

D29 · Owner approves rebuilding only the four request tables and related indexes through the
existing derived index version change (memory/index/memory-store.ts:41,155–170) and coordinated
client names for the computed wait state (memory/matters/matters.ts:238 and Matter.swift:43).
No model run. Use the app's rebuild of that single derived database and prove parity.

D30 · Owner requests a clean break including the nine historical dismissals. Change only the kind
of each matching correction, preserve all other values, order and bytes of untouched lines. Stage under
the existing app startup locks, save the original first, commit only the correction log, verify before
marking complete and support interrupted retry. Apply the same conversion to verified import scratch.
Retain no alias in current readers. Keep original calendar metadata as external idempotency evidence.
D29 clarification: four table definitions and related indexes change. The version change rebuilds the
entire single derived index, including unrelated projections. Check their reads after rebuild and reopen.
Include live docs, glossary, test fixtures and tool help in the scan.

D31 · The branch push found an intermittent off-Darwin runner failure. The original test passed
twice alone. Multiple fake child processes append tab-separated fields to one log in the portable
fixture. Isolate each process's output, then read and validate all records after exit, keeping all
assertions. Move the Linux case to check-runner-portable.test.ts and follow the path in the scope
list and its assertion. No change to which tests run or to production scheduling. Verify both OS cases,
scope selection and the standard push gate. No timing waiver or rule change.

D32 · The owner retired the old review and publication workflow for this migration.
Use the reviewed tree and an exact-head merge for #3144. The rewritten single commit
matched the tested tree byte for byte in independent review. No debt verdict carried forward.
Release 6f31fd497 passed backup verification, startup monitoring, dismissal preservation,
derived table parity and signed phone download comparison. Independent intent verification
is recorded separately from publication. Device installation remains an owner action.

D33 · Independent verification found retired method names wrapping the current wire tools.
Rename internal symbols and their references together across both phone clients, the server,
tests, writer registry and active guidance. Distinguish appending an instruction from applying
one and syncing a recorder setting from saving words. Extend the naming scan to reject the
retired identifiers. Preserve wire strings, prompts, historical evidence, stored data and actions.
Run the naming, client and repository checks. Review the full diff and publish matching builds.

D34 · The rebill skill must distinguish finishing the current assignment from closing a matter.
Follow the agent brief for open steps. Keep any follow-up pending until answered, and do not retry
payments. Check the remaining active guidance against the writer. Publish the plugin with a new
version and matching payload digest, update its installed copy and verify it against the release.
The third unsuccessful independent check stops automatic verification retries.
