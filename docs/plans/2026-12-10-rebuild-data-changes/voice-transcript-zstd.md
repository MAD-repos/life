# Voice archive transcripts zstd compression

Stores `transcripts.raw` and `transcripts.parsed` in `voice/archive.sqlite` as zstd-compressed JSON BLOBs via `compressedJson` (`packages/voice-db/src/schema/columns.ts`), keeping the SQLite `text` column DDL (SQLite stores BLOBs without affinity conversion).

- **Owner approval:** explicitly approved by the owner on 2026-12-17 ("go" on the 3-track archive storage plan).
- **Live conversion verified (2026-12-17):** all 18,627/18,627 transcript rows on the owner's Mac converted to zstd BLOBs (`raw` 72.8 MiB + `parsed` 61.3 MiB; `archive.sqlite` shrank 2.7 GiB → 1.8 GiB) with atomic pre-conversion snapshot retained beside the archive.
- **Retired:** the one-time `compressUncompressedTranscripts` startup converter and `tools/swap-life.sh` zstd backup guard were removed after verification.
