# Try Life inside Siri on the owner's phone [REVIEWING]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/siri-trial

The owner said go on 17 Dec 2026, with two permissions: Siri questions and Life's answers may pass through Apple's
software, off until turned on and listed in `SECURITY.md`; and "Tell Life" may change things once the owner confirms the
words, never to send or delete. Background: [the plan](../docs/plans/2026-12-17-siri-apple-intelligence.md) and
[the inventory](../docs/plans/2026-12-17-siri-inventory.md).

**Success:** on the owner's iPhone, "Ask Life when the plumber is coming", "Tell Life to remind me on Friday" and "Show me
<a person> in Life" work through Siri AI, with enough recorded to judge reliability, unchanged words, speed and what the
pendant heard. A poor result ends the trial: the Siri door is then removed or falls back to App Shortcuts.

## Milestones

- [ ] Plan review · P1
- [ ] Mac: the Siri session and its limits · M1
- [ ] Phone: Ask, Tell, person card, the four pendant actions · I1
- [ ] Review and landing · R1
- [ ] Install on the owner's phone, off, with what to try · T1

## Decisions

**A separate standing role, `siri`.** Ask Life's own session runs at full power with a shell, stays warm, and takes
new words into a running turn. A Siri turn must do none of that. So `AgentRole` gains `siri`: its own agent, one fresh
session per ask, always `power: "reads"` at the runtime (no shell, no personal tools, read-only sandbox), running beside
the main session. It is registered on the first Siri ask, not at start. Rejected: a read-only turn on the main agent,
which would replace its warm session (`recordSession`) and needs rules for mixing powers in a steered turn.

**`ask_life` gains `siri: "ask" | "tell"`.** The field only lowers power. Absent, nothing changes. Both go through
`askLife`, its key, thread entry and answer. Siri asks never steer and are never steered: a second one waits.

**What each may call is a fixed list in code**, by the turn's kind, checked where the tool server lists its tools:

| Kind | Life's reads | Writes |
| --- | --- | --- |
| `ask` | yes | none |
| `tell` | yes | `apply_owner_instruction`, `save_owner_words_to_memory`, `correct_memory`, `change_todo_item`, `forward_owner_ask_to_agent` |

Everything else is refused by not being listed: `answer_request_for_owner`, `delete_from_memory`, `act_in_chat`,
`change_setting`, `change_directory_entry`, `change_registered_agent`, pairing, design, appointments. A new tool for the
main session stays out until someone adds it. `said` is still checked against the words of that turn.

**Confirmation is the phone's code.** "Tell Life" always calls `requestConfirmation` with the exact words before anything
leaves the phone. Siri's model writes the parameter, so an unconfirmed call must not reach the Mac. "Ask Life" needs none,
because its turn can change nothing.

**Off by default, enforced on the Mac.** New setting `phone.siri` (false). `ask_life` with `siri` is refused while it is
off. The phone checks the same setting before showing a person, and answers that Siri is off in Life's settings. Every
intent and the person entity require an unlocked phone.

**Late answers.** Siri has 30 seconds. The phone waits 20, then says Life is still on it and that the answer will arrive.
The turn continues on the Mac. A turn that ends after 18 seconds sends the existing `thread.answered` or
`thread.failed` push, which carries ids only. Between 18 and 20 the owner may get both, which is harmless.

**The pendant.** The intent marks the exchange with the existing playback quiet range: from the call to its return plus an
estimate of the spoken length and a margin. It keeps Life's spoken answer out of transcription. Siri never says when it
stops speaking, so the trial measures whether the margin is right.

**The person card.** `PersonEntity` is offered through `EnumerableEntityQuery`, from the phone's cached list, people marked
Close or Regular only, at most 100. No Spotlight index, no network on a lookup. The card shows photo, name, how close and the last exchange, and opens
the page in Life. It has no buttons in the trial.

**The four pendant App Shortcuts become tools too**, because one tool intent makes App Shortcuts unavailable to Siri.

**The trial code lands on main.** The owner's Mac runs main, so the Siri session has to land to run. Everything is behind the setting.
Siri AI ignores tools on distribution builds, so the install must be signed for development (cable).

## Inputs that reach the new guard

| Caller | Result |
| --- | --- |
| Phone, `siri: "ask"`, setting on | reads-only turn |
| Phone, `siri: "tell"`, setting on, confirmed on the phone | reads and the five writes |
| Either kind, setting off | refused before any thread entry |
| `siri` from a paired app that is not the owner's phone | refused |
| `siri` with `files`, `matter`, `tap`, `screen`, `react` or `stop` | refused by the wire schema, except `stop` by key without `siri` |
| No `siri` | unchanged Ask Life |
| The `siri` agent outside a turn of the owner's words | refused, as for the main session |
| A phone ask during a Siri turn, and the reverse | both run, neither steers the other |
| The owner opening or re-pointing the `siri` agent, or handing a matter to it | refused, as for the main session |

## Checks

- Server tests for each row above. The tool lists are read from the running tool server for both kinds, so an added tool
  shows up as a failure. A `tell` whose `said` is not in its words is refused. The main agent's session, warm process and
  rules are unchanged after a Siri turn.
- Phone tests for the request sent, the 20-second line, the quiet range, the people cap and a refused confirmation sending
  nothing.
- Every other place that branches on role `main` is checked for `siri`: health, agents list, runtime moves, Mac continue,
  prompts, spending stop.
- On the phone: the four questions in the plan. Siri cannot be tested in this repository's automatic suites.

## Trial record

Content-free events only: kind, seconds to the answer, whether it was spoken or late, declined confirmations. The owner's
verdict on word accuracy comes from the thread, which shows what Siri handed over.

## Left out

Matter and day cards, buttons, "what's waiting", Live Activities, Spotlight, skills, the Mac and Watch.
