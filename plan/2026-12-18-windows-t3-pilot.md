# Embedded T3 for the Windows pilot [READY]

Created: 2026-12-18
Branch: t3/windows-t3-pilot

## Milestones

- [ ] Bundle · Include the exact reviewed embedded server build in the Windows x64 pilot with pinned Windows Node and the runtime dependencies from the frozen source lock. Keep it private to Life. No runtime self-install or new account. Verify provenance and native architecture.
- [ ] Launch · Use the existing launcher with a Windows-private environment, the same desktop bootstrap and per-launch readiness challenge, and Windows job containment through exit. Preserve the command and tool authorization gates. Exercise refusal, readiness and actual child cleanup with synthetic accounts on Windows before calling it working.
- [x] Setup · Follow the existing provider sign-in and T3 design. Show working routes only, reuse installed managed credentials, keep optional setup independent of Ask Life, provide cancellation and retry, never claim a successful connection from a launcher alone. Offer only providers supported by the actual build.
- [ ] Handoff · Check the packaged version on Windows, preserve the original installer and state. Share an unsigned manual-update pilot through a new expiring link. Keep official release, signing and automatic update approval separate.

Use the current reviewed main pin. Include no machine-specific state or account tokens. Do not mix in unreviewed parallel branches, change approval rules or lower provider isolation to make sign-in work. Keep synthetic runner work secret-free. Check installed child and gateway behavior separately from a real account turn. Make residual account limitations explicit.

Windows must use Life's managed Codex account rather than selecting a personal CLI login. Exercise the installed preparation with separate synthetic managed and personal accounts, missing managed auth, packaged tool shim and allow/deny guard hooks, including refusal on missing hooks. Preserve the private home and block unverified agent routes if those checks fail. Keep onboarding and sign-in independent.

## Setup delivery

Ship provider setup separately from agent enablement. The Windows pilot accepted a program on PATH with no
native Claude Code at the expected location. Require the native executable and an actual Claude status response.
Use one private login folder for status, sign-in and memory. Preserve retry, cancellation and a route to pairing
after sign-in fails. The pilot installer includes an experimental T3 bundle, separately tested on Windows.
Do not claim an authenticated user turn from synthetic tests.

Track Windows local transcription separately. The current host has no local speech service launcher on Windows.
PostHog onboarding diagnostics are deferred. Keep both reporting choices opt-in and never collect login output.

## Reusable Windows launcher

The pilot's standalone server passed a synthetic Windows readiness challenge and process cleanup check.
Keep the launch code and PowerShell guard checks. The hand-assembled server folder is excluded from the build.
The next installer needs a reproducible Windows bundle from the current pin, with verified native dependencies.
Before enabling agents, verify the installed hooks, a managed turn and restart on Windows. The earlier probe
does not establish any of those results. Keep provider instances and tool bridges empty in the meantime.
