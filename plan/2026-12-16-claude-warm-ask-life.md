# Claude warm Ask Life parity [REVIEWING]

Created: 2026-12-16
Updated: 2026-12-16
Branch: t3/near-instant-chat

Revision 3. Incorporates all four remaining race/verification catches from Astra's Revision 2 review (post-attach Desktop takeover recheck, cancellation during cleanup, post-attach helper revalidation + stale helper refusal before spending check, and strict exact-set MCP attach/clear verification).

## Outcome

Bring Claude Ask Life to full warm-session parity with Mac Codex (PR #3252): keep one warm Claude subprocess across consecutive owner Ask Life turns and presence checks (`keep → talk`, `talk → keep → talk`, concurrent `keep + talk`), rotate per-turn MCP and spending credentials in place via the SDK's `setMcpServers`, hold zero MCP tool authority while idle or during `keep`, refresh send-guard facts per turn, and preserve all isolation, revocation, cleanup, and cancellation invariants.

## Milestones

- [x] Baseline · Measure isolated Claude Ask Life turns and verify live `setMcpServers` credential rotation.
- [x] Plan review · Reconciled both Astra review rounds (Rev 1 & Rev 2) into Revision 3.
- [x] Implementation · Added Claude `rotateGrant`, `canStayWarm`, bounded post-turn MCP clear, fresh send-guard facts, safe `keep`/`warmMain`, and `session-runtime.ts` presence/cleanup/takeover fixes (`claude-main-tools.ts`, `claude-sdk-runtime.ts`, `claude-query-options.ts`, `claude-turn-hooks.ts`, `session-runtime.ts`).
- [x] Verification · 11 new deterministic regression tests in `claude-warm-asks.test.ts` (52/52 runtime & speed tests pass) plus isolated real `claude-opus-5-5` E2E benchmark: 5 cold subprocesses -> 1 subprocess across 4 turns + `keep`, `keep` 406 ms -> 0 ms with zero 401s, warm follow-up `prepareMs` 370-437 ms -> 128-169 ms, `firstWordsMs` down to 542-770 ms.
- [ ] Delivery · Open PR, verify green CI, merge to `main`, and verify delivery.

## Design (Revision 3 — all Astra findings integrated)

### Scope

Only managed own-Life Ask Life main sessions (`isManagedMain = isOwn && a.isMainSession && isAsk && !isCompact`). Workers, second-Life sessions, and compaction runs keep static `mcpServers` at `initialize` and no `rotateGrant`.

### Invariants

1. **Zero-MCP startup and `keep` — never attach manual `keyOf(id)`:**
   - For `isManagedMain`, `readClaudeQueryOptions` passes `mcpServers: {}` with `strictMcpConfig: true` and `settingSources: []`.
   - In `openOf`, attach MCP servers via `q.setMcpServers(...)` **only** when `a.hasTurnGrant !== undefined` and `a.hasTurnGrant() === true`. Verify exact-set attach (`isExactMcpAttach`: valid response shape, empty `errors`, `removed.length === 0`, `added` matches expected server names exactly) and post-attach `a.hasTurnGrant() === true`. On any mismatch, timeout (`launchWithin`), or revocation, close `q` and throw.
   - On `keep` (`a.hasTurnGrant === undefined`), attach zero MCP servers (`state.isClean = true`, `state.attachedServers = []`, `state.previous = undefined`).
2. **Presence (`keep`) reuse and concurrent `keep + talk` (`session-runtime.ts`):**
   - `SessionRow.canRotateMainGrant?: boolean` (true for own-Life Claude) → `Kept.canRotate`.
   - `isReusableWarm` allows claimed asks (`isAsk && !isCompact && a.hasTurnGrant !== undefined`) when `k.canRotate || k.c?.rotateGrant !== undefined`, so `talk` racing an opening `keep` awaits `k.ready` and rotates cleanly.
   - `keep(a, ref)` renews a compatible clean warm ask on `ref` (`keepFor(k)`) without tearing it down or rotating it (`talk → keep → talk` uses one subprocess).
3. **Post-attach Desktop takeover recheck (`session-runtime.ts`):**
   - In `hasRotated`, recheck `row.readSessionState(k.ref) === "running"` **after** `rotateGrant` resolves (before publishing `k.credentialKey = a.agentToolConnection.key`). On takeover, throw `SessionLive`, closing `k` with no cold retry.
4. **Bounded post-turn cleanup, cancellation during cleanup, and immediate close on failure:**
   - Track `pendingCleanup: Promise<void> | undefined` and `attachedServers: string[]`.
   - On turn settlement, run `q.setMcpServers({})` bounded by `EXIT_WITHIN_MS`, verify `isExactMcpClear` (valid shape, empty `errors`, `added.length === 0`, every `attachedServers` name in `removed`), set `state.isClean = end.ok && !state.hadHelpers && !state.isCancelled && clearVerified`, and immediately `close()` on `!state.isClean`, while settling the original `end` exactly once.
   - `stop()` marks `state.isCancelled = true; state.isClean = false`, interrupts any active turn, and if `pendingCleanup` is in flight, immediately closes `q` and awaits bounded teardown.
   - In `session-runtime.ts` (`promptOn`), if `k.c?.canStayWarm?.() === false` on turn end, call `closeKept(k)` immediately instead of `keepFor(k)`.
5. **Fresh send-guard facts & delayed helper protection:**
   - `sendGuardHookOf` takes `() => SendFacts` refreshed via `readSendFacts()` on `openOf` and every `rotateGrant(next)`.
   - `turnHooksOf` reads `() => spending` dynamically and, on `isManagedMain`, denies any helper `PreToolUse` (`input.agent_id !== undefined`) and flags `hadHelpers` **before** consulting `stop.heard(...)`.
   - `rotateGrant(next)` checks `state.isClean && !state.hadHelpers && !state.isCancelled && !turns.current` both before AND after `setMcpServers`, checks prior grant revocation (`state.previous?.hasTurnGrant?.() === true` → `PrePromptCancelled`), checks `next.hasTurnGrant?.() === true` before and after, verifies `isExactMcpAttach`, and closes `q` on any post-attach invalidation.
   - `warmMain` passes a lightweight `prewarm` (`async () => undefined`) so `warmSelectedMain` renews clean idle Claude main sessions across polls.

## Affected files

- `apps/server/src/agent-service/runtimes/session-runtime.ts`
- `apps/server/src/agent-service/runtimes/claude/claude-query-options.ts`
- `apps/server/src/agent-service/runtimes/claude/claude-sdk-runtime.ts`
- `apps/server/src/agent-service/runtimes/claude/claude-turn-hooks.ts`
- `apps/server/src/agent-service/test-support/claude-fake-query.ts`
- `apps/server/src/agent-service/runtimes/claude/claude-warm-asks.test.ts`
