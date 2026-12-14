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

D13. #3182 landed at 7d9c4f99d. Run 49311472070 verified both independent model probes, signed-out behavior, native guard discovery and startup configuration on Windows. Both publisher rejection controls and the installer passed. That installer still contains the pinned CLI.

## Local installation cutover

Branch: t3/use-verified-local-codex

D14. Prepare M4 of plan/2026-12-12-local-codex.md in the worktree. Use the existing verified local resolver for all production launches, including quota, setup login and agent startup. Keep agent and private logins separate. Probe each memory and voice model before sensitive input. Preserve agent hooks, pending work, clear recovery guidance and the choice of provider. Test missing, rejected and incompatible installations. Test equivalents across the server and Swift, including the normal production defaults. No automatic installer or silent fallback.

D15. Remove the bundled dependency and copies together with the default switch. Keep independent real CLI coverage by installing a test-only pinned CLI outside shipped resources. Prove the shipped installer omits Codex and separately installed Codex still works. Check absence in both package layouts, retain both negative controls, exercise installation without Codex, then discovery after installation. Revert the cutover together to restore bundled operation. Keep live services and releases untouched.

D16. The manual Windows proof is read-only and unsigned. The existing Windows release job also builds without signing the installer. Mac release signing and notarization are separate, outside the authorized runner. Keep the D03 hold on landing until the evidence boundary is resolved. No publication, signing or live swap.

## Windows candidate proof before activation

Branch: t3/windows-codex-reuse

D17. Supersede D03 and D16's circular package condition. Keep production bundled through this proof. In the manual runner only, pack a second isolated copy of the Windows app without the Codex resource, check the installed tree and compare life.exe before adding the separate CLI. Preserve the normal bundled package check. Verify the separate CLI with a cold cache while a staged app-server is running, inspect native access rules in a fresh local app data folder and run a synthetic command through that server. Check both owner and workspace sandbox modes. Never allow an absent vendor helper to silently broaden permissions. Stop before activating on missing evidence. After the actual switch repeat the installer check on published main. Signed Mac release certification stays a separate release step. No signing or publishing here.

D18. Publish the Windows copy by creating a hard link from a fresh verified temporary copy on the same volume. Never delete or replace an occupied digest path. On collision require a regular non-link target and a matching digest after fresh publisher verification. Reject changed contents and redirected directories. Retain existing Mac behavior. Check Windows staging ownership and inheritance for the default private location, reject foreign grants or reparse points before use. Test a permissive fixture, unchanged cold reuse, tampering and concurrent use.

D19. For the later consumer switch, keep Codex visible in setup when missing. Recheck on retry without restarting. Show install, publisher rejection, compatibility and sign-in recovery in setup and integration status from typed readiness. No unverified program may run even to check login. Preserve separate homes and agent privileges. Exercise Swift production login, summary and ModelRunner defaults with missing and verified local binaries. Never switch provider or lose pending work.

D20. Give the candidate a distinct test-only Velopack package ID, output directory and installation root so neither installation can satisfy the other's assertions. Use the existing vpkArgs with a synthetic ID in the runner. Require clean absence before installation and scan the candidate's resources recursively afterward. This proves layout and CLI readiness separately. The candidate's compiled defaults still select bundled Codex, so it cannot certify the switched consumer until the subsequent PR.

D21. An exit code alone is inconclusive. Require an in-workspace write, a denied outside write with no file created, and a successful owner-mode write to that same outside target. Reject approval interception and missing helpers. Check the staged path, file identity, digest and fresh successful verification while the first app-server still answers. Validate ACLs and reject reparse points on root, digest folder and executable on warm and cold paths. Require denial on an intentionally permissive fixture. These controls address the two review findings. The independent Mac command/exec smoke returned the expected marker in both modes and proved only command availability.

D22. #3187 review found a crash between creating and unlinking the second name could strand a file with two links. Replace D18's hard-link publication with a single same-volume directory rename. Publish the private temporary directory as the digest directory. If occupied, check the existing directory and executable, including ACLs, single-link identity and digest. Test interruption immediately after publication and rejection of unrelated links. No change to Mac publication.

### Windows native checks

Branch: t3/windows-codex-native-checks

D23. Run 49336321484 on #3187 passed both installer layouts, separate model probes, guard discovery, cold reuse, junction, tamper and ACL controls. The first permission check exceeded 45 seconds. Other staging operations took roughly 37 seconds per access check. Read owner and access rules by SID directly through .NET without the PowerShell provider or account name resolution. Keep the same timeout, reparse rejection, grants and negative controls. The exact source of latency is unconfirmed.

D24. The inside command exited zero but the combined assertion failed before checking outside. Use a fresh filesystem read, a single token for the marker command and separate diagnostics for approval, status and content. Exercise the explicit Windows unelevated sandbox in the disposable runner because an empty home can default to disabled. Require the same configuration in any later activation for restricted Windows agents. No change to live agent defaults here.

### Resolve the workspace at the command folder

Branch: t3/windows-codex-workspace-proof

D25. Run 49373065035 on #3198 passed both installers, isolation and cold reuse. The restricted command refused split writable roots before executing. Codex 0.177.3 command_exec_processor.rs chooses the shared server folder for sandboxPolicy but the requested folder for permissionProfile. The server starts in the temporary directory. Use the built-in :workspace profile for the fixture, matching the workspace-write permissions of a thread in its own folder. Keep the same owner control and explicit denial checks.

D26. The last cold rejection ran out of runner time after the warm rejection passed. Avoid loading the PowerShell JSON cmdlet for path lists by passing each path as base64 in a comma-separated environment value. Preserve all ACL checks and the 45 second per-process deadline. Give the aggregate negative controls eight minutes and record elapsed time for staging. Stop if unsafe or inconclusive. No production selection change.

The Mac control with CLI 0.177.3 allowed writes under the system temporary directory, which is a permitted scratch area. With the fixture outside system temporary storage, the inside write passed, the sibling write was denied with no file created, and owner mode wrote that same sibling. Keep the Windows fixture under local application data outside the runner temp folder.
