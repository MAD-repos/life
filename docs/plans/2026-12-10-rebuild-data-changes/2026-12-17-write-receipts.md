# Write receipts (plan/2026-12-17-write-receipts.md)

Agent service store step `thread-entry-acts` (`STORE_VERSION` 11) backs up the store and adds `thread_entry.acts text not null default '[]'`. Old entries truly lack acts, so there is no backfill; they show no write receipt.

Directory writes no longer append to `told-life.jsonl`. Lines already there stay as written.
