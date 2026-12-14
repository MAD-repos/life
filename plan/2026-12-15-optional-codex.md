# Optional Codex for Life [DONE]

Created: 2026-12-15
Updated: 2026-12-15
Branches: t3/managed-codex, t3/retire-managed-codex-bundle
Thread: mcp:launch:2c5e0a625ba817682e9d6bf02e088a12882f39df29efafc0cab401f331bb1fa2
Worktree: life-codex-zero-tools

## Outcome

Choosing Codex in Life installs a private copy, opens Codex sign-in when needed and shows compatible models. A person who never chooses Codex gets no download, update traffic or login prompt for it. A new compatible CLI or model can become available without a Life release.

This proposal replaces the pending system CLI switch in [the isolation plan](2026-12-14-codex-zero-tools.md). Keep the existing bundle through the transition, then retire it after the package checks. Build and merge authorized. No deployment or changes to installed software. The owner approved registry.npmjs.org for installation and optional automatic updates on 15 December. No other new host is approved.

## Milestones

- [x] Confirm distribution · D01. Prove one official stable artifact per supported platform can be installed and updated safely. Record approval of the exact network destinations before integrating them.
- [x] Install on demand · D02. Build one Life-owned installer and version resolver. Exercise bad downloads, interruptions and offline reuse using fixtures.
- [x] Connect existing callers · D03. Connect setup, memory, quota, agents and Mac voice to the verified copy. Check fresh install, sign-in, retry and upgrade paths.
- [x] Update and recover · D04. Stage and test upgrades independently of Life, preserve running sessions and prove rollback.
- [x] Offer compatible models · D05. Refresh choices without changing the selected model or provider.
- [x] Retire the bundle · D06. Verify clean installs and upgrades on Mac and Windows before removing the shipped CLI. Verify the resulting packages again.

## Decisions and acceptance

**D01. Start with a distribution test.** Prefer OpenAI's official prebuilt native packages. Identify supported architectures, licenses, required helper files, platform signatures and exact metadata, download and redirect hosts. Verify those details against the actual artifacts. Reject any required executable whose origin cannot be verified. Never run package install scripts. No generic plugin framework, Node installation or modification of the user's shell. If artifact trust cannot be established, stop before activation and keep the existing copy.

Get approval for the outbound request and update policy under SECURITY.md. Document what the host sees, how to disable checks and the privacy test. Send only public component requests with platform, architecture and version as needed. No Life content, credentials or device identifiers. No third-party update service.

**D02. One installation owner.** The Life host downloads into a private, versioned directory outside the signed app and login homes. Pin the exact release, verify artifact integrity and publisher, bound archive size and extraction, reject traversal and links, then verify the staged executable and required helpers. Reuse the existing Mac signature and Windows ACL, reparse and identity checks. Serialize concurrent installations. Never load executable code into Life's process or select an arbitrary PATH binary. Surface progress, cancel, retry and remove. Removal deletes only managed binaries after active users exit and preserves login and pending work.

**D03. Keep existing sign-in boundaries.** Offer installation even when Codex is missing. Check each required login separately and reuse valid sessions. Let Codex handle authentication. Keep the owner's agent login, Life's private memory login and Mac voice login separate. Preserve second-Life isolation. Never copy credentials to the installer. Use one verified version for setup, status, quota, agent startup and private calls. Swift must independently verify the selected executable. Recheck on retry. A missing or rejected installation must leave voice capture and other providers usable. Preserve pending requests and explain recovery.

**D04. Default to the latest compatible stable release.** Propose daily checks only while installed and updates are enabled, with a manual check available. Stage updates beside the active version. Require publisher, file identity, protocol, send guard and workspace tests plus strict zero-tool probes for selected private models before promotion. Retain exact model and caller checks at use time. Stage without touching live homes. Drain active calls and warm servers before switching a shared home to a new version. Defer the upgrade while a session is busy. Switch the active reference atomically and resume queued work. Keep the last working version, revalidate before rollback, and quarantine a failing candidate. Never roll back to a blocked version or replay a submitted request. On network failure keep working offline with the verified installation where possible. Test crash recovery, two concurrent callers, a corrupted active version and an upgrade requested during an active turn.

**Rollback includes session state.** Before enabling an update, use a synthetic home to create a thread, drain the original server, resume and write with the candidate, then drain and resume the same thread ID with the previous CLI. Confirm history, login separation and pending work survive. Reject a candidate if this fails. If a real home is already incompatible, stop attempts to downgrade, preserve it and hold requests for a compatible repair. Never rewrite or discard session data to force rollback.

**D05. Separate model selection from updates.** Today the provider maps all tiers to Sol. Prototype Codex app-server model/list with the intended login and compare it to the exact CLI's offline catalog. A listed model alone proves neither account access nor isolation. Offer only models the caller can use, check capabilities and effort support, and refresh after sign-in, update and manual retry. Keep established tier choices until explicitly changed. For an unavailable model explain how to update or choose another. Never substitute silently. Do not claim automatic access to new models that require protocol changes.

**D06. Migrate before deleting.** In a transition build, retain the bundle for existing users until a verified managed copy is ready. Seed it from the trusted bundled files when compatible so offline upgrades can work. Confirm the seed survives app replacement. Exercise a direct upgrade from a pre-transition version that skipped seeding. If offline with no usable copy, preserve work and offer installation when online. Do not switch providers. For fresh installs, selecting another provider must work with no Codex files present.

Remove the production dependency and packaging copies together. Keep a pinned test fixture outside shipped resources. Test actual installed consumers on supported Mac and Windows builds, including a no-Codex launch, signed-out recovery, non-owner workspace restrictions, owner control, guard enforcement, updates and uninstall. Compare package contents and confirm no dependency transitively ships Codex. Re-run the synthetic Windows workflow on published main. Keep signed release validation and any real account tests separate and explicitly authorized.

## Evidence and next action

[Windows run 49378837352](https://github.com/eric-edouard/life/actions/runs/49378837352) verified a candidate installer without the resource, separate CLI discovery, Sol and Astra isolation, guard configuration, workspace denial and owner access. The candidate still had bundled production defaults. This does not prove managed downloads, installed consumer selection, real sign-in or updates.

Next, verify the active consumers and the transition between two signed versions.

## Build record

Independent review of the revised plan passed at b63f59ac6 against 2047118ed. For D04, include Ask Life's linked login and sessions as well as the normal agent home. Never terminate an external CLI or rewrite shared state. An uncertain downgrade after shared state has been used must stop for repair.

The npm package metadata for @openai/codex 0.177.4 identifies Apache-2.0 and same-origin platform tarballs. Check a stable version and exact target, verify SHA-512 before extraction and accept only the native executable at its defined path. All other package files stay inert. The offline artifact and installation work can proceed with approved registry.npmjs.org access for installation and optional daily updates. Keep the default unchanged until activation.

D01 and D02. The public registry returned exact same-origin metadata for both Mac and Windows on x64 and arm64. The Mac arm64 stable package passed SHA-512, extraction and the OpenAI Developer ID requirement. The second archive reader produced byte-identical output. Use modern-tar in streaming mode with bounded decompression and fixed destinations. Life runs no package scripts. Synthetic tests cover download rejection, interruption, cold reuse, concurrent checks, caller leases, corruption and login preservation. Native Windows acceptance still requires the published-main job.

D03 to D05. Life's selection now uses the verified digest. Model listing follows account pages and requires text, image and tier effort support from the account and offline catalog before isolation testing. The Mac proof with a stand-in agent boundary installed signed 0.177.3, rejected a failed update, restored the old verified copy after a simulated publication failure, promoted 0.177.4 on retry, identified signed-out Astra and removed the managed files. All 47 voice tests passed, including active version changes, lease admission and the signed binary fixture. Keep the last known version through verification. Rollback is automatic only before admitting real work to the new version.

D03 to D05 integration. The compiled Mac helper started clean without a selection. With a synthetic existing login, it seeded signed 0.162.1 offline, updated to stable 0.177.4 through the real agent and private model checks, then removed both managed versions while preserving login state. A separate signed 0.177.3 to 0.177.4 fixture verified rollback before admission. Both setup surfaces use the same installation, retry, sign-in and model commands. The account catalog, login prompts and failure behavior use synthetic fixtures. Real account sign-in remains outside this test.

D06. [Transition PR](https://github.com/eric-edouard/life/pull/3206) landed at c26a39b3f. The [Windows x64 run](https://github.com/eric-edouard/life/actions/runs/49401396970) exercised the unsigned installer, the separate candidate without the executable and installed Life’s download, signed-out state and removal. The Mac arm64 helper built without the dependency in its resources. It started with no selection, kept a skipped migration offline, reused a verified 0.162.1 seed, updated to 0.177.4 and preserved the synthetic login on removal.

The final package omits the CLI. Developer tests keep the pinned executable. A direct upgrade with no verified seed requires choosing Codex in setup while online, with existing sign-ins and history retained. The published-main Windows workflow must repeat the installation proof using the actual package. No signed release or real account runs are part of this merge.

D03 follow-up. Verification found that Mac voice summaries had a separate login with no setup action.
Expose it from the Life menu through AI settings, with cancellation and retry. Keep the memory login independent.
