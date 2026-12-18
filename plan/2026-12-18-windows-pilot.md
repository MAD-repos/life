# Windows pilot installation [DONE]

Created: 2026-12-18
Updated: 2026-12-18
Branch: t3/windows-first-pilot

Deliver a Windows x64 installer quickly with a usable path from first boot to the iPhone. Use the existing Velopack builder and Windows runner. Keep the approved release boundary, installation checks, loopback-only setup and separate personal credentials. Do not silently publish an unsigned local build as a public release. The pilot package must be clearly identified and checksummed.

## Milestones

- [x] Build · Run the clean Windows diagnostic and produce a local installer from the approved snapshot. Verify package contents, correct CPU architecture, feed, launcher and runtime files.
- [x] Setup · Reuse the Mac desktop OAuth client validation for Windows, never include user tokens. Preserve pairing after backup acknowledgement. Enable the existing encrypted phone link using the pinned Windows native dependency where verified, keeping the reachable HTTPS fallback when unavailable. Never create pairing state on passive reads. Refuse disabled connectors, invalid origins and unauthenticated requests. Test each boundary, the installed exe and phone link generation on Windows where possible.
- [x] Delivery · Audit unsupported sources and permissions, explain recovery and update paths, and separate local package checks, Windows runner results and interactive pilot acceptance. Verify future updates against the actual Windows feed before claiming availability.

Ship the installable pilot first. Do not block on Ask Life, Mac-only integrations or other updates. Keep normal public release approval and provenance intact.

Review correction: require a bounded installed supervisor launch, authenticated setup read, explicit phone-link creation and a real gateway bind or synthetic pairing handshake on Windows before claiming automatic pairing. Match evidence to exact artifacts and distinguish local cross-builds. Project only Desktop OAuth fields, reject mixed credential documents, test nested tokens and keep diagnostics free of real credentials.

## Outcome

Produced an unsigned, manual-update pilot from the approved snapshot with selected Windows fixes. Verified the installer embeds the expected package, including the x64 native module, Google registration and bundled tools. The portable copy contains matching application binaries. The later source changes add recovery for revoked Google grants and interrupted setup, plus stricter connector validation.

TypeScript passed. The focused Windows, packaging, relay and boundary checks passed locally. A separate main build passed the Windows installation and managed Codex diagnostic. The extended runner check here covers the installed supervisor and gateway after merge. Pairing with a physical phone, Windows signing and a live Windows update feed remain unverified.
