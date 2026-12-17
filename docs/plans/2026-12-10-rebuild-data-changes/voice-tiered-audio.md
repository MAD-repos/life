# Voice tiered audio storage

Adds additive columns to `packages/voice-db` (migration `20261217175649_audio_tiering.sql`):

- `transcription_jobs.audio_tier integer not null default 0` (`0` = original 24 kbps, `1` = warm 16 kbps VOIP ≥ 30 d, `2` = cold 12 kbps VOIP ≥ 90 d) with partial index `transcription_jobs_tier_due`.
- `backup_files.cold_snapshot_id text` and `backup_files.pruned_at integer` with partial index `backup_files_pack_prune_due`.

No conversion step is needed at startup: existing rows default to `audio_tier = 0` and `pruned_at = null`. Nightly upkeep after 04:00 (`apps/voice-server/src/backup/tiering.ts`) incrementally transcodes settled blocks and prunes local `raw/*.pack` files > 30 days old only after a verified permanent `--tag cold-packs` restic snapshot succeeds. Approved by the owner on 2026-12-17.
