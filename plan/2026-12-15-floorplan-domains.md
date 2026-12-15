# Life in Floorplan across twelve domains [DONE]

Created: 2026-12-15
Updated: 2026-12-15
Branch: t3/floorplan-domains
Thread: mcp:c9683a70-5964-46fe-82e9-c7b5e561c79e:fork
Worktree: t3-332af179-25f801b53dca4c37
PRs: Publication through the repository PR workflow

## Milestones

- [x] Inventory agents, Matters and intent
- [x] Inventory delegation, autonomy and customization
- [x] Inventory privacy, evidence and cost
- [x] Inventory setup, continuity and recovery
- [x] Reconcile findings and populate Floorplan
- [x] Verify and publish the product map

## Goal

Keep Capture, Memorize and Act as the primary map. Follow the same behavior across domains, from everyday questions to constraints and proof. Include Agents and AI Providers alongside the eleven views in [the discovery review](2026-12-15-life-product-domains.md). The first users of this work need to distinguish intent, ownership, runtime and permission before redesigning Matter conversations.

Use independent inventories on 8eb17af5f, three at a time. Check paths, IDs, overlaps, surprising findings and omissions before synthesis. Record unknowns and distinguish code and test inspection from observed behavior. Keep agent findings reusable. Preserve the local preview, existing architecture and launcher. No changes to Life behavior, accounts or either paused schedule.

## Decisions and progress

Each domain has a short introduction and questions in the product view. Cases link back to existing behaviors and OpenSpec journeys without assigning a second primary home. The same links work in reverse from behaviors, journeys and graph files. Technical details, limitations and test scope expand individually. Keep direct source locations pinned to the revision examined. Text files excluded from the graph can be opened alongside the local build.

The first wave returned 50 cases. A temporary build of those three domains exercised search, case and reverse navigation with a simulated viewer. In the harness audit, distinguish a Matter message, an explicit question to a worker, an instruction with its own assignment and a chat reply generated outside a Matter. The iPhone Tell Life flow routes a file attachment to the main session with screen context. The same screen with text alone can forward it directly to a worker.

The second wave added 50 cases. A standing instruction is a distinct source of work, but the pass that starts and closes its assignment is skipped in requests-only mode. An explicit revision and an automatic request to reconsider a draft have different rules. Check the actual effect before classifying an operation as read-only. For example, appointment sync writes calendar entries, and newly agreed or confirmed events can be busy.

At 8eb17af5f the [ten named fixture files](2026-12-15-life-product-domains.md#what-to-measure-before-changing-the-harness) passed 128 tests. The first run passed eight Voice tests but nine server suites could not import the newly locked modern-tar dependency. After installing from the frozen lockfile, the nine server suites passed 120 tests. These are synthetic checks. They do not prove behavior of every case that links to these files.

The third wave added 50 cases. The privacy review separates storage location from inference and network services. The host can perform local speech and image tasks, but that does not establish a completely offline installation. The connector revocation code removes phone identifiers not shared with other clients even though the security guide still describes a lost phone as staying paired. Exercise the lost-device path separately before relying on it. Do not infer a provider’s actual retention from request flags.

## Cross-check against the original map

The coordinator added ten cases after the first nine inventories, including a self-hosting overview. They connect version history, a day becoming searchable, calendar activity, relationship estimates, retired sources, independent mail and chat readers, showing a spoken phrase and forwarding. The corrected reply pilot is linked as a comparison with explicit exclusions. It has no direct automated test for the comparison itself.

The last wave added 49 cases on setup, continuity and recovery. Keep connector revocation, separate Voice credentials and the data left on a lost device distinct. Check each from a device before asserting that revocation cuts off every route. Moving Life to another host, restoring the Voice server and switching the phone recording library are three different operations.

## Outcome

The twelve Hydrogen inventories supplied 199 cases. A single editorial pass brought the total to 209. Each case opens with a product question and a short answer. The [domain index](../scripts/gen/product-view/domains.json) gives each question one home. Cross-links reach all 116 behaviors and 60 journeys. They indicate relevance, not complete test coverage. The [case files](../scripts/gen/product-view/discovery) retain the source and test references, limitations, open questions and areas outside each investigation. Keep external integrations visible in their existing domains. A separate domain would repeat the decisions about setup, data movement, authority and recovery.

For the agent harness, start with [the same words in three contexts](2026-12-15-life-product-domains.md#one-question-three-outcomes). With a worker and a draft, a status question can trigger withdrawal before the worker answers. Without a draft the worker gets a general message. Without an active worker the main prompt asks for a change. Test the intended distinction between status and edit before improving model selection. Next vary explicit waits, requests-only mode, new evidence, takeover, interrupted turns and cost. Check the resulting draft, assignment, permissions and external outcome independently.

Checked 809 distinct case paths, including 297 test files, against the inspected revision. All locations were in bounds. The local Floorplan build resolved 1,000 graph files and 21 additional documents across the whole view. A simulated viewer exercised all 209 cases, search, reverse links and local document access. The native architecture still has broad groups. This pass did not measure live model quality, install on devices, exercise partner accounts or change the refresh policy.
