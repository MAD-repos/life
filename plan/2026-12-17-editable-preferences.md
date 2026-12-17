# Editable preferences [DONE]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/unhobble-editable-user-preferences

## Outcome

Settings opens one plain-language Preferences document. You can read and edit what Life follows, dictate a new preference, and undo a change. Asking for an exception to “Keep answers brief” can amend it to “Keep answers brief except for strategy, where I want the reasoning.” One current preference reaches the main session, workers and observer. Original quotes and earlier versions belong in History. Preserve unrelated preferences and existing safety controls.

## Decisions for review, revision 1

- Use the existing append-only instruction ledger as the document. On iOS render its current text as editable paragraphs on one page, with a single active inline edit and Save, preserving identity across refreshes. An applicable scope and expiry stay visible with their paragraph. Allow editing the wording and scope in words. Keep end and permanent deletion distinct. Keep search, dictation and History. No effect picker in the ordinary prose flow. Machine controls stay separately identifiable and accessible, including the existing scoped chat and matter routes. Never silently turn a protected control into prose, drop a saved alert filter or invent a new alert.
- Keep the one owner-authorized write, phone tap checks, main session evidence, CLI and application to open matters. In the actual tool guidance and current context give Life the current wording and IDs and ask it to amend, consolidate or end affected preferences on the owner's word, preserving exceptions and unrelated intent. Keep genuinely distinct requests separate. No similarity threshold, taxonomy, extra model call, new prompt file or version bump. Historical quotes remain evidence, never extra active directives.
- Extend single replacement with optional additional IDs for consolidating prose in one synchronous append. Old lines have none. Serialize check and append across processes. Reject stale, missing, repeated or deleted targets and prevent a prose consolidation from swallowing code effects. Preserve finite durations on ordinary amendments. No live conversion or rewriting. Read active and historical state through the same links, including deletion masking. Show what restoring would supersede. Restore against the current successor, never add a rival beside it. Guard stale restores and avoid erasing unrelated content on a merged branch. Restore ended words explicitly. Keep machine effects, including exact alert predicates, intact.
- Keep scope, lifetime, evidence, deterministic delivery and permissions in code. Keep the existing scope of writes and send approvals. No automatic cleanup of stored personal data. Ship Mac before the matching phone. A failed edit leaves the draft visible. A stale target needs a refresh. Recovery uses history and the current writer.
- Update the glossary, applicable rules, consumer docs and generated contracts. Record any stored shape addition. All proof uses synthetic data.

## Proof

Exercise a refinement in different words, a merge, an independent preference in the same scope, one ending, a scoped exception, a stale concurrent edit and restore, and a rejected unauthorized write. Check the actual resulting active lines, model inputs and history. Check alert preservation and expiry. Exercise Swift wire requests and screen flow with fixtures. Run focused server, contract, design and Swift checks and seek light and dark simulator evidence within machine availability. Record gaps. Review the exact PR with Gemini, resolve blockers and merge via the repository door.

## Milestones

- [x] Plan · Inventory current readers, history and permission boundaries.
- [x] Plan review · Resolve independent findings before code.
- [x] Build · Implement the editor and amendment path in this checkout.
- [ ] Proof and Gemini review · Verify the workflow and resolve findings.
- [ ] Merge · Record the outcome and land when cleared.

Revision 2 passed independent plan review before implementation. The PR records the final review and landing separately.

## Revision 2, open matters

The first review found that a slow match can outlive an amendment and that a fresh ID loses a prior Undo. For persisted preferences, recheck active status after matching under the same short instruction lock used for amendments, immediately before synchronous dismissal. Re-read open matters and respect rejection of any predecessor through replacement and consolidation links. Never hold the lock over a model call. Exercise an end during a pending match and a real reopen followed by a rewrite and consolidation. Preserve the separate synthetic rule probe.

## Implementation outcome

One inline edit per paragraph keeps revision identity and lets an unrelated change survive a save. More holds scope, expiry and controls. History shows the current wording that a restore will replace. A consolidation is a single revision, so restoring one of its earlier versions requires confirming replacement of the entire combined preference. The owner can edit the current paragraph instead to keep parts of it. Existing data stays in place. Life decides which words belong together when asked, without an automatic rewrite of stored preferences.

The local phone flow typed an exception and observed one write naming the opened version. Connector tests combined two preferences while retaining a third in the same scope, checked the active wording for all three model consumers, and rejected stale restores and unverified taps. A delayed match no longer dismissed open work after an amendment. Reopening persisted through a rewrite and consolidation. Focused server, TypeScript, repository gates, Swift and both simulated Settings flows passed. The review covered light and dark captures on two phone sizes. These checks used synthetic data and model decisions. No live owner data was converted or replayed.

## Review corrections

Rewording a control keeps its subject and any saved alert filter. The editor sends an explicit removal only when the owner chooses words alone. General's Card alerts picks are standing choices, independent of a previous preference's expiry. Global scope recognition ignores spaces and capitalization. Added checks for these cases and a two-turn Ask Life amendment using the simulated runtime.
