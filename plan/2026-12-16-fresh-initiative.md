# Start initiative with fresh evidence [DONE]

Created: 2026-12-16
Updated: 2026-12-16
Branch: fix/fresh-initiative

The owner approved a fresh start, verification and live activation. Keep Matters, existing commitments and future deadlines. No backlog replay or closed Matter starts. No automatic cleanup of owner data.

## Milestones

- [x] Boundary · Save the activation time atomically when leaving requests-only via the existing settings writer. Keep the start of the preceding requested period for genuine pending owner input. Repeated writes and restarts must not shift the boundary.
- [x] Dispatch · Respect original occurrence times in queued work, incoming watches and observer news, channels, deadlines and retries. Check closed Matters before claiming and steering. Preserve explicit owner work, holds, and future waits.
- [x] Proof · Test stale and fresh triggers, duplicate delivery, restart and switching back. Rehearse privately with providers disabled before the live switch.

Install the verified build before enabling initiative. Verify the stored boundary, service and first polls. On stale starts, pause initiative again and reconcile any effects before resuming.

## Review amendments

- Recheck the resolved Matter at selection and claim and skip steering if either receiver or sibling source is closed. Cover both directions in tests.
- Measure news from the underlying source, watches from source or actual deadline, and card changes from their recorded action. A day without an instant must be strictly after the activation day. Handle the watcher's synthesized payment midnight conservatively. Filter before worker allocation.
- Bound the deadline sweep in the provider message by activation, and check its actual text. Keep future deadlines on existing assignments.

## Implementation

Activation stores both cutoffs with the existing setting. The worker checks event time before allocation and again at dispatch for queued work. The original source time governs news. Assignment health now measures visible events. Closed Matters cannot send or receive a steer.

Focused tests and an offline rehearsal passed. Repeated polls started no historical work, duplicated fresh input started one simulated turn, and pausing restored requests-only mode. Publication, installation and live observation are tracked privately.
