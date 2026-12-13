# Empty encrypted restic fixture

Made-up repository with no snapshots or data. Password: `made-up-restore-password`.
The key's public metadata uses `test`, `made-up-host` and 2026-12-01. Production backup and restore tests copy this
fixture and run real restic against that copy, avoiding a fresh KDF calibration in every test. The repository's key
is synthetic test data, never a user's key. Keep first-run `restic init` ordering in the deterministic backup test.

The empty fixture uses restic 0.19.1's crypto and chunker with a random master key, repository ID and polynomial.
Only this public test password uses scrypt N=4096, r=8, p=1 to keep repeated CLI opens inexpensive.
Production key generation and verification remain unchanged.
