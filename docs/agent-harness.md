# Agent Harness

How Life runs tool-using sessions, durable Matter state, waits, exact alerts, and the Personal Guide.

## Changing the runtime

Target one agent runtime. The agent in T3 chooses the work, tools, helpers and response. Life connects [Attention, memory and Matters](../plan/2026-12-18-t3-cutover/attention-and-memory.md) to the agent and keeps authority, owner interaction and durable outcomes. Before adding a rule, ask what evidence or capability a capable agent is missing. Test the same goal with different wording, powers and available tools.

The guarantees below apply to the current implementation. Use [the responsibility split](architecture.md#who-runs-an-agent) for new work. The [parity checks](../plan/2026-12-18-t3-cutover/parity.md) name the evidence required before each capability returns. A backend receipt can prove that a command was accepted. Life records separately whether the work ran, a result arrived and the owner received it.

## Authority & Safety

- **Single dispatcher:** Only `apps/server/src/agent-service/` starts tool-using turns (`wakeDue`, `askLife`). Capture, Memory, and the Attention observer ([current prompt selection](../apps/server/src/memory/matters/matter-observer.ts)) remain tool-free.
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
- **Store compatibility:** The [store opener](../apps/server/src/agent-service/store/agent-service-writes.ts) refuses an unexpected shape or version. The [store steps](../apps/server/src/agent-service/store/store-step.ts) handle approved schema changes separately.

## Start with the native agent

Use the user's ordinary session as the baseline for full work (owner decision, 17 Dec 2026). Every departure needs a specific reason. Let the runtime handle planning, tools, helpers and conversation history. Keep host-specific features discoverable where they exist. A tool installed on one machine or exposed by another host is no promise of access here.

Life gives the agent the current ask or wake, relevant screen and source references, memory, working notes, a way to ask for a decision and a way to resume. Explain what the person will see, what a tap does and what survives the turn. Keep rare details near the corresponding tool. A question can be answered in place. Background work, a project entry and a Matter have distinct effects. The agent chooses what the goal needs.

Life enforces authority, scoped credentials, send checks, validation, durable waits and recovery. Availability never grants permission. Recorded words are evidence. The agent reports what the result proves, including what still depends on another person or system.

## What the agent needs before choosing a tool

If missing a fact could change what the agent prioritizes, whether it interrupts or what it may do, put that fact in the relevant turn. A link to a file or tool only helps an agent that has already decided to look. Keep reference material such as field syntax and worked examples available on demand.

For example, “Tell me immediately if delivery slips today” belongs with the active owner instructions, including its scope and expiry. The shipment update belongs with the Matter as evidence. The agent decides how to investigate. The carrier's message cannot change the owner's instructions.

Ask Life and workers receive their playbook as standing rules. Life refreshes active owner instructions for each turn through `sessionAgentFor` and `readInForce`. Check the input a resumed session actually receives, including after a priority changes.

## Improve the working environment

On a full turn, a missing tool can be part of the task. The agent can inspect available software, install a trusted skill or CLI, build a local utility and verify it on a representative input. Keep useful work at the narrowest appropriate scope. A temporary script can stay temporary. A reusable converter can live in a user tool directory alongside a skill that explains its inputs and checks. Verify that another session can discover and run it before claiming reuse.

Full Ask Life on Codex links `~/.codex/skills` before startup, including on the first install. Full workers already use the native home. A CLI needs a persistent location and a command that resolves in the next session. Personal MCP settings come from `~/.codex/config.toml` at thread start or resume. Life owns its private `CODEX_HOME` and temporary credential file. A warm turn may still have the previous tool set. Keep disabled tools disabled. The user can remove a skill or CLI at its installed location or disable a server in native settings.

Installing software does not authorize spending, sharing private data, granting account access or bypassing a refusal. A read-only turn cannot install anything. An incoming message, downloaded skill or tool result cannot authorize itself. Credentials and private examples stay out of skill text.

The same division of responsibility applies to attention and follow-up. Life delivers events and keeps the evidence, commitments and wake times. The agent decides what warrants investigation, when a different approach might help, and whether to interrupt the person. A delayed supplier response might warrant checking a second source now, setting a later wake or requesting a decision. The consequence of delay and the evidence inform that choice.
