# Make every Life tool clear to its caller [BUILDING]

Created: 2026-12-19
Updated: 2026-12-19
Branch: t3/life-tool-clarity

The [original audit](2026-12-19-life-tool-clarity/baseline.md) and [role catalog](2026-12-19-life-tool-clarity/catalog.md) freeze the starting point. The target is **green for every tool in every role where it appears**. Start from the current registry, including optional integrations. Keep this work independent of the runtime migration.

## Milestones

- [x] Baseline · Reconcile the 71 names with the original ratings. Keep the ten response blocks separate.
- [x] Clarity · Start with the eight red tools, then the 27 amber. Inspect neighboring green descriptions and every role variant. Keep useful existing text. Fix misleading names in the description, inaccurate examples and missing consequences. Put detailed syntax in schemas or reachable help. Give agents the outcome and the choice of method.
- [ ] Proof · Repeat the same audit independently on the resulting catalog. Publish a before and after row for every name, role exceptions, evidence and any remaining gaps. Account explicitly for changes since the snapshot. No silent omissions or relabeling.

**Green** means a fresh agent can choose the right tool over its nearest alternative, see what authority and input it needs, predict what changes and where the result goes, and find any required detail with the tools it actually has. No irrelevant procedures or instructions to call unavailable tools. A cut in characters alone earns no credit.

Exercise synthetic cases through the real listings and relevant callers. Include taking over versus dropping a Matter, reusing one versus creating it, one-off helper versus durable assignment, event wake versus polling, draft versus approved send, and answering a follow-up. Check refusals, hidden integrations and reachable help. Check how Ask Life discovers the ten UI blocks. Distinguish description clarity from an unavailable runtime or missing capability.

Keep permissions, exact sends, role boundaries and existing behavior intact. Coordinate overlapping edits with the T3 migration. Use the existing tests, independent review and normal landing path. Get separate approval for prompt versions, regression removal or any expansion of authority. Record runtime gaps with their owner rather than building another harness here.

## Approach (19 Dec, after reconciling)

Reconciled on `ba816fd83d` with a scratch dump of every role's real `tools/list` (connector, Ask Life + its reads, worker, reader + its reads, a second Life's worker; integrations spied on). Same 71 names, no newcomers; only `change_todo_item`'s text moved since `b388dc0c8f`. Counts match the baseline (53 / 18+23 / 17+23 / 8+23).

1. **Reach, not deletion.** On his own Life every session gets the reads bridge (`t3-runtime.ts`, `life_connector`), but only main and reader are treated as having it (`isReadingViaAgentTools`), so a worker is shown every tool page inline (its `submit_request_for_owner` is 4,476 chars). Treat every own-Life role as reading; serve each role's registered-agent-tool pages beside it too (`readsServerOf`). A second Life (no reads) keeps the whole text. Nothing removed: the long text becomes `fetch("ask/<tool>")`, which the role can open.
2. **Rewrite reds, then ambers** as: what it achieves, when over its nearest neighbor, who may call it, what changes and where the result goes. Syntax moves to the schema's `describe` or the tool page. No versioned prompt file is edited (`owner-request-rules.v2`, `ask-pages.v6`, `connector-instructions` v4, `event-message` stay).
3. **Misleading facts found:** `correct_memory`'s page says matter corrections are "the connector only", yet the main session on his words may make them (`word: "his"`); "I'm handling it" (`matter-holder`) vs done/dropped (`outdated`) gets named in the line. "His token only." gets a self-explanatory form matching the shared instructions' `"{{owner}}'s token only": an agent is refused`.
4. **Proof.** Re-dump after, diff per role, keep tests synthetic: update `shared-write-digests.json` and text assertions; add one reachability test (every `More: fetch("ask/x")` a role lists opens on that role's reads). Cross-tool cases checked against the real listings by an independent re-auditor.

**Plan review (Fable, `f0a5489`): reshape, folded in.** Worker reach confirmed (`t3-runtime.ts:165`, `t3-tool-claims.ts`, Pi allowlist). A: the reachability check covers every `ask/…` pointer and every named Life tool per role (listing and pages), not only generated `More:` links. B: pin the worker's own-Life listing beside the connector and main digests; the re-audit runs a worker card case on it. C: the prefix keeps "token only" so connector instructions v4 still decode it: `His token only: an agent is refused.` Pages served through `fetch` render `{{owner}}`. Reader proof is listing-only (read-only turns are refused before the prompt on T3 today).

**Scope added 19 Dec (owner, in thread 012ca3f9: "why do we even have anti nag logic? … apply this everywhere").** Silence and withdrawal are facts, never refusal or consent. Across all 71 tools, find refusals and hidden filters that decide relevance, material change, timing or worth, and replace them with decisive context for the agent. Keep deterministic: his explicit Drop, takeover, Stop, his instructions, true duplicate/replay protection, privacy, authority, spending, exact sends, data validation. The unanswered-card veto (`repeatProblemOf`) and owner-request-rules belong to the loop builder (#3611): verify, don't duplicate. Any other `owner-request-problems.ts` change goes to that builder first with examples. A clear description over a hidden veto is not green. Report the calls removed, the guarantees kept, and any blocked follow-up.

Out of scope (recorded, not built): a `read_attention` tool; retiring collaboration tools in favor of native T3 (runtime ownership); hiding owner-token tools from agent tokens (a listing/boundary decision).

## Progress (19 Dec)

- Clarity landed on the branch: every own-Life role reads tool pages (`readsServerOf` serves each role's own pages); worker listing 12.5k → 7.0k chars, longest 4,476 → 831; main 8.75k → 7.6k; connector cap 15,400 → 16,000 (dated reason in the test). Worker digests pinned beside connector and main.
- Reach test (`agent-tool-server.test.ts`): every `ask/…` a role is pointed to opens; each Life tool a role is shown but lacks is on a reviewed list. Three instructions to call a missing tool reworded. Left: `ask/apify` (`find_apify_actors`) and `ask/payment` (`set_assignment_wake_conditions`) tell the main session to use worker tools; both versioned prompts, need a bump (owner's yes).
- Judgment sweep, outside #3611: no tool refuses on his silence. Found: the delivery gate pushes an agent's card only when its deadline is within 12 h (or his `interrupt`); the agent cannot say a card matters (`gate.ts` `resolveGateReadings`). Asked the owner. Kept as his decisions: auto-add off after he undoes one (decision 2, 21 Oct), a not-useful matter's cards silent (glossary), his mail on the thread withdrawing a draft (life#731), one card per matter, the recent-mail warning (overridable).
- #3611 also rewrites `read_agent_turn_context`'s text: keep its "earlier cards' outcomes" clause on rebase. catalog.md stays frozen.
- Re-audit 1 (Fable, independent): 62/71 green everywhere, 6 amber, 0 red on his Life. All findings fixed: role lines (main `said`, worker quotes its assignment's words), wait and forward argument docs, forward page rewritten, card notification rule stated, second-Life worker gets line + page, help pages open as "Life's help", `create_matter` returns unknown project tags, reader in the reach test, prose ceiling kept (no new long second-person prose in tool files).
- "His token only." kept: connector instructions v4 already decode it ("token only: an agent is refused"); adding the clause to every listing would cost ~300 connector characters for no new fact.
- Owner ruling 19 Dec (asked in this thread): the agent decides whether its card notifies him. `notify` on `submit_request_for_owner`; the gate treats it as urgent; his quiet, sensitive and bad-moment rules still hold it. Regression case `agent-judges-card-notify` fails without the change.
- Owner 19 Dec: "apify nuke" — separate PR by a delegated builder (t3/nuke-apify); it removes the `ask/apify` cross-role entries here.
- Inherited failures on main (same output): behaviour-baseline consts and read_life_conversation, prompt "stale live receipt" ×13, plus the other static tests in main's own run.
- Recheck (Fable, independent, head fe7dc82298): 2 P2s, both fixed with a case that fails without its fix. (1) A worker was told to quote his words on `submit_request_for_owner`, whose optional `said` is main's alone: the role line now keys on a required `said` (`worker-said-line-only-where-checked`). (2) `notify` skipped his `batch`: his batch now holds a `notify` card (`notify-keeps-his-batch`); texts updated.
- Owner 19 Dec (asked in this thread): yes to bump `ask-pages`. v7 drops the worker-only `set_assignment_wake_conditions` from the payment page; 2/2 live fabricated cases passed; `ask/payment` is off the reach test's reviewed list.
- Main landed #3655 (the asker's `push`: `now`, `good_moment`, `none`) for the same ruling, batch included: `notify` dropped on rebase, its tests and texts with it; the submit line and page now name `push`.
