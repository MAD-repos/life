# What should a personal assistant remember and do? [DRAFTING]

Created: 2026-12-15
Updated: 2026-12-15
Branch: t3/life-agent-harness-plan
Thread: 997af367-0b09-4340-affd-6058688c9f78
Worktree: t3-894e8a9c-7882db71afb90fc9
PRs: None

Parked for a future design discussion. The [technical investigation](2026-12-15-agent-harness.md) can proceed independently. This draft authorizes no research runs, delegation, implementation or activation.

## Objective

Design an assistant someone can trust with a responsibility for months and still enjoy asking a two-second question. Imagine the models getting much better. What should the product still provide?

## Milestones

- [ ] Experience · Describe what someone can confidently leave to Life, what they still control and what trust looks like after a mistake.
- [ ] Situations · Write 15 to 20 representative situations before scoring solutions.
- [ ] Alternatives · Design at least three credible architectures from the same brief.
- [ ] Critique · Challenge each component and compare the alternatives on the same situations.
- [ ] Recommendation · Explain one coherent design, its compromises and the strongest objection to it.
- [ ] Comparison · Compare with the owner's independently developed idea and revisit disagreements.

## How to approach it

1. Start with the owner's prior decisions, actual uses and the [product map](../scripts/gen/product-view/domains.json). Ask what Life should understand without prompting, when it should challenge a decision, how a correction changes future behavior and when silence is preferable. Keep private examples outside this repository.
2. Include a passing question, a complicated email, a spoken intention, a promise due next week, a months-long negotiation, an opportunity, a change of mind, a mistaken inference and three quiet days. For each describe what Life should know, seek, do, remember, communicate and leave alone. Include the consequence of being wrong.
3. Give a persistent general assistant, several responsibility-specific agents and one assistant with durable commitments and temporary sessions equally serious treatment. Allow a different design to win. Explain how each learns preferences, handles conflicting evidence and recovers if all session history disappears.
4. Compare answer quality, continuity, initiative, latency, adaptability, trust, privacy, attention, consumption, simplicity and resilience to better models. For every layer name the failure it prevents and what would justify retiring it. Reject a design that loses a commitment or invents permission even if it wins on speed.
5. Present a day in the app, a diagram of who remembers and acts, a worked failure and recovery, open choices, and what to keep, remove or rethink. Distinguish observed limits from hypotheses.
6. Preserve independent proposals until comparison. The owner has already described the technical tension, so record that influence. If independent model perspectives would resolve a real disagreement, propose a shared neutral brief, cost and number of reviewers first. No model panel by default.

The output is a product recommendation. Decide separately whether any part deserves engineering work.
