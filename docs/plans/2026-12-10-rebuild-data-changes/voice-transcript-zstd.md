# Voice archive transcripts zstd compression

Stores `transcripts.raw` and `transcripts.parsed` in `voice/archive.sqlite` as zstd-compressed JSON BLOBs via `compressedJson` (`packages/voice-db/src/schema/columns.ts`), keeping the SQLite `text` column DDL (SQLite stores BLOBs without affinity conversion).

- **Owner approval:** explicitly approved by the owner on 2026-12-17 ("go" on the 3-track archive storage plan).
- **Pre-conversion backup:** on first boot over an archive containing any plain-text JSON rows (`typeof(raw) = 'text' or typeof(parsed) = 'text'`), `migrateDb` takes one atomic `VACUUM INTO` snapshot beside the archive (`archive.before-zstd-transcripts.<iso>.sqlite` via `backUpDb`), reused across retries, before converting rows in batches of 50, running `VACUUM`, and rebuilding FTS5 (`search_text`).
- **Rollback safety:** `tools/swap-life.sh` refuses automatic rollback (`SWAP_RECOVERY_REQUIRED`) if a new `archive.before-zstd-transcripts.*` snapshot appeared during the swap, keeping both apps so an older build never opens a newly converted archive.
- **Retirement:** delete `compressUncompressedTranscripts` in `packages/voice-db/src/index.ts` and the `voice_zstd_backups` guard in `tools/swap-life.sh` once the live Mac archive has converted and verified cleanly.
