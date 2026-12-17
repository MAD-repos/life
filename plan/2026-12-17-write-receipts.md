# Every Ask Life write leaves a true receipt [IMPLEMENTING]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/write-receipts

An Ask Life turn can say "I'm clearing your matters" when nothing was cleared. It can also make a durable change that he never sees named. In turn 1523 a v11 brief sent a bulk cleanup into an unrequested `truth/` project. The reply claimed the cleanup was under way. The cleanup happened only because the directory writer also appended his words to `told-life.jsonl`, which the matter observer read ~11 minutes later. That writer also produced an extraction about the stray project. The brief is fixed (v13 installed, v14 on main). Code still accepts any recent owner words as `said` for a directory write. It falls back to his last message when `said` matches nothing, and records every write as an anonymous `{kind:"done"}` that the phone never shows.

Unhobble stance: meaning and routing stay the model's judgment. No intent classifier, no claim parser. Code guarantees what is checkable: provenance of the words, and a writer-generated, durable statement of what changed.

## Decisions (owner's "go", 17 Dec 2026)

1. **Directory writes quote him.** `change_directory_entry` uses `caller.hisWords(said, "quote")`: a verbatim quote of this turn or a recent ask, never the silent last-message fallback. Card answers (`addDirectoryEntryByHisWord`, `addOrganizationPersonByHisWord`) and the connector keep their own evidence. This proves provenance only. It does not prove intent, and the receipt covers intent.
2. **Directory writes stop feeding told-life.** Drop `recordToldLife(a.said)` from `changeDirectoryEntry`. `recordOwnerChange` already keeps the authorization, and `docs/SCHEMA.md` names `save_owner_words_to_memory` as told-life's only writer. His words on a directory change no longer become memory units, so the observer never acts on them. His words remain in the commit message and the owner-change ledger.
3. **Each act carries its receipt line.** `MainSessionAct` `done` gains `what?: string`, a short plain line written by the writer from what it actually changed (`Added project "…"`, `Dropped matter "…"`, `Added to-do "…"`, `Changed setting …`). It is never model text. Every shared write that calls `acted({kind:"done"})` supplies it. `savedWords` stays as it is. No refused/unknown statuses: a refused write records no act, and handoffs already show as handed-work rows. An answer with no act shows no receipt.
4. **Receipts persist.** `thread_entry` gains `acts text not null default '[]'`, written in the answer's transaction (`answerEntry`) and returned by the thread history read. Store step `thread-entry-acts` (`alter table … add column`) bumps `STORE_VERSION` 10→11 and runs at helper start with its dated backup. Old entries truly lack acts, so there is no backfill. The stored-shape change is recorded in this PR's file under `docs/plans/2026-12-10-rebuild-data-changes/`.
5. **The writer can remove a project.** `change_directory_entry` `remove` for `kind: project` deletes `truth/projects/<id>.md`, checked on a copy first. It is refused when anything in `truth/` still names it (existing `integrity`). Memory lines that cite the project keep their text. Reads already resolve projects through `truth/`, so a missing id resolves to nothing.
6. **Phone display is a contract handoff.** Per the 4 Dec ruling, the visible receipt row belongs to the iOS UI thread. This PR ships the wire: `what` in acts, and acts on history entries. Swift `MainSessionAct.done` decodes `what` so nothing is dropped. The iOS UI thread gets the contract and draws the row.

## Plan review (Codex Astra, 17 Dec): reshape, folded in

- Acts persist as they happen: `keepAct` appends the act to the turn's root `thread_entry.acts` in the same call, so a committed write keeps its receipt when the model later fails, times out, is stopped or the helper restarts. A steered ask's acts go to the root entry.
- `what` only on a confirmed change: `delete_from_memory` previews and mismatched digests, `correct_memory` results that changed nothing, and refusals record no act. Wording follows the outcome (settings name each key, revoke names the app, design names the change, Mac step says opened, not changed). `create_matter` (work-tools) is included.
- Project remove: `id` must be a slug and must equal the file's declared id. Refused while any open matter is filed under the project (`matter-list.ts` falls back to the id). Closed history keeps the bare id, as today for any renamed project.
- Phone wire: `MemoryReceipt` keeps `changes` (the `what` lines) beside `words`. Carried through live answer, history adoption and cache. `blankThreadEntries` clears `acts` with the words.
- Overlap: `plan/2026-12-17-ask-life-native-continuity.md` (PAUSED) covers handoff status, not write receipts. No shared code is changed except `keepAct`'s write.

## Proof

- Main-session test, synthetic: "clear all of the test applicant matters" words, a directory `add` with a paraphrased `said`, refused with the quote error. With the verbatim words it succeeds. The answer's acts carry `what: Added project "…"`. `readToldLife` is unchanged, and history returns the same acts after reload.
- A turn whose reply claims work with no act returns `acts: []` live and from history.
- Directory tests: a project `remove` succeeds when nothing names it and is refused when a goal or person names it. The add path writes no told-life line.
- Store step test: a v10 store gains the column with entries intact. A fresh store matches the stepped one.
- Each `acted` site covered by one assertion on its `what` (table test over the shared writes).
- `bun run check` green.

## After merge (live checkout, his yes given)

Remove the stray project through the writer with his words. Record an `outdated` correction for its extraction. Hand the receipt contract to the iOS UI thread.

## Milestones

- [x] Plan review · P1
- [x] Quote + told-life + project remove · B1
- [x] Act receipt lines on every shared write · B2
- [x] Persist acts and return them in history · B3
- [x] Swift decode of `what` · B4
- [ ] Checks and PR review · R1
- [ ] Merge, remove the stray project, hand off the phone row · L1
