# Accurate Life downloads [REVIEWING]

Created: 2026-12-13
Updated: 2026-12-13
Branch: fix/accurate-life-download
Thread: 95406a13-dbd4-4b79-9c05-58847cc196aa
Worktree: t3-a914f92a-3d1653d85ba5afc4

## Objective

Make the private phone update link show the latest published build and a usable install action, even after a verification download or a failed iOS install. Stop losing valid releases to the publisher's own DNS failure. No device tracking, phone changes, new permissions, public serving or system network changes.

## Current state

A completed HTTP transfer made the page say “Up to date” before iOS installed anything. The Mac's system resolver failed even though the same HTTPS status, manifest and IPA worked with the local Tailscale address. The phone now has the current signed build. Strict release path, one PR.

## Decisions

D01 · 2026-12-13 · Agent. In the standalone OTA server and its page show the latest available build, changes and Install. Replace the global installed field with download evidence only. Never infer phone state from shared requests. Keep transfer progress honest, avoid stale Install on failed refresh or absent build. Check links and callers, preserve latest for the publisher and event storage. Old open pages need a reload for the new wording. No new client heartbeat.

D02 · 2026-12-13 · Agent. Use the Mac's own Tailscale status for both the MagicDNS hostname and self IPv4 on publication checks only. Use curl with a per-command resolve entry, normal TLS hostname verification, no redirect, no proxy, bounded timeout and strict status checks. Keep normal HTTPS names in every phone URL. Check status build and commit, manifest URL and IPA HEAD size, including on recovery. Reject invalid inputs and errors, preserve staged rollback. Avoid global DNS changes and duplicate builds.

D03 · 2026-12-13 · Agent. Reproduce shared downloads and failed refresh in synthetic page tests. Exercise ordinary and failed publication checks, wrong content, rollback and the exact TLS routing arguments. Review then land via the normal release door with approval. Deploy only the standalone script using the existing service configuration, keeping the previous script and signed feed. Verify the real private HTTPS page and current signed build metadata through the same new checks without triggering a download or reinstall. Restore the prior script if unhealthy. No live test publication.

## Open questions

None.

## Milestones

- [x] M1 Trace the update report and review the plan · D01
- [x] M2 Repair publication and download status · D01 D02
- [ ] M3 Review and deliver the link fix · D03
- [ ] M4 Verify the live link independently · D03

## Review and amendments

Gemini 4 Neon reviewed D01–D03 at 5285b3804a08884a88391afdea5069ac67aef28ac8294a6ecc180e969a3b7ce5 against the report, callers, checks and live feed. Reshape with no source gaps. Manifest reads logged an install request and unrelated downloads could trigger phone claims.

D04 · 2026-12-13 · Agent. Keep the ordinary iOS manifest URL and events. Send X-Life-OTA-Probe: 1 only on verification reads of the same manifest, including recovery. The standalone server skips the asked event on this header. Install the updated server before probing. Check zero events and null progress on an idle fixture. Shared transfers never set phone status or disable Install. Only after a local tap show neutral transfer progress, ending on completion, cut, build change or timeout. Test the untapped page with shared requests and completed downloads. Restart only the OTA launch agent when installing or restoring the script and compare live events before and after verification. No phone or network settings change.

Gemini 4 Neon passed revision e4f71f234c840442bdde0d22ae115d9f6ab7e30598dca7317862515d450fb6cc. Checked D04 and its dependencies, caller scope, rollback order and service isolation. No objections or gaps. Verify header forwarding live.

## Outcome

A synthetic manifest read followed by a file transfer reproduced the old false installation. All 16 download tests passed, including a failed refresh, shared transfers, read-only publication probes and recovery. The live service remains unchanged until clearance.
