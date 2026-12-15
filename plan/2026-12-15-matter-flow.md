# Follow a Matter through Life in Floorplan [DONE]

Created: 2026-12-15
Updated: 2026-12-15
Branch: t3/floorplan-matter-flow
Worktree: t3-332af179-25f801b53dca4c37
PRs: One map tooling change

## Milestones

- [x] Trace the Matter lifecycle and exceptions
- [x] Build the interactive walkthrough in Floorplan
- [x] Exercise the flow, publish and verify

## Goal

Make one example the benchmark for future flows. Starting at a message, see what Life understands, who can act, what can stop progress, and how to tell whether the work is done. Keep those decisions visible on the canvas. Reach the code, evidence and existing journeys from each step. Use synthetic content only. Leave Life, the separate architecture trial and scheduled work alone.

Use the fictional WhatsApp deposit dispute already used by the Matter conversation fixtures. This is an authored explanation of separate code paths. Keep automatic assignment separate from an explicit instruction, a draft separate from a send, an acknowledged send separate from the return of the money and a possible ending separate from a confirmed one. Show one alternate outcome at every step.

## Outcome

The seven numbered steps have a second path beside each one. Return from a branch before continuing with Next, so withdrawing a draft cannot appear to lead directly to a send. Links open the existing cases, behaviors, related journeys, implementation and test files. The twelve source cards have authored descriptions. The build checks their paths, links and case titles. The existing promise flow remains available.

At 0787c2b01, 95 tests passed across the arrival gate, Matter arrival, assignment, holds, requests-only mode, word waits, conversation, sends, crash recovery and corrections. T3 previews of the packaged viewer with a fixed height exercised all seven steps, alternate outcomes, cross-links, return from the router file, exit and entry into the original flow at desktop and phone widths. The example combines separately tested paths. No real account, live model, messaging service or payment was used.
