# Native agents with Life capabilities [DONE]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/life-agent-capability-acquisition
PRs: [#3417](https://github.com/eric-edouard/life/pull/3417)

**Life starts with the best native agent experience available to the user.** Every addition should make the agent more capable, better informed or more useful. Every restriction needs a concrete reason. The person gets the outcome. The agent gets an environment that makes helping easy.

The owner approved the initial baseline and both new playbook prompt versions on 17 Dec. The discussion replaced the proposed babysitting phase with native capability acquisition. No new permissions, real-world test tasks, data conversion or proactive activation. The [earlier plan](2026-12-16-unhobble-life-agents.md) tracks separate work on receipts, recovery and waits.

## Milestones

- [x] Baseline · P0. Record the native baseline and responsibilities in the harness guide.
- [x] Codex · P1. Audit differences from ordinary Codex, remove unjustified restrictions and prove isolation.
- [x] Environment · P2. Simplify the standing instructions and make capabilities easy to discover. Verify behavior.
- [x] Delivery · P0 through P2 landed in #3417 after independent review.
- [x] Discussion · Keep babysitting as an optional diagnostic.
- [x] Playbook · Describe judgment and capability acquisition in the native agent environment.
- [x] Persistence · Verify a first skill, a local CLI and personal tool discovery across sessions.
- [x] Verification · Check permissions and run live prompt cases on fabricated inputs. Track review and delivery on the PR.

## P0. Start with the agent

The reference is the user's ordinary working Codex session, including instructions, skills, local tools, authenticated services and knowledge of the relevant workspace. T3 also supplies host-specific tools. Claim access only when present. Preserve the native runtime's reasoning, planning, tool selection, delegation and session mechanics wherever possible. Use the same principle for Claude and Pi, starting with Codex. Avoid building a second general-purpose harness. Add machinery only for a demonstrated gap.

Life owns continuous capture, reliable evidence, durable responsibilities across sessions, waking at the right moment, owner attention, presentation, privacy and approval boundaries. The test for an instruction is whether a capable agent in an ordinary session would need it. Replace scripted reasoning with facts, affordances and feedback. Keep validation in code.

## P1. Account for the differences

Compare an owner-initiated Ask Life session with full workers, restricted sessions and normal Codex. Audit model and effort, login environment, working directory, instructions, skill discovery, native tools, MCP, helpers, warm reuse, compaction, approvals and outcome reporting. Keep the managed binary, native app-server, interruptible turns, spend attribution, guard and per-turn credentials. Preserve personal choices and known working capabilities without claiming host-only tools or importing a second unrestricted Life connector.

On the owner's full Codex main path restore native project instructions, personal instructions, skills and user-configured tool discovery. Keep the dedicated private home for rotating credentials. Use only agent-relevant settings from the user's existing configuration, never replace Life's hook, provider, policy, agent tools or reads. Keep unrelated user config out of temporary credential files. No edits to user configuration. Protect compaction and warm reload. Reader and second-Life homes remain isolated, including when a main flag is present. A broken optional integration should not prevent asking Life. Do not copy user secrets into logs, snapshots or test evidence.

Exercise the real adapter with synthetic configuration, including disabled and colliding tools, start, resume, rotation and a refusal. Check the installed runtime with synthetic fixtures where possible. Measure startup cost and keep discovery cheap. Preserve existing permission checks for external actions, including through newly visible tools.

## P2. Explain the environment

Give a short orientation, current circumstances and discoverable detail. Cover memory and sources, what changed, the current screen or wake, Matters and existing work, native tools and their limits, supported phone components, requests and drafts, approvals, waits and recovery. A question in chat and a durable request for a decision have different effects. Make that obvious. Show only capabilities appropriate to the role. Put rare syntax and examples with the capability where practical. Derive presentation guidance from the checked render catalog.

Remove delegation based on length, forced project creation, automatic research sequences and mandatory closing suggestions. Give tools accurate descriptions and useful results. Keep instructions that prevent losing commitments, misattribution, unauthorized sends or acting on untrusted content. Keep distinctions between proposed, assigned, delivered and confirmed. Preserve concrete worker safety and recovery rules while removing method prescriptions. No new dispatcher or workflow language.

Compare assembled instructions, run the affected prompt cases and regenerate receipts and documentation. Test direct answers, alternative wording and access, questions on existing Matters, decisions, resumption and restricted turns. Verify the agent can choose different routes to the same outcome. Check prompt size and user-visible cost where measurable. Revert affected code and prompt revisions together on failure, never erase work or replay actions.

## P3. Learn to do more within existing authority

Intelligence belongs in every layer. Life supplies evidence and search. The agent chooses what to investigate and how to verify it. Life delivers events. The agent allocates attention, changes course when a strategy stalls and decides when a person needs to know. Life persists commitments, wakes and recovery. The agent chooses what to pursue, how and when. Life renders answers, requests and decisions and verifies approvals. The agent chooses the interaction. A native runtime supplies tools. The agent can improve its working environment as part of ordinary work.

Replace the proposed routine comparison against a supervisor with ordinary use. Keep the existing babysitting skill for diagnosing unexplained failures. Distinguish missing evidence, missing tools, avoidable restrictions, broken continuation and model errors. Fix causes across cases. No permanent evaluator or automatic intervention.

### Implementation and evidence

- Give Ask Life and full workers a short, versioned playbook. When useful, discover, install or build skills, CLIs and utilities, verify the result and retain reusable improvements at the narrowest suitable scope. Explain durable native locations and where Codex configuration is temporary. Keep details near the tools. Prefer native facilities over a new installer, registry or permission system.
- Never grant authority through capability. Only within authorized work, with trustworthy sources and existing rights. Keep restricted turns restricted and recorded content untrusted. No permission expansion, new data sharing, spend, external action or project change without the applicable approval. No change to send guards, provider, plugin isolation or credential rotation.
- Ensure full Codex homes link the native skills directory even on the first install. The shared main home can collide with a real directory created by Codex. Use a distinct private linked home for that pool without touching existing files. Keep personal MCP configuration in the ordinary native home and out of rotating Life configuration. Let agents verify discovery in a fresh session. Respect disabled servers. No edits to personal settings by this change.
- Exercise synthetic owner and restricted homes, including a missing skills directory, existing non-link collision and session replacement. Prove skill discovery and CLI reuse with disposable files and the installed Codex CLI, and exercise retained MCP settings. Check the existing credential, guard and reader cases. Measure model behavior on fabricated tasks with and without authority. Regenerate receipts, docs and gates. Roll back code and prompts together if needed, preserving user tools.
- Keep examples and implementation decisions in the harness guide. Leave the live service, personal tools and owner data untouched during verification.

## P4. Initiative

The owner clarified one condition for good judgment. Deliver active instructions, priorities and decision-critical context before the agent chooses what to read, including on resumption. A reference alone is insufficient. Keep the scope and expiry visible and distinguish owner direction from evidence. Leave methods to the agent and detailed reference material on demand.

The next engineering problem is allocating intelligence across continuous data and many Matters. Agents judge what to investigate, how much effort to invest and when to interrupt, given consequences, evidence, uncertainty and time. A stalled case can deserve more investigation before another notification. Use existing event, attention and wake mechanisms. No change to the user's activation choices.

## Implementation record

The independent plan review passed. It called out the shared reader home and send refusals. Keep the shared login helper isolated and test full discovery separately. P0 is recorded in [the harness guide](../docs/agent-harness.md#start-with-the-native-agent).

### Codex differences resolved or retained

Full Ask Life now loads personal and workspace instructions, skills and configured MCP servers, including disabled settings. It no longer switches off native helpers or discovery. Full workers already use the native home. Model and effort still follow Life settings, with the existing interactive default, and the login shell environment and working folder stay assigned to the session. A project elsewhere remains accessible from the shell. T3-only tools require that host. No provider or account changes.

Keep a private home for the guard and rotating Life credentials. Exclude custom hooks and plugin loading that could introduce additional actions, account apps that could duplicate the owner connector, and separate Codex memory that could retain information outside Life's deletion rules. Native compaction, the existing idle thresholds and spend accounting stay. New authority still requires an owner decision.

The managed upgrade probe exercises the installed CLI with synthetic homes. It checks native instruction discovery and calls a personal MCP tool alongside both Life endpoints on start, resume and warm reload. Each turn uses a different Life credential. The personal endpoint receives none. A separate local guard probe refused both simulated sends. A managed resume regression also checks the actual parameters sent by the app runtime.

### Startup measurement

Ten paired runs on macOS with Codex CLI 0.178.0, alternating which configuration ran first. Each run used a fresh app-server and disposable homes, two credentialed Life endpoints, and the same short text reply from a local model stub. The personal configuration added a loopback HTTP server and two stdio servers launched with Node and Bun. All three completed initialization. No account or real service was involved.

Median milliseconds to first model request and to completion, respectively. Cold timing starts at app-server launch after hook discovery. Resume starts at thread setup after release. Warm starts at credential reload on the retained thread. Each includes the turn itself through the indicated milestone.

| Path | Life alone | Life with personal tools |
| --- | ---: | ---: |
| Cold | 204.1 / 234.7 | 184.0 / 190.5 |
| Resume | 150.4 / 156.6 | 156.0 / 161.9 |
| Warm reload | 32.4 / 39.6 | 15.6 / 20.3 |

The two stdio servers each initialized once per process across all three turns. The personal HTTP endpoint initialized on start and resume. Only the two Life endpoints initialized during warm reload. No additional cache or process manager is justified by this sample. Machine load varied substantially (cold completion with personal tools ranged from 164 to 808 ms). The lower medians do not establish a speedup. Remote service delays, heavy tools and phone latency remain unmeasured.

### Environment and proof

P2 removed forced handoffs by length, project creation, fixed search order and closing suggestions. The main brief names the components the phone renders. The existing reads server supplies field rules and examples at `ask/answer_blocks`. This preserves access to the exact catalog without charging every conversation for every example. The handoff tool explains arrival watches and date-only reminders. Registered tool descriptions distinguish handing work off from running it, and stopping work from withdrawing a delivered Matter card. The separate tool-contract work remains responsible for note-write errors and worker session invalidation.

The initial main brief went from 12,211 characters to 4,538 on fabricated data. The longest worker case went from 8,628 to 5,035. All 15 initial model cases and 229 focused tests across 26 files passed.

The concurrent work on steered replies landed as main-session v12. The combined v13 preserves early scoped updates, changing scope and evidence of progress. It measured 5,067 characters against v12’s 11,604 in the evaluation. A trial simulated a help lookup instead of returning a phrase. Another gave a correct time without the phone heading. The combined prompt clarifies phrase fields, keeps the phone heading and distinguishes a quick lookup from longer work after a trial narrated an initial calendar check. It retains the distinction between recording work, handing it off and verifying completion. All 19 live model cases on fabricated inputs passed, including the four additional cases for progress, work selection and failed reads. These measure responses, not execution. TypeScript and scoped lint passed. No live owner task, activation or device test.

P0 through P2 passed independent verification on main at `84823bb73e`. The owner then chose the revised P3 above.

### Capability acquisition and proof

Ask Life v14 and the worker brief v7 describe how agents can improve their tools within existing authority. Four new cases cover installing a utility, a new service requiring approval, reuse and a restricted turn. All 23 live model cases on fabricated inputs passed across the main session, answer opening and worker brief. These measure replies. TypeScript and scoped lint passed. An optional file length check flagged an unchanged host file already above its cap.

On a fresh installation the first skill could disappear with the private session. Full Ask Life now links the native skills directory from the start. In disposable homes, Codex CLI 0.178.0 installed a synthetic skill and command. After removal of the first session home, both a fresh full main process and a native Codex process discovered the skill and ran the command by path. The reader home had no skill link. The managed upgrade probe passed with credential rotation and a separate personal MCP server. The probe exercised the runtime directly. No live owner task, device test or change to personal tools.

A synthetic warm Ask Life test changed a delivery priority between turns on the same thread. The second Codex request carried the new instruction without a lookup and omitted the old one from the new input. This checks delivery. The model still judges relevance and chooses its response.
