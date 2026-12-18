# Headless runtime evidence

[Plan and decision criteria](2026-12-17-t3-runtime-feasibility.md) · 17 Dec 2026

Life `191b223b5e1b75f2118b93337274657354a61033` · [T3 Code `180b54c5`](https://github.com/pingdotgg/t3code/tree/180b54c5c5e6feb4aa983a6cee352e86e5b36bd1)

The removal estimates below assumed uninterrupted operation. The [cutover inventory](2026-12-18-t3-cutover/inventory.md) accounts for accepted agent downtime. See also the [later trials](2026-12-18-t3-cutover/evidence.md).

## Written gate

**Proceed to isolated tests.** A single Life check before provider work is plausible. Unmodified T3 cannot serve as the source of Life authority. A callback that looks up the current grant by thread alone would give a delayed tool call from turn one the rights of turn two.

The [Life contract](../apps/server/src/agent-service/runtimes/contract.ts) is compared with the [command and event schemas](https://github.com/pingdotgg/t3code/blob/180b54c5/packages/contracts/src/orchestrationV2.ts), [common provider interface](https://github.com/pingdotgg/t3code/blob/180b54c5/packages/provider-core/src/server/ProviderAdapter.ts#L591-L680) and the three implementations below. The table records source findings before launch. C is Codex, A is Claude, P is Pi. N means a native primitive exists, Cfg means Life can supply configuration or translate the contract, Patch means extra enforcement or missing behavior beyond simple translation. No behavior is approved for removal. A native primitive still needs its test.

### Agent inputs

[sessionAgentFor](../apps/server/src/agent-service/assignments/session-agent.ts) constructs the turn. [session-runtime](../apps/server/src/agent-service/runtimes/session-runtime.ts) owns the common session logic. Each test below applies to all three unless qualified.

| Member | C / A / P | Consumer and required proof |
| --- | --- | --- |
| agentToolConnection | Patch / Patch / Patch | Credential issuer and tool server. Bind URL, key and trace to one turn. Swap sibling credentials and retry a late call. |
| effort | Cfg / Cfg / Cfg | Model selection. Compare provider request with explicit and unset effort. |
| folder | N / N / N | Runtime policy cwd. Read a project marker and exclude its sibling. |
| hasTurnGrant | Patch / Patch / Patch | Session start and tool call. Revoke during open and before the next call. Neither may dispatch. |
| id | Cfg / Cfg / Cfg | Session lookup. Two agents with the same title must have independent claims. |
| inForce | Patch / Patch / Patch | promptOf, long-turn reminders and Pi context events. Change priority between asks and inspect input after compaction. |
| isMainSession | Cfg / Cfg / Cfg | Provider profile and tool selection. Compare main, worker and reader tools, including personal servers. |
| model | N / N / N | Model selection. Check explicit model and provider default in the first request. |
| power | Patch / Patch / Patch | Assignment power and tool guard. Start fresh for reads. Deny writes, mixed-trust steers and reuse in full. |
| routeSpeed | Cfg / Cfg / Patch | Sticky routing applies only to Pi. Inspect OpenRouter request order in fast and cheap sessions. |
| rules | Cfg / Cfg / Cfg | Brief from agent-packet. Verify pinned instructions at launch, resume and compaction. |
| subjectKey | Cfg / Cfg / Cfg | Warm slot selector. Interleave two subjects of one agent and reject crossed results. |
| title | N / N / N | Thread launch. Round-trip a title without using it for identity. |

### Runtime and run

| Member | C / A / P | Life caller, T3 primitive and required proof |
| --- | --- | --- |
| block | Cfg / Cfg / Cfg | agent-moves and agent-changes use provider status. Distinguish missing binary, missing login and unavailable model. |
| cancel | N / N / N | main-turn-end interrupts the run. Confirm cancelled and resume the same thread. |
| continueOnMac | Patch / Patch / Patch | continue-on-mac requires the native reference and launcher acknowledgement. Hold wakes until external close, including across restart. |
| keep | Cfg / Cfg / Cfg | main-session warms a session. Count zero model calls before a claim. |
| paused | Cfg / Cfg / Cfg | wake-due retains Life's model pause. A due wake waits while a direct ask proceeds. |
| readExchanges | Patch / Patch / Patch | moved-lines needs paged native exchanges, including a terminal-only change. Compare against portable handoff. |
| readSpentSince | Patch / Patch / Patch | recover-agent-turns and wake-due need native usage since a cutoff. Include external usage once after a crash. |
| send | Patch / Patch / Patch | wake-due and settle-agent-turn send a message. Reject a busy external session with SessionLive before starting. |
| start | N / N / N | wake-due launches a thread. Lose the reply and recover one run, ref and Life link. |
| state | Patch / Patch / Patch | main-session-fresh, moves and recovery check running, idle and gone. Hold an external CLI open between turns. |
| steer | Cfg / Cfg / Cfg | main-session and steer-running-turns use steer_active. Separate accepted, refused and unknown after disconnect. Never queue a second copy. |
| stop | N / N / N | main-turn-end uses forceStopThread on its own run. Force a hung tool and preserve an external session. |
| talk | Patch / Patch / Patch | main-session and Siri need exclusive claim, streamed words, thinking and tool state. Abort before dispatch, then reconnect after a tool starts. |
| warmMain | Cfg / Cfg / Cfg | agent-service-cycle prepares the provider without a prompt or tool grant. |
| Run.begun | Cfg / Cfg / Cfg | Turn lifecycle waits for first model evidence. Fail after launch before a response. |
| Run.step | Cfg / Cfg / Cfg | Tool attribution. Group parallel tools under one model message, preserve absent step on Codex. |
| Run.ended | Cfg / Cfg / Cfg | settle-agent-turn maps terminal status, context exhaustion and usage. Test partial failure, cache counts and unknown costs. |

Retain Life's native file readers and Mac process ownership checks until proved replaceable. A T3 snapshot cannot by itself establish activity in a separate terminal. A portable handoff is bounded and cannot prove a complete native delta.

### Where authority can be enforced

- [ProviderSessionManager](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/orchestration-v2/ProviderSessionManager.ts#L840-L970) reserves an existing credential per thread. [McpThreadCaller](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/mcp/McpInvocationContext.ts#L32-L38) has provider session, thread, instance and child identity. It has no run ID. [resolveAgentTools](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/mcp/resolveAgentTools.ts#L28-L48) resolves configured servers. Disabling personal servers leaves built-in orchestration separately reachable.
- Test one common admission point before opening and starting a provider, including retries, delegated work and resume. Bind an opaque capability to one authorized run. For the first proof, close the provider process and reopen its native thread with a fresh capability on every change of grant. Reject a late caller before looking up current power. Measure the cost before relying on this for warm reuse. Set `continueThreadsAfterServerUpdate` and `autoResumeLimitedThreads` false. Disable T3's autonomous entry points. Life routes requests for helpers through its existing dispatcher.
- [Codex](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts#L1829-L1855) can receive launch arguments, a separate home and per-session MCP configuration. Check trusted hook loading and effective sandbox on the turn itself. Refuse an untrusted hook before the first full turn.
- [Claude](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts#L2754-L2945) folds launch settings into SDK options, appends orchestration instructions and supplies SubagentStart and Stop hooks. Try an explicit settings file with PreToolUse. Verify effective tool restrictions and guard invocation even for pre-approved calls. The custom-home setting sources at line 6591 concern subagent TTL.
- [Pi](https://github.com/pingdotgg/t3code/blob/180b54c5/packages/provider-pi/src/server/mcpInjection.ts#L270-L306) accepts explicit extensions and a tool list on ordinary launches. Its [built-in permission hook](https://github.com/pingdotgg/t3code/blob/180b54c5/packages/provider-pi/src/server/mcpExtensionSource.ts#L673-L688) returns immediately in full access. Exercise Life's extension separately, including context injection, key stripping and tool filtering.

## Results from the isolated server

**Hold the switch.** The server can carry a conversation across providers. Its own delegation also creates work outside Life. Redirecting tools and checking turn starts worked in a fixture, but removed the built-in delegation path used in the successful comparison. Checking model admission alone preserved native delegation but let T3 create an unclaimed child and wake the parent. This is the decision that matters before replacing the current drivers.

| Exercise | Codex | Claude | Pi |
| --- | --- | --- | --- |
| Real CLI to local scripted model through one client | Responses, completed | Messages, completed | Chat Completions, completed |
| Setup RPC with synthetic homes | Started and cancelled | Started and cancelled | Refused, no sign-in controller |
| T3 text in first model input | Present | Present | Present |
| Harmless utility then simulated send with Life's guard | Allowed then refused | Allowed then refused | Allowed then refused |
| Damaged setup without preflight | Bad trust hash, marker written | Empty settings, marker written | Broken extension, turn failed |
| Same defect with preflight | Rejected | Rejected | Rejected |
| Revoked second run with shared admission check | Failed before model | Failed before model | Failed before model |
| Cross-provider child on stock T3 | Untested | Received and finished | Parent received result |

The proof used synthetic accounts and a scripted local HTTP endpoint. Model judgment, real authentication and Mac behavior remain unproven. The CLI versions were Codex 0.178.0, Claude Code 2.1.326 and upstream Pi 1.6.0. Life also patches its bundled Pi. A request reached each CLI's configured loopback backend. The strings naming models do not establish access to those models.

### What ran

1. **Isolation.** A disposable Ubuntu 24.04 ARM64 guest ran on Lima 2.1.4 with no host mounts or forwarded agent. Separate PID, mount and network namespaces enclosed each run. The server and children ran as an unprivileged user with a fresh temporary filesystem, an allowlisted environment and an isolated home per instance. The only interfaces were loopback and an unconnected dummy device. A default-deny nftables chain rejected and counted separate IPv4, IPv6 and DNS controls from the server and a provider discovery subprocess. DNS logging returned refusals. The Mac service's launchd state, launcher, server, listener and plist digest matched before and after the probes. No service-management command ran.
2. **Ownership.** Two foreground instances answered a fresh HMAC challenge, authenticated separately and ran Pi with the same project and thread IDs in different stores. Swapped and missing credentials returned HTTP 401. Wrong readiness proof failed. Each projection contained its own answer and excluded the other marker. Reconnect retrieved one run. A competing state directory open exited 78 and the occupied port exited 1. After killing and restarting B, its old proof and credential failed, its completed result remained and A still answered. This covered settled work. It did not prove recovery during a tool call, loss of a busy supervisor, or Mac release behavior.
3. **Stock delegation.** With both built-in server names on the disabled list, a scripted Pi call to `delegate_task` launched a separate Claude run. A receipt came back first. The parent's second run contained the child answer. No Life assignment or grant was involved. This proves native delivery and rules out the disabled list as a dispatcher boundary. Without `promptSuggestionsEnabled: false`, a single Pi ask also made a second model request for a suggested follow-up.
4. **Shared intervention.** Two changes in the staged `ProviderSessionManager.ts` redirected the MCP endpoint and authorization header at session preparation, then checked admission inside `busyTurn` before invoking the provider. The fixture used opaque random handles and an in-memory allowlist. It deliberately lacked real Life authentication. It must never be exposed to a user. With only the endpoint change a revoked Pi tool got HTTP 403, yet the next model request ran. With both changes the denied second run failed on all three providers without a second turn reaching the model. Detaching Pi's provider session, clearing its grant and resuming its thread issued a new credential. The new tool call worked. Silent warm key rotation remains unproven.
5. **Tool enforcement.** A bundled copy of Life's `sendRefusalOf` ran through trusted Codex command hooks, Claude's explicit settings file and a Pi extension. Each CLI ran a local printf and received the guard's refusal for a command containing a mail-send signature. The command could only write a local marker. No mail client, recipient or live credential was involved. An invalid Codex trusted hash and a cleared Claude hook file allowed the marker. Pi failed during setup with a broken extension. Checking the configured hook hash, settings and file digests before launch caught those specific defects. A file check cannot prove the active provider loaded the guard after a reload or update.
6. **Exposure.** The full Pi fixture exposed 90 tools and a 72,452-character request. Pi with no tools exposed zero, including zero Life reads. A broker exposing one test read yielded six tools and 11,916 characters. These are serialized request lengths, not model token counts or latency estimates. All three requests still contained T3 instructions. With default telemetry the server attempted `ingest.t3.codes/batch/`. With the opt-outs no further telemetry attempt was observed in the sampled window. A Git subprocess under Codex attempted GitHub DNS. Repeating startup with Life's Codex feature restrictions and update checks off produced no external DNS query in that sample. No external traffic was delivered from the test namespace.
7. **Native child with admission only.** Rebuilt from the same pin with only the `busyTurn` check. The fixture read the authenticated parent projection, matched the child ID and allowed one Claude start. One Claude request ran. Its answer reached a second Pi run. Repeating without that permission produced zero Claude requests. T3 still created a child record, marked it failed and resumed Pi. The fixture allowed the parent by thread ID. It could not prove that the follow-up itself had a fresh Life grant. This check is too late to make Life the sole dispatcher.

### Setup, maintenance and what stays

- Codex and Claude returned sign-in flow IDs and acknowledged cancellation. [Pi status](https://github.com/pingdotgg/t3code/blob/180b54c5/packages/provider-pi/src/server/status.ts#L355-L398) checks existing credentials. Its driver provides no equivalent sign-in controller. The real [auth RPC](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/provider/ProviderAuthService.ts#L82-L98) returned the unsupported-provider error. Keep Life's Pi setup. New or expired accounts, switching and token refresh remain untested.
- Codex's [dynamic sign-in](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/provider/CodexChatGptAuth.ts#L624-L638), [callback page](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/provider/CodexAuthCallbackPage.ts#L21-L40) and client identity need a Life-owned flow or legitimate registration. Claude delegates to [its own CLI](https://github.com/pingdotgg/t3code/blob/180b54c5/apps/server/src/provider/ClaudeAuth.ts#L25-L37). Raw setup errors, MCP names and model instructions also carry branding. No consent screen was opened. Distribution would require attribution, independent signing, upstream tracking and rehearsal of both upgrade and rollback on isolated state snapshots.
- The three runtime directories have roughly 8,867 TypeScript lines excluding filenames containing `test`. That is an upper bound on the area under discussion. **Confirmed removable files today: zero.** Session ownership, native history, Mac continuation, billing recovery, permission checks, onboarding and the existing dispatcher remain necessary. Adding a second event store also requires deletion, retention, private logs and recovery tests.

### Reproduction and limits

The local experiment branch `t3/life-runtime-p0-p1` holds the test client, isolated guest procedure and two-hunk lab patch in `experiments/t3-runtime/`. They stay out of the app and main. Only the plan and findings belong on main. The retained replay covers guard and admission checks, setup RPCs and both native child outcomes. The stock two-server, delegation and fault trials above were separate exploratory runs.

- Staged a Git archive of the pinned T3 commit in the guest. Node 26.14.0, pnpm 12.26.0, frozen install without lifecycle scripts, then `pnpm --filter t3 build:bundle`. The unmodified bundler reported 1,054 files and 78.27 MB. This excludes the CLI installations, runtime dependencies and platform packaging.
- The current Life comparison used `bun test --isolate` on send-guard, all three warm-asks files and pi-extension at the pinned Life revision. 42 passed. These checks cover the existing runtime. A paired first-request comparison against Life, including token counts, timing and a real end-to-end owner ask, remains open.
- No proof yet for live grant binding to assignment and subject, safe child authorization, required reader tools across mixed trust and a second Life, exact-card delivery, active stop and steer, user-visible progress, requests-only mode, deletion, durable results after mid-run failure or a Life-only sign-in experience. No performance or driver-removal claim follows from these trials.

**Next decisive test.** Move authorization before child creation. On the same authorized request, make a Life-approved child return a result while an otherwise identical unclaimed child creates no thread, provider session or parent continuation. Repeat after cancellation, restart and a change to read-only power. The broker must bind to the actual Life turn and refuse late calls. If this requires a second dispatcher, keep Life's present routing and evaluate reuse of the provider adapters below T3's orchestration layer.
