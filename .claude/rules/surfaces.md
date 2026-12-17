---
paths:
  - "apps/ios/**"
  - "apps/mac/**"
  - "apps/design/**"
  - "docs/design/**"
  - "apps/server/src/host/outputs/report*.ts"
  - "apps/server/src/host/night/nightly*.ts"
  - "assets/brand/**"
---

# What he sees: product, brand, designs

Start from `.claude/skills/life-design/SKILL.md`; `docs/design/sources-of-truth.md` is the lookup.
Optional SwiftUI references in `.claude/skills/` include `apple-motion-feel`, `liquid-glass`, `liquid-glass-motion` and `swiftui-ui-patterns`.

- Nightly mail's exception is in the brief; the report implementation is documented in `docs/operations.md`,
  "The nightly report".
- Brand token copies and literals are checked by `scripts/gates/brand.test.ts`; the tokens win over global brand skills.

- The Mac serves designs from the live checkout, fast-forwarded to main every minute. Catalog the dated file and
  give its link: `https://designs.ericedouard.com/#/<path under docs/design>`.
- A published design catalog change reaches an idle phone on its next landed answer or its next coming forward
  (`refreshDesignCatalog`), read beside the thread, never ahead of it; no push carries it.

- Every answer block is its own SwiftUI view drawn with Life's tokens (owner's pick); the app has no A2UI renderer. Swift token discipline is tracked as listed (`LIFE_LISTED=1`) by `scripts/gates/design-system.test.ts`; brand token drift (`scripts/gates/brand.test.ts`) keeps blocking. The legacy `docs/design/system/` HTML mirror is archived for history only.
- The overlay boundary in the brief is enforced by `scripts/gates/thread-covers.test.ts`, at
  `apps/ios/Life/Root/OutsideThread.swift`.
- A passing notice for the whole app is a toast: post it to `Toasts` (`apps/ios/Life/Toasts/`), never draw one. A copy
  button's own "Copied" stays in place.
- Every copy-pasteable text block on a card (every `text` need unless `copy: false`, and any draft he has to paste
  himself, tracked in #2856) gets the native `CopyButton` view (round glass button + 2 s "Copied" capsule) by
  default, never a plain uncopyable box (owner's ruling, 9 Dec 2026).
- Use the existing live-proof procedure in the brief for implemented changes; the PR records the actual request,
  log and screenshot comparison, never personal data in the repo.

## Independent visual review (LLM judgment, never gated)

- For substantial autonomous UI work (new screens, interaction flows, layout redesigns or motion), run a back-to-back builder ↔ independent UI reviewer loop; skip minor tweaks (copy, single-token/spacing or narrow bug fixes) without justification.
- Builder captures light + dark renders (and short clips when motion matters) on both **iPhone 18** (`iPhone 18 Pro` or standard) and **iPhone Duo** using synthetic/inert data; captures stay local, never committed.
- Pick an independent reviewer (different model from the builder) via `model-router` (`--task design`; pair Astra with `design-taste-frontend` or Opus with `frontend-design`).
- Limit the reviewer's scope strictly to the captures, the flow's goal and `.claude/skills/life-design/SKILL.md`: visual, hierarchy, contrast, spacing, motion and UX feedback only — no code reading, edits or architecture review.
- Keep **one warm reviewer session** across back-to-back rounds of the same review to save tokens, re-capturing only affected screens/flows; stop early when it looks right (2–3 rounds max). Builder overrides reviewer advice that conflicts with explicit owner picks.

## Live owner design iteration (fast loop)

- When the owner is iterating live on small UI tweaks, skip the independent reviewer. Keep up to two warm simulators open in T3's Device panel (`device_open`) for side by side checks of appearance or layout.
- Reuse one persistent Debug `DerivedData` path (e.g. `derived/ios-dev`) for fast incremental `xcodebuild` + `simctl install` + `agent-device open`, so each tweak appears live in seconds.
- Defer full repo checks until the owner is happy with the batch of tweaks, then close the session cleanly.

