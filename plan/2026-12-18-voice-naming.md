# Voice naming: a list first, then one voice at a time [REVIEWING]

Created: 2026-12-18
Updated: 2026-12-18
Branch: voice-naming
PRs: none yet

## Goal

The owner's first naming card was his own voice, and Life offered nobody. Server guesses improved in #3493, but some
cards will still have no guess, so the screen must make the right answer the easy one. His pick (18 Dec 2026, from
the A/B mockup): "A and B. B default not preticked and: click on one name or row -> A; click on one by one and nice
easy A flow".

Observable success:

- The voices page opens on a list (B) of every voice waiting. Each row shows Life's guess, or "Who is this?", and one
  line of why or of where and when it was heard. Nothing is pre-ticked, and nothing confirms several names at once.
- A row tap opens one voice (A). Answering it returns to the list, where that row now shows what he said.
- "One by one" runs A through every waiting voice in list order. After each answer the next voice slides in. After
  the last one the page returns to the list with what was named.
- A always shows the moment first (play, with the speed pill), then Life's guess with its reason and where/when, then
  a big Yes. With no guess, "Me" is the first choice, then the likely people, then "Someone else…". TV,
  "Someone I don't know" and "Background voice" (which covers announcements) each take one tap.
- Nothing is ever named without his own tap on that voice.

## Callers and what changes

Phone (apps/ios):
- `Life/Items/VoicesFullScreenContent.swift` becomes the page. Mode: list, or a walk (one voice, or the whole list).
  The list is new (`VoicesList`), and A keeps today's parts: ReadAlong with the speed pill, the reason line, pills
  that show busy/done, PersonPickList for "Someone else…", Undo, and the queue for when Life is out of reach.
- Kit `ThreadRequests`: `namedVoice` (the last one only) becomes `namedVoices` (this session's answers, in order:
  ref, what he said, when it was heard), kept until `startOver()`. It records every answer, not only person names, so
  the list can show "TV, video or music" too. Undo still goes through `life.undo(ref)`.
- Kit: a walk over a snapshot of refs. Reuse `PeopleWalk` (refs, `next(isOpen:)` skips answered ones), generalised
  only if its name doesn't fit. Refs that appear during the walk are appended. A voice whose guess changed gets a new
  ref, and the old one is closed.
- LifeWire `RequestForOwner.Clip` decodes `conversation` (the episode's title, already sent by the server) for "where".
  The card also decodes `soundsLike` (see below).
- `VoicesRow` is unchanged: the "Name N voices" row opens the page, which now lands on the list.

Server (apps/server):
- Voice options: list `not-anyone-i-know` again as "Someone I don't know". It is already an accepted writer and
  records `stranger`. Its comment calling it legacy goes.
- `voiceConfirmationsOf`: when the voice group's consensus is a sure `media` or `stranger` (today it only nulls the
  suggestion), the card carries `soundsLike: "media" | "stranger"`. That answer becomes the recommended option, and the
  question becomes "Is this TV or a video?" or "Someone you don't know?". The phone stays generic: the recommended
  option is the big pill, as Yes is today. Nothing is answered for him.
- Wire fixtures are regenerated through the server tests (`WRITE_WIRE=1`). The E2E `opening.json` gets a clip
  `conversation`, a stranger option and one `soundsLike` card.

## Decisions

- **Row tap answers one voice and returns to the list. "One by one" walks all of them.** These are his two entries.
  A row tap that then kept walking would make them the same.
- **The "Nobody you know" group clear is not built.** It would answer several voices he hasn't heard with one tap, and
  it needs a batch of N answers. With `soundsLike`, each such voice is one tap on its big pill in the walk, which is
  nearly as fast. It goes in a follow-up issue.
- **Me first** only when there is no guess. Me is one explicit tap that names the voice, as chips do today.
- **No mis-taps during the slide:** the answers ignore taps from the tap until the next voice has fully entered (the
  existing `allowsHitTesting(!isRunning)` plus the transition). Reduce Motion cross-fades.
- **No announcement answer kind:** "Background voice" covers it. No new server kind.

## Checks that would expose a wrong result

- Kit tests: `namedVoices` records each answer kind and resets in `startOver()`. The walk skips answered and closed
  refs, appends new ones and ends at the list. A queued answer leaves the list.
- Server tests: a sure media/stranger consensus gives `soundsLike` and the matching recommended option, and never
  `subject` or is-them. A person guess is unchanged. The stranger option answers `stranger` on the voice server.
- E2E: V1 is reworked to open the list, tap a row and answer it with is-them, then run One by one: Me first on a
  no-guess voice, TV in one tap, then back to the list showing both named. AIDs are kept (`voices.row`,
  `voices.answer.<id>`, `voices.another`, `voices.undo`). New ones: `voices.list.row.<ref>`, `voices.oneByOne`.
- The `thread-covers` gate's pinned `onChange(of: ownerRequest.ref)` block moves with the code, and the gate is
  updated in the same PR.
- Design: dated file `docs/design/2026-12-18-voice-naming/`, catalogued as Picked. A philosophy entry with
  `<!-- picks: voice-naming-list-walk -->` and its check in design-decisions.test.ts.
- Independent visual review loop (light and dark, iPhone 18 and Duo, synthetic data), 2 or 3 rounds.

## Milestones

- [ ] Plan review · P1
- [ ] Design file and pick record · D1
- [ ] Server: stranger option, soundsLike, tests, wire fixtures · S1
- [ ] Phone: wire, Kit state and walk, list and A, E2E V1 · I1
- [ ] Visual review loop · V1
- [ ] PR review and land · L1
- [ ] Live on the phone, owner told · R1

## Next safe action

Independent plan review, then D1.
