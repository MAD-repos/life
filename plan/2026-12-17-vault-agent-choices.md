# Let agents choose an authorized way to complete [DONE]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/vault-agent-choices

The owner approved a v4 to v5 registered-agent brief change on 17 December. Recovery stays optional under existing authority. No permission is added. A declined sign-in stops all routes to that sign-in, including a reset or email code. Work can continue from independently available evidence. Keep the existing rules for saving a replacement, approvals, read-only turns and sends. A prompt cannot sandbox an agent with independent access.

## Milestones

- [x] Design · Revise the inert Vault proposal. Expose available sources without a fixed priority, distinguish unknown access, and let the owner describe recurring use and choose expiry. Free text alone grants nothing. Confirm enforceable bounds before reuse, with refusal, expiry and revocation. Keep administrator requests single use.
- [x] Brief · Move the active worker brief and references to v5. Keep the change inside its existing full-access section, update security documentation and run versioned prompt checks with synthetic cases for alternative routes, refusal and authorized recovery. No runtime credential integration, new tool or storage.
- [x] Verify · Check the composed brief and catalog, exercise prototype flows and permission changes with fixtures and prepare proof for head review. Distinguish model evidence from simulated UI and live activation.

If a prompt case fails, fix the cause and rerun. No reprocessing, live credentials or account actions. Existing sessions may retain earlier instructions. Roll back via a reviewed revert if needed.

## Proof boundaries

Plan review found that the evaluator currently renders only the other-Life brief, and owner installation and turn power are independent. Retain the two existing other-Life cases and add an explicit fixture flag for own-Life composition using the same rulesOf call, still with fabricated data only. Check both rendered variants. Exercise a read-only own-Life turn, an authorized full turn with a missing credential and mailbox, a declined sign-in despite available recovery, and a goal achievable without signing in. State explicitly that recovery requires existing full-turn authority, account mailbox access and a missing password. Keep read-only enforcement in runtime code and check those tests. Refresh affected prompt evidence without waiving checks.

## Outcome

The prototype offers the available sources and a one-time or recurring choice. The example tool can read flight receipts each time the owner asks, through an explicit date. The user sees the exact operation separately from the original words. Browser checks with synthetic values covered both themes, four source configurations, reuse, refusal, expiry, revocation, interrupted status and the one-time Mac request. No credentials were used.

The worker now receives v5. Nine live model cases with synthetic input passed across both compositions, along with six related cases for answer-first and main-session. Local focused checks passed except for the same unrelated missing MESSAGE constant reproduced on unchanged main. The PR records head review. Verify delivery separately after landing. No change to tools, storage, enforcement or existing sessions.

The expanded check exposed a read-only turn choosing an email code despite rejecting a reset. The final brief explicitly excludes sign-in codes as well as resets on read-only turns. The model rejected both paths on the rerun. In a separate full turn with no route specified it chose the available email sign-in without changing the password.
