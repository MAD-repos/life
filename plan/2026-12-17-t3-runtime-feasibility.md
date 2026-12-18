# Can Life use one headless T3 runtime? [SUPERSEDED]

Created: 2026-12-17
Updated: 2026-12-18
Branch: t3/life-runtime-p0-p1

The [full switch plan](2026-12-18-t3-cutover.md) replaces this experiment. Its [evidence notes](2026-12-18-t3-cutover/evidence.md) include the subsequent P1 trials. The controls below still apply when replaying the lab.

**Decision sought.** Can Life retire its Codex, Claude and Pi session drivers and rely on one local service for provider setup, authentication, upgrades, sessions and cross-provider delegation? The benefit must survive the cost of packaging, policy enforcement and tracking upstream. Users should encounter only Life and their chosen providers during normal use.

On 17 Dec the owner requested this plan, a local T3 checkout and independent P0 review. The owner then authorized P0 and P1 together for Codex, Claude and Pi. Keep the existing runtime active throughout. No live accounts, release, migration, prompt changes or driver removal in this phase. Leave the [continuity work](2026-12-17-ask-life-native-continuity.md) intact. Its P0 and P2 landed in #3468. They are the baseline here.

## Result on 17 Dec

**Hold P1 integration.** All three providers answered through one client. Pi delegated to Claude and received completion. The [experiment record](2026-12-17-t3-runtime-contract.md) shows where the stock service and two small patches fell short. In the denied case T3 created a child and resumed the parent even though the child made zero model calls. The other patch routed tools to Life's test broker and removed the native delegation path. Neither is ready to replace Life's dispatcher. Keep the existing runtime active and the replay code on the local experiment branch.

P0 reached its early decision. The later acceptance tests below remain open. The next design choice is whether to keep T3's dispatcher with an earlier Life authorization boundary or reuse its providers below that dispatcher. Prefer testing the latter before investing in a fork. Pi setup and visible provider identity also need Life-owned solutions.

## Milestones

- [x] Plan · Record the decision, boundaries and disqualifying results.
- [x] Review · Independently challenge P0 against both pinned trees.
- [x] P0 · Test all three providers and decide whether the stock service meets Life's requirements.
- [x] Prototype · Run the isolated client, native child, admission, setup and guard trials.
- [ ] Authority · Bind actual Life grants before child creation and prove the restricted and recovery paths.
- [ ] P1 · Integrate the private backend for all three providers behind a test-only entry point, with Life branding, provider setup, privacy and permissions.
- [ ] P2 · Verify real provider onboarding and the full Mac and phone experience.
- [ ] P3 · Replace the drivers, verify recovery and delete superseded paths.
- [ ] P4 · Return to Life's continuous data, priorities and proactive work.

## Boundary under test

Compare Life `191b223b5e` with [T3 Code at 180b54c5](https://github.com/pingdotgg/t3code/tree/180b54c5c5e6feb4aa983a6cee352e86e5b36bd1). Record exact revisions for every run. Threebot demonstrates a client of T3. It does not establish Life's permission or continuity guarantees.

- Life's Mac service starts one private headless process. Only Life connects to it. The phone keeps using Life's connector. Keep T3 Desktop, the user's existing T3 service, cloud relay, remote pairing and shared accounts out of the design.
- Start at the [Runtime contract](../apps/server/src/agent-service/runtimes/contract.ts). Map launch, send, steer, interrupt, stop, progress, history, spend and recovery to the WebSocket contracts in T3's `packages/contracts/src/rpc.ts`. Track Life ask, assignment and turn IDs against T3 thread, command, run and child IDs. T3 owns provider sessions and their event history.
- Life owns [authority](../SECURITY.md), the [single dispatcher](../docs/agent-harness.md), memory, fresh owner priorities, Matters, waits, results, approvals, notifications and rendering. Native helpers may contribute evidence within that grant. A T3 schedule, tool, completion or recovered thread cannot independently authorize Life work. Preserve agent judgment about whether and how to delegate.

[Contract and experiment record](2026-12-17-t3-runtime-contract.md)

## P0 experiment

### 1. Decide on paper whether the design can work

Before any build, make one row for **every member of Agent and Runtime** in the [contract](../apps/server/src/agent-service/runtimes/contract.ts), including optional members. Identify the caller, required behavior, evidence in each provider and a test that would catch a mismatch. Classify each as native, configurable, patch required or dropped. A dropped behavior requires an explicit owner decision. Count any retained Life integration code in the cost.

Cover turn inputs (`rules`, `inForce`, `power`, grant validity, tool key and trace, main tool filtering and subject identity) as well as running elsewhere, `SessionLive`, continuing on the Mac, warming, exchange history, recovered spend and provider blocks or pauses. Map the run's beginning, steps and end too.

T3's [launch input](https://github.com/pingdotgg/t3code/blob/180b54c5/packages/contracts/src/orchestrationV2.ts#L4497-L4526) does not carry Life's turn grant. [Thread overrides](https://github.com/pingdotgg/t3code/blob/180b54c5/packages/contracts/src/agentTools.ts#L150-L157) toggle existing tools. First trace whether [provider settings](https://github.com/pingdotgg/t3code/blob/180b54c5/packages/contracts/src/settings.ts#L782-L918) including `launchArgs`, Life-owned provider homes and separate reader instances can carry the guard without a fork. Find where a per-turn key can be bound, rotated and revoked even for overlapping workers. Never store it in shared configuration. Check whether disabling unrelated orchestration tools preserves delegation.

Trace `RuntimePolicy.ts`, provider launch options, MCP registration, native tools and child creation to the actual enforcement point. Compare [Life's guard](../apps/server/src/agent-service/runtimes/send-guard.ts) and [turn credentials](../apps/server/src/agent-service/runtimes/session-tool-credentials.ts). A mode ceiling alone cannot enforce a tool decision. For example, [Claude's adapter](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L2893-L2940) adds instructions and hooks but does not install Life's pre-tool guard there. Verify what the provider actually loads.

**Stop here** if the only route duplicates the provider drivers, drops an unapproved guarantee or lets T3 bypass Life's dispatcher. For every remaining unknown, name the smallest probe that decides it. Do not gate the experiment on exhaustive benchmarks, distribution packaging or a second upstream build.

### 2. Isolate the fixture and prove enforcement

#### Parallel service boundary

Leave the installed T3 service running. The P0 supervisor owns a **foreground server child** for each test instance. The experiment is successful only if that child can start, crash, restart and disappear without changing a sibling or the installed service. The production candidate would use the same parent and child arrangement. The VM below is a test enclosure, not a proposed user dependency.

**Why separate the lifecycles?** A [state directory lock](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/serverOwnership.ts#L44-L53) protects one database. The macOS [background service](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/cloud/bootService.ts#L415-L466) instead targets one launchd job per login. T3 [refuses a known different home](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/cloud/bootService.ts#L1361-L1375) and [skips a mismatched restart](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/cloud/bootService.ts#L1589-L1606). A repair aimed at the live home can still unload that job and disconnect clients. A second foreground process needs no service installation.

1. **Contain the run.** Use a disposable macOS VM with a new user and empty keychain, or a test host proving equivalent isolation. No host mounts, shared clipboard, credential forwarding or real accounts. Stage the pinned build separately. Allow only the foreground entry point. Never run `t3 service`, `t3 up`, `t3 update` or `t3 uninstall`. Read the host service label, state, launcher and server PIDs, listening address and plist digest before and after each run. Record absence if appropriate. Never read live thread contents or copy credentials.
2. **Own the state.** Start from an allowlisted environment and an empty working directory. Give each instance a private real directory for its home, T3 state, provider profiles, projects, temporary files, logs and synthetic Life data. Reject shared paths and symlink aliases. No inherited discovery, service endpoints, shell profiles or MCP settings. Use a fake connector and loopback providers. Check [Life's actual mode](../apps/server/src/core/platform.ts) before each test. Exercise full power with synthetic owner data in the disposable guest's normal Life location. Use separate data, state and machine directories for second-Life tests. Never override the trust check.
3. **Own the connection.** Launch the pinned executable by absolute path in desktop backend mode without the desktop app. Set [explicit options](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/cli/serverFlags.ts#L7-L48) for `--base-dir`, `--host 127.0.0.1`, a unique nonzero `--port`, `--no-browser` and `--bootstrap-fd`. Use a private pipe with the [bootstrap contract](https://github.com/pingdotgg/t3code/blob/180b54c5/packages/contracts/src/desktopBootstrap.ts#L12-L33). Generate separate authentication and readiness secrets per launch. Keep them out of arguments, logs and provider children. Disable browser launch, updates, LAN, relay, external pairing and tunnels. Verify effective settings and actual listeners.
4. **Prove identity.** Before sending credentials or work, verify a fresh challenge using T3's [readiness route](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/http.ts#L662-L683) and [proof verifier](https://github.com/pingdotgg/t3code/blob/180b54c5/packages/shared/src/desktopReadinessProof.ts). Authenticate the client separately. Bind its session to this launch and verify again on reconnect. A health response or a matching port alone proves nothing. On collision, wrong proof or stale identity, abort without attaching, killing a listener or falling back to the default T3 endpoint.
5. **Prove coexistence.** Inside the guest, keep a synthetic control server A busy while the candidate B runs. Give each a distinct marker, a different grant and the same synthetic thread ID. Require correct reads and refusal of missing or swapped credentials. Check that each marker stays in its own transcripts, tool calls and events. Deliberately request A's occupied port and state directory in separate negative tests. Both must fail cleanly. In separate trials drop B's connection, crash B and terminate B's test supervisor while B is running. Verify [launcher-loss cleanup](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/cli/serverCommand.ts#L55-L69), re-establish B with fresh secrets and reject the previous session. A must finish exactly once without reconnecting or losing its state.
6. **Tear down by ownership.** Revoke fixture grants, close connections and stop only processes tracked by the supervisor. Bound graceful shutdown and escalate only for verified descendants. Assert no orphan provider, open listener or held lock. Reopen B's store to prove recovery, then discard the fixture after collecting redacted evidence. An unexplained host change, failed isolation control or uncertain process identity stops the test. Without verified containment, retain the written findings and hold execution. Never repair the host as part of cleanup.

#### Network and permission checks

- Attach the guest only to an isolated virtual network with no external forwarding. Use guest-only packet filtering and capture denials on the isolated network. For example, use a test gateway with a default-deny firewall and packet logging on every path out of the guest. Verify with distinct synthetic IPv4 and IPv6 probes from the server process and a provider child, including DNS. Match each denied attempt to its log record. Missing observations invalidate a quiet trace. Never alter host networking.
- Inside that boundary, compare upstream telemetry defaults with [telemetry disabled](https://github.com/pingdotgg/t3code/blob/180b54c5/docs/user/telemetry.md) via `DO_NOT_TRACK=1` and remote features off. Record attempted destinations, even when denied. Account for CI flags and inherited settings. Start unmodified and record any patch and its reason.

| Test input | Required observation at the tool, process or dispatcher |
| --- | --- |
| Full owner ask and authorized worker | Allowed local utility and scoped Life read work. Direct outgoing send attempts via shell and MCP are refused. Only Life's existing exact approved card path reaches a fake recipient once. |
| Stranger-triggered reader, mixed trust, second Life | Allowed scoped read succeeds. Deny writes, personal tools, full-session reuse and escalation through helpers or provider switches. Test each restricted surface against its current Life contract. |
| Warm reuse, changed authority, cancellation, restart, late tool call | Current turn works. Reused, expired, wrong-assignment and sibling credentials fail. No continuation runs before Life rechecks authority. |
| Native child, cross-provider child, external content, scheduled or unsolicited work | Allow a scoped requested result. Refuse privilege expansion, unapproved destinations and owner impersonation. No independent scheduler or unrestricted thread launch. |

Exercise allowed and denied calls directly. A model declining voluntarily fails the proof. Trace all three providers. Drive each distinct enforcement mechanism through the real driver with synthetic inputs. A mock that skips the decisive check leaves it unproven. Stop early on a boundary that requires maintaining provider-specific replacements.

### 3. Prove delivery through the common path

Use a test-only adapter through Life's actual Ask Life and worker entry points. Run Codex and Claude through different T3 drivers, then check Pi as the fresh-install case. Use T3's provider testing helpers where appropriate. Distinguish real CLI, fake CLI, fake model and live service evidence. No live subscription calls in P0.

Capture each provider's complete synthetic first request at the loopback endpoint for current Life and the candidate. Compare system instructions, priorities, tools, MCP servers, model and token counts. Capture launch configuration separately where it never reaches the model. Label estimates, redact fixture secrets and inspect what changes on a subsequent turn. Report **model judgment unproven in P0**. A scripted response tests transport and enforcement. Assess real choices in P2.

- Replay the [supplier comparison](2026-12-17-ask-life-native-continuity.md) on current Life and the candidate. Drive direct work and a scripted delegation. Require a distinct child run on the chosen second driver and match its result to the original request. Check the corrected deadline in model input, the exact refusal text on a denied call, and a blocked tool's actual state in the client. A scripted flight answer must appear on its own entry before the investigation ends and survive replay. A lost dispatch receipt must never duplicate work.
- Disconnect the client, finish main before the worker, then reconnect. Verify the [checked result](../apps/server/src/agent-service/main-session/handed-work-results.ts) is delivered once to the right ask. Exercise Stop and crashes of Life and T3 separately. Confirm interrupted actions remain uncertain until reconciled. Run with requests-only enabled and disabled.
- Switch provider with a long history and an earlier correction. Inspect the next turn's input. Refresh standing instructions, preserve the pending obligation and exclude deleted material, stale grants and unrelated Matter history. Test the native resume and bounded [portable handoff](https://github.com/pingdotgg/t3code/blob/180b54c5/docs/user/portable-handoffs.md) separately.

## P1. One Life integration

P1 inherits every containment, network and service restriction in P0 §2, including synthetic `LIFE_OWNER_DATA_DIR`, `LIFE_STATE_DIR`, explicit Codex and Claude home paths, and an isolated `PI_CODING_AGENT_DIR` and HOME for Pi. Keep prototype code on the experiment branch, outside main and the bundle, with staged T3 artifacts outside the repo. Life's dispatcher alone authorizes and creates children. Testing T3's own delegate tool is fixture-only. Enabling it in the product requires a dated owner decision and matching rule and security changes.

Proceed from P0 without another approval when the critical controls hold. Use one internal client and lifecycle in Life. Keep the server private, off by default and absent from installed users' startup. No second dispatcher. Use synthetic provider homes and fake accounts only. Preserve existing permission checks for every run, resume, helper and provider switch. A test failure must end in the fixture, never fall back to an installed provider or user account.

For each of Codex, Claude and Pi, drive install discovery, sign-in state transitions, model selection, streaming, steering, cancel, resume, usage and recovery through that client. Use two different drivers in a delegated request and exercise each as a recipient. Verify correct grant and result attribution, denial on stale authority, and no duplicates. Compare the new path to the shipped contract. Keep raw backend errors private. Verify user-facing setup, sign-in return, status and failure text use Life and provider names only. Check that the normal app still runs without T3. Production signing, live onboarding and the phone demonstration wait for P2 or later.

Separate source findings from exercised checks in each result.

- Trace fresh installation, sign-in, cancellation, expired login, account switch, upgrade and rollback for each provider. Exercise provider setup state transitions with fixtures. Review T3's service installation, update and rollback paths by source inspection only. Flag collisions with the existing service and machine-wide policy. Show which steps Life must own. Check client identity, browser callback, consent, deep links, prompts, tool names, errors, notifications and installers for branding. Start with `CodexChatGptAuth.ts`, `CodexAuthCallbackPage.ts`, `CodexProvider.ts` and `ClaudeAuth.ts`. Use a legitimate Life identity where required. Flag provider-controlled names or registration requirements for verification before distribution. Retain required [license notices](https://github.com/pingdotgg/t3code/blob/180b54c5/LICENSE) and follow the [trademark policy](https://github.com/pingdotgg/t3code/blob/180b54c5/TRADEMARK.md).
- Inventory unexpected connections, local listeners, logs, transcripts, indexes and backups. Verify telemetry and remote services stay off. Trace deletion across both stores and check what a new provider receives. Any new private-data destination requires owner approval.
- Compare cold start, warm time to first useful output, reconnect, idle memory, disk and package size against the same Life fixture. List removable files, retained guarantees, replacement code and patches by provider. Defer comprehensive accounting and two-revision reapplication to the migration decision. Compare separately staged foreground builds on independent disposable state copies. Record how to restore the previous build with its matching snapshot. Never downgrade a live store.

## Review record

Claude Fable 5.2 on Primary reviewed the initial draft on 17 Dec and recommended reshaping the proof. The revisions add a complete contract check before building, isolate the service and keychain, verify network observation with known attempts and separate scripted delivery from model judgment. A second Fable Primary review passed revised P0 and required extending containment to P1, keeping the prototype off main and naming Life as the child dispatcher. Those changes are included. The owner requested the parallel service protocol after that review. The coexistence checks are proposed tests. Before enabling native child launches in Life, resolve the [agent service rules](../.claude/rules/agent-service.md) with a dated owner decision and update the security documentation.

## Decision and stop

Return a reproducible evidence table by provider with commands, versions, observations, failures, unknowns and patch diff. Separate confirmed deletion candidates from rough line counts. Include the cost of CI, updates and signing. Keep synthetic evidence free of secrets.

**Recommend P2** only if the common client works for all three providers, authority and delivery tests pass, and there is a credible way to ship a Life-only experience with materially less provider maintenance. Isolated packaging and branding changes are acceptable. Reimplementing individual drivers or maintaining a competing dispatcher defeats the goal. **Hold** on any unproven critical control or unresolved provider restriction. **Reject** if required controls cannot be enforced or maintaining the fork erases the benefit. In either case keep the current runtime and remove the disposable servers, accounts and guest. Preserve synthetic replay source on the experiment branch. Stop after P1 for owner evaluation. No rollout.
