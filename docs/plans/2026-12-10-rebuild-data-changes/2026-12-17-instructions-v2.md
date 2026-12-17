# Instructions v2: one kind of preference (2026-12-17)

Owner's yes of 17 Dec 2026 (plan `plan/2026-12-16-unhobbled-replies-and-preferences.md`, approvals 2–4).

| Store                       | Old → new                                                                                                                 | How                                                                                                                                                                                                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memory/instructions.jsonl` | v1 `{scope: <key>, effect?: <23 kinds>, alert?}` → v2 `{scope: <words>, effect?: {kind, about, spec?}, schemaVersion: 2}` | `bun life instructions convert-v2` (`--dry-run` first), once, from the live checkout: under the memory lock, a backup in `<state>/instructions-v1-backup/`, the whole file at once, one data-repo commit. Line count, order, ids, `at`, `said`, `replaces`, `until`, `via` kept. |

- Code effects (`quiet`, `interrupt`, `batch`, `later`, `drafts`, `no-drafts`, `sensitive`, `budget`, `alert`, `offer`,
  `private`, `high-impact`, `low-impact`, `direct`, `no-direct`) keep their old scope key as `about`, `alert` as `spec`.
- Retired effects become words before the line's text: `handle`, `prepare`, `tell`, `out`, `intention`, `style`,
  `suppress`, `catch`, `what-to-ask`. `scope: "all"` reads "everything"; other keys stay as their words.
- Until it runs, the readers skip v1 lines (his instructions read as none): run it right after the PR lands.
- The converter (`memory/ledger/convert-instructions-v2.ts`), its test, its command and its writer-table row are
  deleted once verified on his data.
- The read wire loses `read_matter`'s `mode` and `read_instructions`' `mode` default row; the phone ships in the same PR.
