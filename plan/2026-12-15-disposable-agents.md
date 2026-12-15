# One assistant, disposable agents and durable Matters [DRAFTING]

Created: 2026-12-15
Updated: 2026-12-15
Branch: t3/life-agent-harness-plan
Thread: 997af367-0b09-4340-affd-6058688c9f78
Worktree: t3-894e8a9c-7882db71afb90fc9
PRs: None

This preserves the independent proposal made before the owner's alternative. It builds on the [harness investigation](2026-12-15-agent-harness.md). The [product design exercise](2026-12-15-personal-assistant-design.md) remains parked. No implementation, trial, activation, storage change or scheduled work is authorized here.

## Milestones

- [x] Proposal · Describe the architecture and its most important tradeoffs independently.
- [ ] Challenge · Decide which parts earn their cost after comparing alternatives.

## Design bet

Use one kind of capable general-purpose agent in many contexts. The assistant's understanding survives across models and sessions. An agent can disappear after any turn. A better model should be able to take over the next turn without a redesign.

The owner experiences one conversation, decisions that need an answer and verified results. The number of workers, assignments and sessions stays an implementation detail.

## Four responsibilities

**Memory** keeps the original evidence, people, relationships, projects, goals, corrections, observations and decisions. Preserve the existing capture and filtering pipeline. Give sessions references and general-purpose search and reading tools so they can retrieve relevant originals and follow unexpected connections. Avoid injecting a whole life into a prompt.

**Discovery** supplies two things the owner ordinarily supplies in a direct request. It selects a subject and a reason to spend effort now. Consider a coherent conversation, call or email exchange alongside relevant obligations and standing instructions. Look for commitments made in either direction, changed circumstances, resolutions and opportunities. Reuse existing processing. A new message need not start an agent.

Continuous discovery can miss silence. Use durable timers for promises. Separately, consider bounded reflection on changed areas and unresolved patterns when there is a reason. Several conversations might reveal a recurring problem. A stalled project may deserve attention. The value of this additional work remains unproven. It must earn its cost and its right to interrupt.

**Matters** hold working memory for outcomes. One Matter can span years, people, channels, decisions and several outstanding commitments. Preserve three things together in the experience of reading one.

1. A current understanding that changes as circumstances change.
2. Every outstanding responsibility, with who owes what, when to look again, what would resolve it and whether it has been superseded.
3. Evidence and history sufficient to question the current interpretation, including why alternatives were rejected.

For a deposit return, the goal is receiving the money. The landlord promised payment this week. The owner asked Life to follow up on Friday and decided against escalating earlier. A payment, a reply or Friday can change what to do. The lease, exchange, instructions and payment record are accessible independently. The promise to pay is insufficient proof of receipt.

**Agents** supply judgment. Think of one logical worker per active Matter, served by replaceable sessions. Waiting spends no agent turns. A session receives the current understanding, the reason for waking, applicable preferences, authority and access to evidence. It can investigate, act within permission, propose a draft or leave things alone. Preserve material findings and commitments for its successor. Reuse a warm session while useful. Separate work for concurrency, independent judgment, permissions or long operations that would otherwise block conversation. Avoid compulsory handoffs, topic-specific personalities and scripted research sequences.

## Ask Life can start anywhere

A question may bypass discovery entirely. Give the conversational model the capability and freedom of a strong general session with Life access. Let it handle difficult work directly.

- “What's happening with the deposit?” Answer with evidence. Leave existing drafts intact.
- “Can you check whether they paid?” Investigate and report what is known.
- “Keep following this until I get it back.” Accept responsibility once the follow-up is durably recorded.
- “I'll handle it myself.” Relinquish control and stop pending autonomous work.

The same words should retain their meaning across screens and worker states.

## Intent, reliability and cost

A discussion about switching suppliers is evidence. Dissatisfaction is an inference. An expressed wish to switch is an intention. A request to compare suppliers delegates a responsibility. Each can inform judgment. Only actual permission authorizes consequential action. Preserve the owner's corrections and standing instructions with their scope.

Use software to preserve promised checks, prevent duplicate execution, enforce takeover, dismissal, privacy and exact-send approval, and distinguish attempts from verified outcomes. Let the model judge relevance and decide how to investigate. Work can become unnecessary before the due date.

Decide independently what to remember, what merits reasoning and what warrants an interruption. Measure memory and discovery, requested work, unsolicited effort, external actions and verified results separately. Enforce real spending limits outside the prompt. Preserve requests-only while evaluating this proposal.

## What would change

Keep ingestion, memory, evidence, approvals and reliable timing. Strengthen Matters as the durable account of unfinished business. Challenge permanent identities and dependence on sessions. Reduce assignments toward temporary execution and coordination only when their existing waits can safely survive. Remove worker-dependent conversation routing and obligatory delegation. Consider cross-Matter reflection only if it finds important misses.

The toughest test is losing all conversation history overnight. Can a fresh agent recover the goal, the next promise, a change of mind and the reason an attractive option was rejected? If a session carries indispensable judgment, identify what was lost before discarding it.

Design references include [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/), [Effective context engineering](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) and [Effective harnesses for long-running agents](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents). Their principles inform this design. Its effectiveness in Life remains an open question.
