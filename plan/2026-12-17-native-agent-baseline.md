# Native agents with Life capabilities [PAUSED]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/life-agent-harness-value
PR: [#3417](https://github.com/eric-edouard/life/pull/3417)

**Life starts with the best native agent experience available to the user.** Every addition should make the agent more capable, better informed or more useful. Every restriction needs a concrete reason. The person gets the outcome. The agent gets an environment that makes helping easy.

The owner approved P0 through P2 including necessary prompt version changes. **Stop before P3 for discussion.** No babysitting, proactive activation, new permissions, data conversion or changes to the chosen provider. The [earlier plan](2026-12-16-unhobble-life-agents.md) tracks separate work on tool receipts, recovery and waits.

## Milestones

- [x] Baseline · P0. Record the native baseline and responsibilities in the harness guide.
- [x] Codex · P1. Audit differences from ordinary Codex, remove unjustified restrictions and prove isolation.
- [x] Environment · P2. Simplify the standing instructions and make capabilities easy to discover. Verify behavior.
- [ ] Delivery · Publish P0 through P2 after independent review and the release hold.
- [ ] Discussion · Stop before P3. Decide together how to evaluate real requests.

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

## P3. Real requests, pending discussion

Use the existing babysitting skill as the feedback loop. Proposed standard for discussion: judge the independently established outcome an excellent native agent would achieve, allow a better route, count every nudge, and separate missing information, absent capabilities, unnecessary constraints, failed continuation and model errors. Fix recurring causes. No new evaluation service. Do not change the skill or run this phase yet.

## P4. Initiative, outside this delivery

Once requested work is excellent, focus on understanding continuous personal data, discovering responsibilities and opportunities, coordinating many Matters, noticing a failing approach even when follow-ups run on time, and allocating effort by consequence. Distinguish the decisions to investigate, to invest more effort and to interrupt the person. A stalled support case can deserve a fresh investigation before it deserves another notification.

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

P0 through P2 are ready for publication review. The requested stop is before P3. Discuss the outcome standard and when to try it on real requests. Leave initiative and babysitting unchanged.
