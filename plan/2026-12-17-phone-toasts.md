# Phone toasts [DONE]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/rework-phone-toasts
PRs: #3458

The owner wants toasts that float over the interface, enter and leave beautifully, are Liquid Glass, stack, and are
built as one module. Main already floats the one connection toast (#3339). It cannot stack, cannot be swiped away,
wears frosted glass unlike the bars, and fades glass in with opacity.

Success: one toast system that any transient notice can use, with the connection toast as its first client and its words,
tap, 4 s "Back online" and accessibility ids unchanged. Nothing but that system may draw a toast over the thread.

## Design

- Model, `ToastStack<Content>` in Kit's LifeNavigation, pure and tested on the Mac. An entry has a subject id, content and
  how long it stays: until withdrawn, or some seconds. Newest first, three shown, the rest wait their turn.
  Same id replaces in place, keeps its position and restarts its time. A standing toast he swiped away stays quiet through updates
  until it is withdrawn or a brief toast takes its id, so "Back online" still shows.
- App layer, `Life/Toasts/`: `Toast` (mark, title, detail beside it, line on a tap, id), `Toasts` (observable, in the
  environment), `ToastHost` (the only view that places toasts) and `ToastView` (one capsule: tap, swipe, its time).
  `Root/ConnectionToast.swift` keeps only what the connection says and when.
- Look: the bars' clear glass, `Glass.bar`, in one `GlassEffectContainer`. A vertical stack of separate capsules, newest
  on top, every one readable. No deck of overlapping cards: glass cannot sample glass, so a deck reads as mud.
- Motion: a toast's glass materializes as it settles the last 16 pt into place, and dissolves as it lifts off. Tried and
  dropped in the simulator: a drop from the Dynamic Island (glass dragged across the top bar, words wider than their
  shrunken capsule) and the system's matched-geometry morph (a liquid neck, but narrow capsules drift sideways).
  Others make room on the same spring. Content changes inside the same capsule. A drag follows the finger, resists downward,
  and a flick up or sideways sends it off at the finger's speed. Reduce Motion gets cross-fades.
- The owner added a haptic as a toast lands (17 Dec): a light tap, the success tap for good news.
- Time stops while he holds a toast or has opened its line. VoiceOver announces a new toast and has a dismiss action.
- Touches outside a capsule reach the page. A sheet still covers toasts and keeps its inline mark.

The overlay invariant names `ToastHost` instead of `ConnectionToast`, and `thread-covers.test.ts` enforces that only
RootView places it. No second client now: the gallery shows the stack.

## Milestones

- [x] Prototype motion and glass in the simulator
- [x] Build the model, host and connection client with tests
- [x] Move the invariant, gates and docs to the host
- [x] Prove light, dark, stack, swipe and Reduce Motion, then pass review

## Checks

Kit tests: replace in place, order, the waiting fourth, swiped-away standing updates, brief after a swipe.
E2E: O3, O4, O7 and L6 flows unchanged, plus a swipe. Recordings of enter, stack and exit, read frame by frame.

## Outcome

The system is built as designed. The code review found that "Back online" depended on the order of SwiftUI's callbacks:
the pairing that went out of reach is now kept until "Back" was said, so one toast turns into the other in place. It
also closed a gap in the overlay gate (`ConnectionToast` wraps the tabs) and made a resting finger hold a toast.

Read in the simulator on iPhone 18 Pro (dark, light, stack, swipe, Reduce Motion, accessibility text, over a chat) and
iPhone Duo folded. Not checked: the Duo unfolded, the haptic, and the glass on a real iPhone.
