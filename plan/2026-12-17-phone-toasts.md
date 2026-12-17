# Phone toasts [REVIEWING]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/rework-phone-toasts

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
- Motion: a toast drops from the top edge, where the Dynamic Island sits, growing into place, and goes back the same
  way. Others make room on the same spring. Content changes inside the same capsule. A drag follows the finger, resists downward,
  and a flick up or sideways sends it off at the finger's speed. Reduce Motion gets cross-fades.
- Time stops while he holds a toast or has opened its line. VoiceOver announces a new toast and has a dismiss action.
- Touches outside a capsule reach the page. A sheet still covers toasts and keeps its inline mark.

The overlay invariant names `ToastHost` instead of `ConnectionToast`, and `thread-covers.test.ts` enforces that only
RootView places it. No second client now: the gallery shows the stack.

## Milestones

- [ ] Prototype motion and glass in the simulator
- [ ] Build the model, host and connection client with tests
- [ ] Move the invariant, gates and docs to the host
- [ ] Prove light, dark, stack, swipe and Reduce Motion, then pass review

## Checks

Kit tests: replace in place, order, the waiting fourth, swiped-away standing updates, brief after a swipe.
E2E: O3, O4, O7 and L6 flows unchanged, plus a swipe. Recordings of enter, stack and exit, read frame by frame.
