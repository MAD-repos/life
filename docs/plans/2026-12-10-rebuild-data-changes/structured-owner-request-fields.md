# Structured Later and batch timing

No rewrite of old lines; nothing to migrate, backfill or re-run through a model.

## What the logs gain from now on

- `memory/instructions.jsonl`: a `batch` line's `effect` carries `times` (HH:MM in his zone; a line naming none gets
  `["09:00"]`), a `later` line's `effect` may carry `times` and `home: true`. Both are written by the door from his
  words (`apply_owner_instruction`), never parsed from `text` at read.
- Inventory on 19 Dec 2026: the live store held no `batch` or `later` line, so no stored line lacks the new fields.
