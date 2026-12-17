# Try Life inside Siri on the owner's phone [IMPLEMENTING]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/siri-trial

The owner said go on 17 Dec 2026, with two permissions: Siri questions and Life's answers may pass through Apple's
software, off until turned on (since changed: on by default) and listed in `SECURITY.md`; and "Tell Life" may change things once the owner confirms the
words, never to send or delete. Background: [the plan](../docs/plans/2026-12-17-siri-apple-intelligence.md) and
[the inventory](../docs/plans/2026-12-17-siri-inventory.md).

**Success:** on the owner's iPhone, "Ask Life when the plumber is coming", "Tell Life to remind me about the plan Friday"
and "Show me <a person> in Life" work through Siri AI, with enough recorded to judge reliability, unchanged words, speed
and what the pendant heard. A poor result ends the trial: the Siri door is then removed or falls back to App Shortcuts.

## Milestones

- [x] Plan review · P1 (reshape; every blocker is taken up below)
- [x] Mac: the Siri session and its limits · M1
- [x] Phone: Ask, Tell, person card · I1
- [x] Review and landing · R1 (#3457)
- [ ] On by default · D1
- [ ] Install on the owner's phone, with what to try · T1

## Decisions

**Ask Life is a separate standing role, `siri`, that can write nothing.** Its own agent beside the main session, a fresh
session per ask, never steering and never steered. A second question while one runs is told so. Its power is `reads`
because of its role, not its assignment: at the claim, in the session built for the runtime, and in its tool server,
which lists no tool. Its tool servers accept only a live turn credential, never the agent's manual key. It reads Life
through the connector's reads, as any read-only turn does.

**It is no worker.** Workers are chosen by having no role. Re-pointing, hand over, handed work, unattended wakes and
opening on the Mac refuse `siri` as they refuse `main`. It is registered on the first Siri ask, so it is not a role whose
absence is a fault.

**`ask_life` gains `siri: true`**, with `words` and a key only: every other field is refused. Its entry is stored with
the screen tab `siri`. The main session never takes words from such an entry as evidence for an act, and a key
belongs to the kind of ask that first used it. A key whose turn was dispatched is never asked again.

**Tell Life runs no model on the Mac.** The phone shows the exact fields, the owner confirms, and the phone calls one of
two existing connector writes: `save_owner_words_to_memory` (something to remember) or `change_todo_item` with `add` (a
reminder: title and day). It can't edit, tick off or remove a to-do, change an instruction, correct the
memory or hand work on. This is narrower than first proposed to the owner: the review showed the wider list reached
removal and full-power agents. The value sent is the one confirmed, and a declined confirmation sends nothing.

**On by default** (the owner, 17 Dec 2026, after landing: "On by default plz"; first built off). Setting `phone.siri`. The Mac refuses a Siri ask while it is off, and checks it again
before it answers. The phone reads the setting from the Mac before it lists or shows a person or writes, and treats an
unreachable Mac as off. Every intent and the person entity require an unlocked phone.

**Late answers.** The phone waits 20 seconds, then says Life is still on it. The turn continues on the Mac. A turn that
ends more than 18 seconds after it was asked sends the existing `thread.answered` or `thread.failed` push, ids only.
After a restart the thread shows the outcome.

**The pendant.** No quiet range: one wide enough to cover Siri's voice could erase real speech. While the pendant
records and the phone would play aloud, the answer is kept in the thread and Siri says only that it is there. With
earphones, or with no recording, it is spoken.

**The person card.** `PersonEntity` is offered through `EnumerableEntityQuery`, from the phone's people marked Close or
Regular only, at most 100. Siri gets that list as names alone; how close and the
last exchange go only for the one person shown. No Spotlight index. The card shows photo, name, how close and the last exchange, and opens
the page in Life. It has no buttons.

**The four pendant App Shortcuts stay as they are.** While an app has Siri tools, Siri ignores its App Shortcuts. They
keep working in Spotlight, the Action button and controls. The owner is told.

**The trial code lands on main**, behind the setting, because the owner's Mac runs main. Siri AI ignores tools on
distribution builds, so the install is signed for development (cable). The tools need iOS 27.3.

## Inputs that reach the new guard

| Caller | Result |
| --- | --- |
| Phone, `siri`, words and key, setting on | read-only turn |
| The same, setting off, or turned off before the answer | refused, nothing disclosed |
| `siri` from an app that is not the owner's phone | refused |
| `siri` with any other field, without words or without a key | refused by the wire |
| A key of an ordinary ask used with `siri`, or the reverse | refused |
| Same key and words again, running or ended | the same answer, no second turn |
| Same key after a restart cut its turn | an error, no second turn |
| No `siri` | unchanged Ask Life |
| The `siri` agent's manual key, or an ended turn's credential | 401 |
| A phone ask during a Siri turn, and the reverse | both run, neither steers the other |
| The main session quoting a Siri ask as the owner's words | refused |

## Checks

- Server tests for each row, the role exclusions, and the session built for Codex, Claude and pi.
- Phone tests for the requests sent, the 20-second line, the pendant rule, the people cap, the setting, and a declined
  confirmation sending nothing.
- On the phone: the four questions of the trial. Siri cannot be tested in this repository's automatic suites.

## Trial record

Content-free events only: seconds to the answer, and whether it ended in an answer. The owner's verdict on word accuracy
comes from the thread, which shows what Siri handed over.

## Left out

Matter and day cards, buttons, "what's waiting", Live Activities, Spotlight, skills, the Mac and Watch.
