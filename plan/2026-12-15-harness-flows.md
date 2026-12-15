# Five walks through one repair appointment [DONE]

Created: 2026-12-15
Updated: 2026-12-15
Branch: t3/floorplan-harness-flows
Worktree: t3-332af179-25f801b53dca4c37
PRs: One product map update

## Milestones

- [x] Check the five decisions against code and fixtures
- [x] Build linked walkthroughs for the repair appointment
- [x] Test the new paths and preserve the existing flows
- [x] Publish the map and verify delivery

## Goal

Follow one fictional repair appointment across Ask Life, Delegate work, Wait and wake, Approve an action and Take back control. Use the [harness plan](2026-12-15-agent-harness.md) at 649e78e0d for the example and proposed rules. Compare the product today with the proposed changes and unverified outcomes. Keep the existing deposit and promise examples. The scope is the local map only. No changes to app behavior, automation, permissions, live data or the launcher.

## Checks

Trace the decisions and test scope against 649e78e0d. Exercise the canvas, Floorplan controls, links to evidence and return navigation at desktop and phone widths. Verify the published tree.

## Decisions and evidence

- Three independent evidence inventories traced routing and delegation, waits and takeover, and approval and delivery. The 23 steps and 23 alternatives are written for this example. Each links an existing domain case, behavior, journey, implementation and test.
- Use product groups for the five native flows. Repeated file layout in the background exceeded the T3 preview time limit. Keep individual source and test links in each decision panel.
- Built with Floorplan 0.11.0. T3 preview exercised all 46 selections and chapter transitions at 390 and 1200 pixels using a test copy with an 800-pixel viewport height. Checked evidence links and return, the Flows menu, exit, deposit and promise navigation. The domain index round-trip check used a stub viewer.
- All 268 tests in the 28 linked server test files passed with synthetic data. The two linked phone fixtures were inspected only. No live provider, device, notification or chat delivery was tested.
