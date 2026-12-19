# His Undo's deleted parts (19 Dec 2026 audit, finding 7)

One new optional line kind in `owner-requests.jsonl`: `parts-deleted` (`id`, `at`, `deleted`), written when his Undo deleted
any message of a send, so a retry after a failure deletes only the rest. Old files have none, which is true of them. Nothing to migrate, backfill or
re-run through a model.
