# One draft, PR A data changes

No stored line is rewritten; nothing to migrate, backfill or re-run through a model.

## What the logs gain from now on

- `requests-for-owner.jsonl` `answered`: optional `cardVersion` (the card's version his answer named) and
  `draftVersion` (the draft's send-relevant digest, `draftVersionOf`). Lines before have none and read as before; a
  send whose answer has a `draftVersion` goes only while the stored draft still has it.

## Life's state (not his data)

- `owner-requests.lock` in `LIFE_STATE_DIR`: the lock file every writer of `requests-for-owner.jsonl` holds while it
  reads, checks and appends. Made on first use; a dead holder's is cleared.
