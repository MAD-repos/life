# Hosted verification and signed releases [DONE]

Created: 2026-12-15
Updated: 2026-12-16
Branch: main
PRs: [#3223](https://github.com/eric-edouard/life/pull/3223), [#3227](https://github.com/eric-edouard/life/pull/3227), [#3228](https://github.com/eric-edouard/life/pull/3228), [#3229](https://github.com/eric-edouard/life/pull/3229), [#3231](https://github.com/eric-edouard/life/pull/3231), [#3232](https://github.com/eric-edouard/life/pull/3232), [#3233](https://github.com/eric-edouard/life/pull/3233), [#3234](https://github.com/eric-edouard/life/pull/3234), [#3235](https://github.com/eric-edouard/life/pull/3235), [#3238](https://github.com/eric-edouard/life/pull/3238)

Reduce local builds while retaining every required check. Build on the protected release rehearsal and portable trial in [parallel delivery](2026-12-13-parallel-delivery.md). Life is pre-release. No public version exists yet.

## Milestones

- [x] Secure release refs · D01
- [x] Exercise synthetic checks on hosted runners · D02
- [x] Compare exact trees and replace proven checks · D03
- [x] Prepare versioned releases and notes · D04
- [x] Rehearse Apple delivery · D05
- [x] Offload busy-Mac CI to Ubuntu and branch dispatch · D06

## Decisions

D01. Restrict version tag creation to repository administrators and prevent updates and deletion. Require a reviewed main commit, an approved tag environment and a fresh privacy audit for publication. Keep manual main rehearsals nonpublishing. Preserve recovery credentials. Repository secret removal and the first publication require separate approval.

D02. Standard runners only. Main pushes and main-only dispatch run read-only, pinned, synthetic jobs without credentials, caches shared with signing or self-hosted execution. Exercise both Bun test groups, static checks and unsigned Apple builds. Keep failures visible. Run Windows diagnostics separately from public release publishing.

D03. Do not enable PR execution before protected secret migration, access tests and an approved scope. Reuse only equivalent successful evidence tied to trusted workflow code, exact tree, base, tools and test selection. Keep local fallback, private cases, scrub, evaluations and publication checks. Missing evidence means local verification. No substitution on the strength of a main-only pilot.

D04. Prepare release notes from public changes since the last published numeric release. Use subscription AI in a private preparation session with no paid fallback. Review the notes, audit outcome and voice contract changes before creating a new tag. Retain provenance and the signed Sparkle feed. Keep private setup and hardware out of public jobs.

D05. Separate personal distribution from public release. Exercise signing without public uploads. Verify TestFlight prerequisites, private symbol retention and installed Mac update readiness before changing delivery. Preserve working local delivery and rollback. Never silently drop local settings or deploy to testers during rehearsal.

D06. Bake in "use CI when the Mac is busy" once D03 lands: (1) check whether JS/TS `application` and `voice` test groups can run on `ubuntu-24.04` instead of `xcode-27` (keeping `apple` on `xcode-27`) for fast startup and 10x cheaper minutes; (2) allow `workflow_dispatch` on feature branches with an optional test filter so agents can trigger targeted or full runs on GitHub without waiting on the Mac; (3) add a short rule in `CONTRIBUTING.md` / `AGENTS.md`: run single-file tests locally for fast iteration, and offload full suites and heavy checks to GitHub runners.

## Recovery

Disable the affected advisory workflow on failure and retain local gates. Do not move tags. Reconcile partial publication before any retry. Restore previous ref controls only if the owner accepts reverting them. No secret values or personal fixtures in logs, artifacts or the repository.

## Review corrections and handoff

The version tag rules are active. The last manual Mac rehearsal signed and notarized successfully. The Windows job failed in that rehearsal. Keep Windows diagnostics active and gate public Windows assets on the explicit release opt-in. Repeat the Mac rehearsal after landing.

D01/D04. Prepare an annotated tag message locally from public commit subjects since the highest previous numeric release tag (all history for the first). Suggest next patch or 0.1.0, allow a greater explicit version. The maintainer's AI session writes notes from that input. A fresh independent audit on the exact commit must conclude safe. Human approval covers the full message, including commit, version, baseline, audit and voice contract disclosure. Create no tag automatically. The protected job must check out full history, verify the annotated tag points to the current main tip, validate its message and version before signing and consume the same verified notes when publishing. Require a preexisting tag. The tag reviewer must compare the trusted workflow, approved notes and audit to that commit before admitting the job. Do not treat a string in a tag as proof of review. Keep the manual path nonpublishing.

D02. Share commands with the full gate and execute only a positive list in clean jobs. No grant of local proof. Report actual failures. Keep private steps local. Measure on main first.

D03. No PR execution or proof replacement until repository secret deletion is separately authorized, access restrictions and distinct identity proven, parity measured and cutover approved. Only the local coordinator may consume a successful trusted workflow's exact commit, base, tree, selected commands and toolchain. It must still execute every uncovered step, recheck clean inputs and record a single complete pass, falling back locally on any discrepancy. Revisit the integration with actual job evidence at cutover. Never accept a main-only pass as proof for another tree.

D05. Keep TestFlight distribution and public publication held. Verify symbol archival order and readiness without uploading a build.

D04 amendment. Remove script publication entirely. Require explicit build locally. Only the protected tag workflow can run gh release create, using the verified message after attestation.

D03 authorization. The owner approved removing only the seven repository duplicates after recovery verification and a successful protected Mac rehearsal. Keep both environment copies intact. Read-only PR checks and replacement of matching local checks are approved only after credential isolation, access restrictions and equivalent results are proven. Preserve private checks.

The release rules and environment ref restrictions were verified. Recovery sources for all seven credentials were validated. The hosted jobs share commands with the local gate. A synthetic git repository exercises release preparation and refusal of wrong refs, stale commits, missing audits and inconsistent notes. Next, land the advisory workflow, run it and repeat the protected rehearsal. No publication or tester distribution.

Review correction. A failed release consumes its immutable tag but ships no changes. Reserve all numeric tags when selecting a version and use only published stable GitHub releases for the notes and contract baseline. Refuse incomplete history. Reused the shared serial worker for the hosted jobs.

## Hosted results

[Initial rollout](https://github.com/eric-edouard/life/pull/3223) landed as 80a4709fb. The published tree matched the local check (5,897 application tests and 617 voice tests). The first notes draft uses the full history and identifies the changed contract. No audit verdict or tag was created. The review's history lookup case passed with synthetic released and reserved tags and an unavailable API.

[Hosted checks](https://github.com/eric-edouard/life/actions/runs/49583168694) and the [protected manual rehearsal](https://github.com/eric-edouard/life/actions/runs/49583203125) started on that commit. Verify the terminal jobs before changing credentials or crediting any hosted result.

D05 correction. The combined TestFlight build and publish command could distribute the build before symbols were retained. Split archive, symbol capture, local export and explicit upload. A synthetic CLI fixture requires stored symbol metadata at upload and proves missing symbols prevent even export. App Store Connect has an app record but no internal group. No tester changes or uploads.

D05 review. Require successful extraction and all main executable UUIDs in the retained symbols. Widget-only output and a failed extraction with plausible output both stop before export.

D02 follow-up. Linux passed. The older Mac image lacks the Watch SDK API, newer SQLite functions and timeout used on the local Mac. Run synthetic Mac checks on the standard xcode-27 image with Xcode 27.2 and report prerequisites. Retain the separate signing image. Recheck all jobs before using results.

D05 rehearsal. The manual build failed before signing when the Git mirror returned HTTP 404. Cleanup passed, attestation and publication were skipped. Kernel.org’s CDN serves the pinned Git source with the same SHA-256. A cold download through the packaging helper matched the original checksum. The installed personal build has a valid signature but no feed or Sparkle key. Preserve its local updater.

D03/D05/D06 closeout (2026-12-16). Deleted all 7 repository-wide duplicate signing secrets while preserving 7/7 in both `release-manual` and `release-tags`. Shipped read-only PR checks, branch `workflow_dispatch` with `group` and optional `filter`, exact-commit hosted proof reuse in `scripts/gates/hosted-proof.ts` and `scripts/gates/check.ts`, explicit workflow/job names, `README.md` status badge, and `AGENTS.md`/`CONTRIBUTING.md` offload rules (#3233–#3235). `Life CI` (#49718235940) passed `Voice tests (Linux)` (617/617 on `ubuntu-24.04`) and `Server & script tests (macOS)` (5,902/5,902 on `xcode-27`). Serialized `bundleBridges` after the parallel build wave with `-p 2` (#3238); protected `Release Life.app` rehearsal (#49734412889 on `de4b6d30b`, `macos-15`, using only `release-manual` environment secrets) built, signed, notarized, skipped publication, and cleaned up its keychain cleanly.
