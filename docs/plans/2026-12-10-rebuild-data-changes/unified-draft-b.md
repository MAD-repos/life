# One draft, PR B data changes

No stored line is rewritten; nothing to migrate, backfill or re-run through a model.

## What the logs gain from now on

- `requests-for-owner.jsonl` `draft-edited`: his hand edit on the same card (`id`, `at`, `draft`, `bubblesByOwner`),
  with a silent `delivered` in the same append when the gate had not delivered the card. Earlier hand edits withdrew the
  card for a copy (`withdrawn` with `replacedBy`, the copy's `asked` with `edit:hand`); those lines stay valid as they
  are and read as before.

## Life's state (not his data)

- `seen-requests-for-owner.json` gains `edited`: each open card's `pushId` and his newest hand edit, so a newer edit
  removes its notification from his phone once. Made on the next look; an older file without it removes nothing.
