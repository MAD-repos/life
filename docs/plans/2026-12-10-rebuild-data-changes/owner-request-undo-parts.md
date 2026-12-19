# His Undo's deleted parts (19 Dec 2026 audit, finding 7)

One new optional line kind in `owner-requests.jsonl`: `parts-deleted` (`id`, `at`, `deleted`), written only when his Undo
of a several-message send stops partway. Old files have none, which is true of them. Nothing to migrate, backfill or
re-run through a model.
