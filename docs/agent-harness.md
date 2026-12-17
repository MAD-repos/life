# Agent Harness

How Life runs tool-using sessions, durable Matter state, waits, exact alerts, and the Personal Guide.

## Authority & Safety

- **Single dispatcher:** Only `apps/server/src/agent-service/` starts tool-using turns (`wakeDue`, `askLife`). Capture, Memory, and the Attention observer (`memory-matter-observer.v13.md`) remain tool-free.
- **Full local Mac autonomy + send guard:** Registered agents keep full local Mac access bounded by Life's send guard (`agent-service/runtimes/send-guard.ts`) and turn-scoped revocable tool credentials (`trn_<hex>`, `session-tool-credentials.ts`).
- **Unattended trust boundary (`SECURITY.md`):** `isMatterAuthorizedForUnattendedWork` blocks unattended tool use on stranger-inferred Matters unless the Matter involves a known person, was owner-originated, has an owner-authored step, or matched an explicitly authorized wait. An inferred reply matter runs read-only unless the owner knows everyone who wrote in it.
- **Requests-only boundary:** `agentService.requestedWorkSince` remains enforced on original action times.

## Durable State vs Disposable Sessions

- **Matter working Markdown:** Each Matter stores its working Markdown document directly on `memory/matter-log.jsonl` (`body` on `opened`/`revised`, independent `owner_note` events, rendered via `renderMatterDocument`). Deleting an event that carried `body` suppresses prose (`bodySuppressed: true`) rather than reverting to older text, while `owner_note` entries survive.
- **Disposable sessions:** `session-runtime.ts` keys warm sessions by `(agentId, subjectKey)` so concurrent subjects on one profile never collide. When Codex is the active main agent, the agent service warms it on startup and renews it on each poll, even before the first ask. This grants no tools and does not count as phone presence. On the owner’s Mac, Ask Life has a dedicated Codex process. After a successful ask, the next claim can reuse its conversation once the previous grant is revoked. Life reloads both tool endpoints and rebinds spending only with one idle thread, no helpers and no other writer. Otherwise it resumes with fresh authority before sending any prompt. Compaction and workers use separate processes. A claim belongs to one database, agent and assignment. Missing or revoked claims cannot use a manual session key. After restart, a parked reminder gets a fresh grant only when its original session, agent, open assignment and subject still match. Ending compute (`finish_assignment`) releases the session without clearing a Matter's durable watch or open cards.
- **Unified Ask Life:** Questions on a Matter read `read_matter` (including working document & history) directly via `askLife` without mutating Matters or withdrawing drafts; files and Matter context travel together.

## Discovery, Waits, Alerts & Store Epoch

- **Single Attention observer:** Pending arrivals go directly to `observeMatter` (no Stage 1 `matter-filter`, no `matter-catch` historical loop, no synthetic 14/30/90d private rechecks, no nightly `matter-situations` LLM step, no routine second card judge).
- **Complete step waits & exact local alerts:** `MatterWatch` carries up to 20 triggers, portable `afterRef`/`effectiveAt`, and intervening-reply replay (`matter-waits.ts`). Exact local alerts (`effect: "alert"` in `instructions.jsonl`, `host/matters/exact-alerts.ts`) run locally without Matters or model calls, push opaque `alrt_<12 hex>` IDs only, and respect sensitive push suppression (`silent: true`).
- **Clean store epoch (`STORE_VERSION = 9`):** Pre-v8 stores are safely refused (`NOT_MIGRATED`) at startup and never auto-migrated. Post-v8 schema changes advance through numbered steps in `apps/server/src/agent-service/store/store-step.ts`.

## Start with the native agent

Use the user's ordinary session as the baseline for full work (owner decision, 17 Dec 2026). Every departure needs a specific reason. Let the runtime handle planning, tools, helpers and conversation history. Keep host-specific features discoverable where they exist. A tool installed on one machine or exposed by another host is no promise of access here.

Life gives the agent the current ask or wake, relevant screen and source references, memory, working notes, a way to ask for a decision and a way to resume. Explain what the person will see, what a tap does and what survives the turn. Keep rare details near the corresponding tool. A question can be answered in place. Background work, a project entry and a Matter have distinct effects. The agent chooses what the goal needs.

Life enforces authority, scoped credentials, send checks, validation, durable waits and recovery. Availability never grants permission. Recorded words are evidence. The agent reports what the result proves, including what still depends on another person or system.
