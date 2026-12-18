# Windows pilot with local model choice [IMPLEMENTING]

Created: 2026-12-18
Branch: t3/windows-pilot-engines

## Milestones

- [ ] Codex · Reproduce the installed update failure. Identify the failing stage with safe fixed diagnostics and test recovery without changing signature, integrity, identity or login checks.
- [ ] Runtime · Package the current pinned embedded T3 for Windows x64, with matching native dependencies. Check the installed helper, authenticated bootstrap, Job Object shutdown and tool bridge. Only Claude using Life's isolated login is a candidate for enabling. Keep all unproven agent routes closed. Test denial and allowed calls through installed hooks, including PowerShell, tool aliases, unknown wrappers and direct T3 MCP. Require an authorized real account turn and proven containment before enabling agents. Leave ordinary Claude Pro/Max sign-in and memory independent.
- [ ] Speech · Stage pinned Windows uv and the frozen Python service. Give the user a local model choice in Languages, showing required disk and progress with retry and skip. Reuse the current service, word times, speakers, language detection, HTTP contract and six-language routing. Separate recognition model identity from runtime. Start with Parakeet Ultra fp32 and standard TDT v3 fp32 on ONNX CPU, only offer tested choices. Compare against identical synthetic audio for word loss, timings, startup, memory and disk. Avoid known int8 omissions. Keep Mac MLX unchanged.
- [ ] Installer · Verify a separate unsigned pilot on Windows with synthetic data. Keep prior installer, pairing, credentials and recordings. Test the actual installer, standard user, failed/interrupted model setup, switch and restart offline, unauthorized calls, synthetic recording ingestion, recovery, Claude browser handoff, phone link and cleanup. Record real owner login, iPhone pairing, restart and an authorized Ask separately. Deliver privately by expiring HTTPS after checks, no public feed or signing.

## Integration and failure handling

Follow the existing [speech](2026-12-18-windows-local-speech.md) and [launcher](2026-12-18-windows-t3-pilot.md) checks. Provision only on explicit choice, under per-user storage with bounded subprocesses and a single writer. Pin versions and isolate weights by revision. Share unchanged speaker assets. Use a fixed allowlist, no user URLs or commands. Validate the candidate before atomic activation. Preserve the previous working choice on download or validation failure. Run local inference offline on authenticated loopback with supervised cleanup. Detect missing files and incomplete installs. Reconfigure the voice server on choice changes. Never infer cloud consent or silently fall back. Keep explicit cloud and off choices available, and preserve local-only on failure. No new telemetry, accounts or remote control. Use synthetic data, never expose keys, audio or raw login output. Keep release and permission controls unchanged.
