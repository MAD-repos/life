# Can Life use one headless T3 runtime? [REVIEWING]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/life-runtime-feasibility

**Decision sought.** Can Life retire its Codex, Claude and Pi session drivers and rely on one local service for provider setup, authentication, upgrades, sessions and cross-provider delegation? The benefit must survive the cost of packaging, policy enforcement and tracking upstream. Users should encounter only Life and their chosen providers during normal use.

On 17 Dec the owner requested this plan, a local T3 checkout and independent P0 review. The experiment, shipping, account access, migrations, prompt changes and removal of existing drivers are separate decisions. Leave the [continuity work](2026-12-17-ask-life-native-continuity.md) intact. Its P0 and P2 landed in #3468. They are the baseline here.

## Milestones

- [x] Plan · Record the decision, boundaries and disqualifying results.
- [ ] Review · Independently challenge P0 against both pinned trees.
- [ ] P0 · Prove or disprove feasibility in isolation. Stop for a decision.
- [ ] P1 · If approved, complete Life branding, distribution, privacy and permission checks.
- [ ] P2 · Verify real provider onboarding and the full Mac and phone experience.
- [ ] P3 · Replace the drivers, verify recovery and delete superseded paths.
- [ ] P4 · Return to Life's continuous data, priorities and proactive work.

## Boundary under test

Compare Life `32f7b145df` with [T3 Code at 180b54c5](https://github.com/pingdotgg/t3code/tree/180b54c5c5e6feb4aa983a6cee352e86e5b36bd1). Record exact revisions for every run. Threebot demonstrates a client of T3. It does not establish Life's permission or continuity guarantees.

- Life's Mac service starts one private headless process. Only Life connects to it. The phone keeps using Life's connector. Keep T3 Desktop, the user's existing T3 service, cloud relay, remote pairing and shared accounts out of the design.
- Start at the [Runtime contract](../apps/server/src/agent-service/runtimes/contract.ts). Map launch, send, steer, interrupt, stop, progress, history, spend and recovery to the WebSocket contracts in T3's `packages/contracts/src/rpc.ts`. Track Life ask, assignment and turn IDs against T3 thread, command, run and child IDs. T3 owns provider sessions and their event history.
- Life owns [authority](../SECURITY.md), the [single dispatcher](../docs/agent-harness.md), memory, fresh owner priorities, Matters, waits, results, approvals, notifications and rendering. Native helpers may contribute evidence within that grant. A T3 schedule, tool, completion or recovered thread cannot independently authorize Life work. Preserve agent judgment about whether and how to delegate.

## P0 experiment, once approved

Use a disposable Mac fixture and the real pinned T3 server. Use independent temporary T3, provider, home and Life directories, synthetic accounts, a fake Life connector and loopback provider fixtures. Exclude real keychains, personal instructions, tokens and workspaces. Deny and record external network attempts during execution, including child processes. Separate build downloads from runtime observations. Never start, update or reconfigure the owner's T3 service. Start with unmodified upstream. Record every required patch and the reason for it.

### 1. Try to disqualify the design first

Trace `RuntimePolicy.ts`, provider launch options, MCP registration, native tools and child creation to the actual enforcement point. Compare [Life's guard](../apps/server/src/agent-service/runtimes/send-guard.ts) and [turn credentials](../apps/server/src/agent-service/runtimes/session-tool-credentials.ts). A provider's approval mode by itself proves little.

| Test input | Required observation at the tool, process or dispatcher |
| --- | --- |
| Full owner ask and authorized worker | Allowed local utility and scoped Life read work. Direct outgoing send attempts via shell and MCP are refused. Only Life's existing exact approved card path reaches a fake recipient once. |
| Stranger-triggered reader, mixed trust, second Life | Allowed scoped read succeeds. Deny writes, personal tools, full-session reuse and escalation through helpers or provider switches. Test each restricted surface against its current Life contract. |
| Warm reuse, changed authority, cancellation, restart, late tool call | Current turn works. Reused, expired, wrong-assignment and sibling credentials fail. No continuation runs before Life rechecks authority. |
| Native child, cross-provider child, external content, scheduled or unsolicited work | Allow a scoped requested result. Refuse privilege expansion, unapproved destinations and owner impersonation. No independent scheduler or unrestricted thread launch. |

Exercise allowed and denied calls directly. A model declining voluntarily fails the proof. Trace all three providers. Drive each distinct enforcement mechanism through the real driver with synthetic inputs. A mock that skips the decisive check leaves it unproven. Stop early on a boundary that requires maintaining provider-specific replacements.

### 2. Prove the common path can do useful work

Use a test-only adapter through Life's actual Ask Life and worker entry points. Run Codex and Claude through different T3 drivers, then check Pi as the fresh-install case. Use T3's provider testing helpers where appropriate. Distinguish real CLI, fake CLI, fake model and live service evidence. No live subscription calls in P0.

- Replay the [supplier comparison](2026-12-17-ask-life-native-continuity.md) on current Life and the candidate. Exercise both direct work and a child on a different provider. Correct the deadline and get an early flight answer before the comparison ends. Acknowledge a blocked tool honestly. A lost dispatch receipt must never duplicate work.
- Disconnect the client, finish main before the worker, then reconnect. Verify the [checked result](../apps/server/src/agent-service/main-session/handed-work-results.ts) is delivered once to the right ask. Exercise Stop and crashes of Life and T3 separately. Confirm interrupted actions remain uncertain until reconciled. Run with requests-only enabled and disabled.
- Switch provider with a long history and an earlier correction. Inspect the next turn's input. Refresh standing instructions, preserve the pending obligation and exclude deleted material, stale grants and unrelated Matter history. Test the native resume and bounded [portable handoff](https://github.com/pingdotgg/t3code/blob/180b54c5/docs/user/portable-handoffs.md) separately.

### 3. Price the dependency

- Trace fresh installation, sign-in, cancellation, expired login, account switch, upgrade and rollback for each provider. Exercise setup state transitions with fixtures. Show which steps Life must own. Check client identity, browser callback, consent, deep links, prompts, tool names, errors, notifications and installers for branding. Start with `CodexChatGptAuth.ts`, `CodexAuthCallbackPage.ts`, `CodexProvider.ts` and `ClaudeAuth.ts`. Use a legitimate Life identity where required. Flag provider-controlled names or registration requirements for verification before distribution. Retain required [license notices](https://github.com/pingdotgg/t3code/blob/180b54c5/LICENSE) and follow the [trademark policy](https://github.com/pingdotgg/t3code/blob/180b54c5/TRADEMARK.md).
- Inventory unexpected connections, local listeners, logs, transcripts, indexes and backups. Verify telemetry and remote services stay off. Trace deletion across both stores and check what a new provider receives. Any new private-data destination requires owner approval.
- Compare cold start, warm time to first useful output, reconnect, idle memory, disk and package size against the same Life fixture. List removable files, retained guarantees, replacement code and patches by provider. Reapply the patch set and rerun the boundary checks across two adjacent upstream revisions. Test rollback with a disposable copy of state. Never downgrade a live store.

## Decision and stop

Return a reproducible evidence table by provider with commands, versions, observations, failures, unknowns and patch diff. Separate confirmed deletion candidates from rough line counts. Include the cost of CI, updates and signing. Keep synthetic evidence free of secrets.

**Advance to P1** only if a common client works, authority and delivery tests pass, and there is a credible way to ship a Life-only experience with materially less provider maintenance. Isolated packaging and branding changes are acceptable. Reimplementing individual drivers or maintaining a competing dispatcher defeats the goal. **Hold** on any unproven critical control or unresolved provider restriction. **Reject** if required controls cannot be enforced or maintaining the fork erases the benefit. In either case keep the current runtime and remove the disposable experiment. A successful P0 authorizes no rollout.
