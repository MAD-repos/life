# Switch the product map to Floorplan [DONE]

Created: 2026-12-14
Updated: 2026-12-14
Branch: t3/try-floorplan-visualizer
Thread: 2c83f317-a443-4c3b-a22e-af1f246aabe2
Worktree: t3-332af179-25f801b53dca4c37

## Objective

Replace the old viewer and its local installation while preserving OpenSpec journeys, evidence,
the optional guide and advisory impact checks. Leave both schedules paused. The owner will
choose the product map structure separately.

## Decisions

- Use the native Floorplan skill and its local output. Keep the guide separate so reading
  journeys in a clean checkout cannot interfere with the first scan.
- Join by exact repository path. A map link, a test reference and a passing run remain distinct.
- Switch the launcher and prove the guide before removing the old local tools and generated
  graphs. Retain the pilot findings, replay and cursor. Reinstall the prior viewer from the
  earlier launcher revision if rollback is needed.

## Milestones

- [x] Migrate the launcher, guide and maintenance instructions
- [x] Check the guide against full, partial and absent maps

## Implementation outcome

The trial snapshot resolved all 274 evidence files across 60 journeys after replacing the
retired dictation view in J032 with the persistent Ask field. Removing one file from a test
snapshot left that source accessible without a map link. With no map, the launcher selected the
guide and left the Floorplan folder absent. All seven domains passed strict validation and
both impact tests passed. This checks the tooling, not the product journeys.

Publication, removal of the old local installation, schedule checks, the separate map handoff
and independent verification are tracked in the coordinating thread.
