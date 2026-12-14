# Restrict Codex memory and voice calls [REVIEWING]

Created: 2026-12-14
Updated: 2026-12-14
Branch: t3/windows-codex-guard-key
PRs: #3171, #3176, #3177, #3179
Thread: mcp:launch:2c5e0a625ba817682e9d6bf02e088a12882f39df29efafc0cab401f331bb1fa2
Worktree: life-codex-zero-tools

## Goal

Keep the bundle and current provider selection. Close the catalog override found during local Codex preparation. Recorded text must never receive tools. No live data, model requests or release changes.

## Decisions

D01. Count every frame for exposure and instruction leaks, including non-generating warmups. Require explicit refusals in response to synthetic tool calls.
D02. For memory and voice only, read the selected executable's offline catalog in a disposable home with no login. Use the exact model, preserve its model metadata, strip tool capabilities and explicitly disable user input. Write a private per-call catalog in the temporary workspace, use the same path construction for compatibility tests and real calls, and fail closed on missing models or invalid catalogs. Never fall back to an unrestricted call. Keep agent tools separate.
D03. Do not retire the bundle without Windows trust, isolation, installer and signed package evidence. Retain the current production selection and release hold.

D04. Plan review required explicit bundled success, including Swift, all frames and refusals for spawning and user input. Bound offline discovery to five seconds or the shorter call deadline. Reject malformed and duplicate entries, report missing models as unavailable and voice calls as unrun, and clean up without inference. Test those failures before landing.

## Milestones

- [x] M1 Detect warmup exposure · D01. Add synthetic regression coverage for both clients.
- [x] M2 Restrict both clients · D02. Exercise actual flags with loopback data, refusal and failure cases.
- [x] M3 Verify and deliver · D03. Mac checks and independent review passed. Windows proof remains open.
- [x] M4 Verify Windows · D07–D08. Run the manual workflow on the published revision and inspect both results.
- [ ] M5 Decide cutover readiness · D03. Require all target evidence before any switch.

## Evidence

Bundled Sol passed memory and Swift voice loopback tests, including seven explicit refusals. Verified local Sol and Astra also passed synthetic probes. No inference starts for missing models. An obsolete single-layer exception for the shared JSON parser was removed. The first gate retried two readiness tests after their fixture and missing-executable handling had changed. These were deterministic fixes, so the cases remain. Windows verification remains outstanding. Next, complete the independent review and landing checks.

D05. All 3,727 tests passed but the speed gate timed two runtime files at 5.2 seconds alone. Per rule 13, separate Pi cancellation from replies and real Codex hook verification from synthetic startup checks. Preserve all eleven cases. No runtime change.

D06. The push ran all 3,727 cases successfully. A check-logger subprocess timed out under load, passing twice alone. Split the two preflight fixture scenarios, preserving exact assertions and timeout, and register both names in the existing runner coverage list. No gate exemptions.

D07. The reviewed Mac changes landed in #3171. Main already had the Pi test split, so the final change retained it unchanged. The independent Mac probe found no exposed tools. Both reviewed Windows binaries contain timestamp tokens and short-lived signing certificates. The extra chain check might reject a valid timestamped signature. Verify on Windows before changing trust policy.

D08. The owner authorized a manual Windows job on published main only. Run the pinned executable through the real trust and loopback paths and exercise Setup.exe with synthetic data on a disposable x64 runner. Use read-only checkout without persisted credentials. No release, secrets, signing, uploads, service starts or change to production selection. Record independent results for the installer and Codex. If the job fails, retain the bundle and diagnose that step. Disable the workflow to stop manual runs.

The manual job passes actionlint. Its embedded staging and loopback command passed on the Mac. Run it on main after merge to obtain Windows evidence. The job covers the pinned executable and a fresh installation, not a signed release.

D09. The first Windows run accepted the pinned executable in Authenticode and installed both files with matching hashes. Life's own PowerShell process exited 143 at its 15 second limit before the probe. Distinguish launch, signature, chain and timeout failures. Keep the system PowerShell path and a minimal environment with system modules only. Bound verification and require explicit proof of completion. Never treat a timeout as trust.

D10. Windows must report a valid Authenticode signature and exact OpenAI organization and common name. Keep the non-self-signed chain requirement. For a timestamped signature that Windows accepts, tolerate only expiry of the signing leaf in the extra current-date chain check. Require a timestamp certificate, an expired leaf and no other chain errors, including on issuers. Reject unsigned, tampered, unrelated signed and invalid-chain inputs before execution. Never accept an arbitrary signing date. Verify with negative controls and the real pinned executable on the manual runner. Keep bundled and do not change any release workflow.

The Windows verifier now requires explicit completion and records the last phase reached. Its deadline is 45 seconds to accommodate cold startup. The 13 local binary tests and actionlint passed. Next run the Windows job on the merged revision and check both rejection reasons alongside the real probe. A longer deadline alone does not establish the cause of the first interruption.

D11. Run 49284498343 verified the pinned Windows executable, both negative controls and the unsigned installer. That path bypasses discovery. Before switching, install a separate pinned CLI in a disposable npm prefix, require Life to resolve that exact installation and stage it privately, then verify Sol and Astra with synthetic input, signed-out status and agent hook discovery. No account credentials or live inference. Preserve the original install and trust checks. Any failure holds the switch.

The exact separate-install probe passed locally on macOS using a disposable npm prefix with Codex 0.177.3, an empty home and both models. The Windows result requires a manual dispatch after merge.

D12. Run 49291129854 passed separate discovery, staging, both signed-out model probes and installation. Guard discovery failed. Codex rust-v0.177.3 hooks/src/engine/discovery.rs constructs the synthetic session path from C:\ on Windows and / elsewhere. Match the platform's exact path, preserving raw keys and the required pre-tool hash. Reject a foreign root. Verify both platforms with the existing real CLI probes and check Windows startup serialization. Keep the bundle if any check fails. Roll back by reverting this change, which leaves Windows agents blocked.
