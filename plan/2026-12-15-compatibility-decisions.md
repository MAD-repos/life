# Pre-release compatibility decisions [DONE]

Created: 2026-12-15
Updated: 2026-12-15
Branch: docs/pre-release-contract, then docs/connector-setting-status

Keep one current design across fresh and converted installations. A report of lost historical behavior should lead to a check of current needs before anyone commissions a fix. The owner still decides what data may be migrated or discarded.

## Milestones

- [x] Scope · D01. The activation plan specifies a clean replacement. The root guidance omits the development phase and the store rules prescribe permanent migration steps.
- [x] Guidance · D02. Aligned project and storage instructions. Shared engineering guidance now carries applicable commitments into review and recovery without imposing pre-release assumptions on other projects.
- [x] Verification · D03. Checked the instructions against three cases. An obsolete record alone warrants no runtime support. A live obligation needs a verified destination. A supported client remains covered by its project's commitments. The instruction path tests and shared instruction fixtures passed.

This changes engineering guidance only. Keep runtime, live data and approvals unchanged. Revert the affected instructions if they weaken a supported contract or recovery.

## Clarification

The existing connector reader describes current behavior. Its retirement must preserve an explicit off choice because omitting the setting turns the connector on. Keep that distinction in the [settings reference](../docs/operations.md#settings).
