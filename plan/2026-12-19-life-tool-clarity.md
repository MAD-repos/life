# Make every Life tool clear to its caller [DRAFTING]

Created: 2026-12-19
Updated: 2026-12-19
Branch: t3/life-tool-clarity

The [original audit](2026-12-19-life-tool-clarity/baseline.md) and [role catalog](2026-12-19-life-tool-clarity/catalog.md) freeze the starting point. The target is **green for every tool in every role where it appears**. Start from the current registry, including optional integrations. Keep this work independent of the runtime migration.

## Milestones

- [x] Baseline · Reconcile the 71 names with the original ratings. Keep the ten response blocks separate.
- [ ] Clarity · Start with the eight red tools, then the 27 amber. Inspect neighboring green descriptions and every role variant. Keep useful existing text. Fix misleading names in the description, inaccurate examples and missing consequences. Put detailed syntax in schemas or reachable help. Give agents the outcome and the choice of method.
- [ ] Proof · Repeat the same audit independently on the resulting catalog. Publish a before and after row for every name, role exceptions, evidence and any remaining gaps. Account explicitly for changes since the snapshot. No silent omissions or relabeling.

**Green** means a fresh agent can choose the right tool over its nearest alternative, see what authority and input it needs, predict what changes and where the result goes, and find any required detail with the tools it actually has. No irrelevant procedures or instructions to call unavailable tools. A cut in characters alone earns no credit.

Exercise synthetic cases through the real listings and relevant callers. Include taking over versus dropping a Matter, reusing one versus creating it, one-off helper versus durable assignment, event wake versus polling, draft versus approved send, and answering a follow-up. Check refusals, hidden integrations and reachable help. Check how Ask Life discovers the ten UI blocks. Distinguish description clarity from an unavailable runtime or missing capability.

Keep permissions, exact sends, role boundaries and existing behavior intact. Coordinate overlapping edits with the T3 migration. Use the existing tests, independent review and normal landing path. Get separate approval for prompt versions, regression removal or any expansion of authority. Record runtime gaps with their owner rather than building another harness here.
