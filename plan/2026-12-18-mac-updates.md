# Updates from Life’s Mac menu [DONE]

Created: 2026-12-18
Updated: 2026-12-18
Branch: t3/pilot-onboarding-release

The host should find the latest signed public release without a browser, even on a day with several releases. The iPhone follows TestFlight.

Keep Sparkle and its native installation and relaunch prompt. Keep the existing GitHub latest appcast, signatures, notarization, release approval and production boundaries. Set the packaged scheduling default to one hour, Sparkle’s minimum. Follow Life’s existing default-on updateChecks setting as the supervisor reads it. No background check before a successful read or after opt-out. Explicit checks remain possible without enabling future checks. Local builds without a signed feed get no update controls.

Place Check for Updates… and the installed version together above Quit Life. Surface a pending update in that row through Sparkle’s gentle reminders for menu bar apps. Keep Sparkle in charge of progress, errors and deferral. No forced restart. Make the settings text honest and document the first upgrade from older releases.

## Milestones

- [x] Host · Wire the release-only action, schedule and opt-out.
- [x] Proof · Test startup, manual checks, opt-out, reminder lifecycle, missing feed and current signed feed. Build the Mac client and check settings fixtures.
- [x] Delivery · Prepare focused proof for independent review. Track landing and public availability separately.

The existing signed release can only learn this behavior through its existing updater or a signed replacement from GitHub. A failed check must leave the current installation usable. No change to release authority or deployment channels.

## Implementation outcome

A local test bundle running the new Mac updater against the real public feed found 0.10.0 from a simulated older version without a helper, surfaced the update, and accepted changes to the hourly schedule. The published ZIP passed signature verification and a shortened copy failed. The test stopped before installation.

The parallel first-install audit also exposed a skipped pairing step when saving a backup key with address setup pending. The regression failed before changing the order of navigation and key clearing, and passed afterward, including a repeated tap and reopening. The setup text now describes Google write permissions and uses provider-neutral plan wording.

Next comes independent review and publication to main. Public rollout requires a separately approved release from a verified production snapshot containing these changes.
