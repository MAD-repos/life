# A card's push

No rewrite of old lines; nothing to migrate, backfill or re-run through a model.

- `memory/requests-for-owner.jsonl`: an `asked` line may carry `push` (`now`, `good_moment`, `none`), written by its
  asker. Older lines lack it and read as unset, which keeps their gating as it was (pushed only when due within 12 hours).
- A `delivered` line's rule `failed: no push` is now written as `no push asked`; old lines keep theirs, read by no code.
