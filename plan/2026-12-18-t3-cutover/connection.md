# The single Life to T3 connection

[Decision and order](../2026-12-18-t3-cutover.md) · [Agent experience](agent-experience.md) · [Evidence](evidence.md) · [Proof cases](parity.md)

The **T3 agent** decides how to do work. **Life** supplies current context, real capabilities and authority, receives observable results and keeps the promises that must survive a process. The bridge should be small enough to describe as translating these facts and actions. Its job excludes running a reasoning loop, choosing a strategy, building provider prompts, running a second task scheduler or rewriting model output to simulate progress.

## One executable, one client, three independent concerns

| Concern | Own it here | Verify by removing the other side |
| --- | --- | --- |
| The person's life | Life's existing stores, capture, memory, Attention, Matters, connector and clients. Life knows that a result is still owed even if a thread no longer exists. | Stop the private backend. Capture continues. A standalone client can still retrieve evidence using its own Life authorization. |
| Tool-using intelligence | T3's configured provider, native conversation, tools, helpers, history, compaction, provider status and events. | Give the same provider a fabricated task with a fake Life server. It can select its own method. No Life implementation parses provider-specific model streams. |
| Connection | A single private T3 host and client in the existing agent-service layer, plus the existing Life tools exposed with the right grant. | Substitute a scripted backend. Verify actual input, authentication, effects, interruption and recovery using the real Life routes and stores. |

Keep one-way dependencies. The Mac and Windows host code packages and supervises the process. Agent service invokes the backend. Host reads of Life status continue to work without importing a live session. Neither the phone nor a connector gets a T3 administrative key. The external Life MCP service keeps its own authorization and its existing contract.

## Replace by capability, then remove the interface

Use [the surveyed contract](../2026-12-17-t3-runtime-contract.md#agent-inputs) as a checklist of callers. Avoid preserving a driver interface just because three old implementations used it.

| Old caller needs | New boundary | What can go |
| --- | --- | --- |
| `block`, `paused`, provider/model, effort, route, account | Host selects the authorized instance and asks T3 for actual readiness, account and limits. Life applies existing owner choices, pause and spend policy. | Per-driver polling, parsing, duplicate provider catalogs and fallback lookup for agent execution. |
| `start`, `talk`, `send`, `Run.begun` | Bind Life business identity and authority before launch or resume. Send the actual goal and context. Only an observed run start proves execution. | Three startup loops, SDK queues, session file seeding and Life-created provider transports. |
| `keep`, `warmMain`, `state` | T3 owns warm processes and history. Life verifies identity and subject on reuse and checks any external holder separately. A warm process grants no rights. | Life warm pools, manual compaction policy and speculative preparation where no longer useful. |
| `steer`, `Run.step`, `cancel`, `stop`, `Run.ended` | Correlate command, intended run and event. Map observed activity and terminal reason. Stop work and its authorized descendants. Distinguish cancellation request from actual termination. | Provider-specific stream parsers, interrupt workarounds and timers after equivalent proofs. |
| `readExchanges`, `readSpentSince`, usage and context | Read confirmed history and usage once. Reconcile external activity if supported. Mark missing or partial attribution and protect reserves. | File heuristics only after takeover, context, usage and billing parity. |
| `continueOnMac` and pending takeover | Preserve exclusive control. A transition to an external native client requires release, explicit acceptance and verified hand-back. | Old launchers and side files if T3 supports the experience or the owner explicitly retires it. |
| Agent rules, in-force instructions, grant, subject, power and role | Compose once from Life before inference. Refresh changed direction and revoke stale power. Validate actual model input after T3 adds instructions and tools. | Redundant per-provider rules, duplicated schemas, raw provider credentials in configuration and live grant lookup by thread alone. |

Use the pinned client if package boundaries and executable compatibility allow it. Otherwise isolate one versioned transport against the same schemas. Derive event handling from observed protocol shapes, including segmented frames and offset-based deltas. Do not copy the disposable lab client into production wholesale.

## Identity and events

Use existing Life keys for continuity. Associate them with observed T3 IDs where necessary. The list describes relationships to prove, without requiring a new table for each one.

- **Owner installation and account** select the private environment and provider instance. A project folder is neither an account nor an authorization boundary.
- **Conversation and subject** select the thread eligible for reuse. Keep a distinct connection between a main conversation, permanent assignment and temporary child. A provider session ID or old native ref cannot substitute for a T3 thread ID.
- **Ask key and entry** identify the owner's request and where to show the answer. A follow-up during a run gets its own entry. An accepted steer still owes that entry an answer.
- **Assignment and Matter** identify responsibility beyond the current process. The designated recipient, latest owner instruction and any required result survive cancellation of a helper.
- **Turn, run and invocation** identify the exact work currently allowed. Bind a capability to the originating invocation through a trusted channel independent of model-supplied arguments. Preserve the actual origin across delayed tool calls. Reject a stale invocation even if the same thread now has an active grant.
- **Command, task and result** correlate dispatch and completion. Persist the intended operation before uncertain delivery. Reconcile a lost acknowledgement by that identity before retrying. Never infer that a send failed just because a response was lost.
- **Sequence and message offset** identify what a viewer already received. On a gap or generation change, read a consistent snapshot, reconcile by stable identity and resume. Ignore duplicates. Never deduplicate by matching text.

### A Life request

1. Life receives owner words or an eligible wake. Resolve the relevant scope and current evidence, record the request identity and check authority. Show why a request is unavailable when it cannot be admitted.
2. Launch or reuse the authorized T3 thread. Validate the first actual provider request, including tool list and system additions. The agent chooses its work. A private Life endpoint authenticates reads and actions independently of model text.
3. Relay public message deltas, tool activity summaries, relevant waiting states, proposed actions, requests and final output to the existing Life stream. Map names through Life's presentation layer. Do not forward secrets, raw arguments, private reasoning, shell output or unrelated thread events by default.
4. Pair a correction with the correct entry. Preserve queued, rejected and uncertain status until applied. Deliver a quick answer via the existing follow-up path. A refused steer must remain visible and stoppable. A disconnected viewer does not cancel execution.
5. On explicit Stop, revoke further action authority immediately, reject new descendants and returns, interrupt the relevant work and escalate to process stop if necessary without killing unrelated work. Record any confirmed effects. On process loss, reconcile against known receipts before offering continuation. An interrupted owner ask is never replayed on speculation.
6. Settle the Life entry once from a verified terminal outcome. Store public output and delivery evidence separately. If a commitment remains, retain the responsible assignment and return path. On a reconnect, present the same answer and any later result without starting another turn.

### Native helpers and durable work

Default to the T3 agent's judgment about using helpers. Enforce the grant across the entire mechanism. A helper permitted inside an existing task should not require the agent to understand Life's lease machinery.

| Boundary | Positive case | Negative or ambiguous case |
| --- | --- | --- |
| Before task acceptance | Check parent, requested capability and provider. Reserve the exact task once. | Unauthorized, remote, nested, alternate-launch, scheduler and lost-authorization trials create no child, inference or parent continuation. |
| Before inference or retry | Confirm the exact reservation, subject, current grant, power and active recipient. | Stop, changed account, downgraded power or stale reservation prevents the next request. Preserve a visible outcome for already accepted work. |
| Before every effect | Check the actual invocation and current target at the existing tool or process boundary. | A copied connection, stale call, alias, missing guard or newly installed connector gains no rights. Test with inert sinks. |
| When a result arrives | Recognize the task and intended recipient across inline completion and later events. A fresh authorized continuation may compose a result. | A duplicate, wrong recipient, changed owner request, deleted entry or cancelled task cannot silently publish or trigger inference. |
| When the original thread is idle or gone | Deliver through the existing named assignment and explicit result wait when authorized. Preserve remaining work if the recipient is unavailable. | No inferred main wake. No assignment created solely to hide a lost native completion. Make unresolved responsibility visible. |

A durable worker can outlive a thread. A helper need not. If the owner expects a final comparison after the main turn ends, one responsible assignment must own that result before returning. Life should expose the responsibility and only confirm it after it has been recorded. Who to involve, how to combine evidence and whether more work is useful remain T3-agent decisions.

## Installation and maintenance

- Use foreground execution with explicit private base directory, working directory, home paths, environment allowlist, ephemeral credentials and a distinct port. Validate process and environment identity with a launch-specific challenge before passing privileges. Reject a stale listener. Keep private state and crash reports out of a personal T3 installation. Never use `t3 service`, `t3 up`, `t3 update` or `t3 uninstall` on the shared login.
- Disable unwanted telemetry, cloud pairing, automatic inference, unauthorised scheduler paths, default public network checks and any administrative tools exposed outside scope. Verify by observing effects with working denial controls. Inspect both bootstrap and eventual provider children. An innocuous settings toggle may leave another route active.
- Use the existing Life setup UI. Discover installed instances, show account and readiness, start and cancel provider-owned sign-in when supported, detect expiry and explain the next available action. Pi needs its existing supported setup. Codex requires a legitimate identity solution. Separate service login, provider login, tool credentials and owner approvals.
- Establish a single writer per component. Life updates its signed bundle. Expose T3's version discovery and supported maintenance only where they can safely own the installed component. Show the installed version, available update, actual operation and refreshed outcome. A successful RPC alone is insufficient. Verify signed update, rollback, path changes, shared memory dependencies and a broken upgrade.
- Test the signed Mac launch chain and revocation separately for each needed permission. Prefer a Life-owned capability for a protected operation if attribution fails. Reject designs requiring broad grants to a global shell, Node or a personal T3 install. Keep a plain unavailable reason until a supported route works. Windows must independently prove child cleanup, storage and packaging.
- A personal T3 interface attached to both servers is optional for development. Test with a scoped viewer identity and real client before promising it. A read-only viewer must not gain launch, maintenance, data export beyond grant or cross-environment powers. A developer convenience never becomes a prerequisite for Life users.

## Failure rehearsal before real data

Build and exercise the real helper and packaged clients using made-up accounts and subjects. Pull the connection before and after each of admission, inference, tool effect, result acceptance, answer persistence and phone receipt. Confirm which store proves the last effect and who still owes an answer. Repeat with a revoked credential, stale snapshot, unsupported protocol, provider outage, exhausted budget and a helper continuing after its parent disappeared.

Verify deletion, export, backup and restore across Life's records, T3 state, provider histories and any derived search indexes. Document retention and the supported deletion mechanism for each. If effective deletion or restricted execution cannot be established, leave that route closed. Publishing a migration plan does not authorize new data flows.
