# Realtime voice: talking with Life [BLOCKED]

Created: 2026-12-19
Updated: 2026-12-19
Branch: none yet
Thread: T3 Runtime Integration for Life
PRs: none yet

Step 2 of three, after [Hey Life reliable](2026-12-19-hey-life-reliable.md) and
[Instant Hey Life](2026-12-19-instant-hey-life.md). Blocked on the owner's two items under "Waiting on the owner".

## Goal

The owner's words of 19 Dec 2026: "just discuss with my life... it can say, okay, I'm looking this up... and then
it just answers because I'm just tired of having so many threads... The whole point of life was to remove my
cognitive load." Faster context reads come after ("later on").

Observable success: he speaks to Life on the phone, hears at once that it is working, can talk over it, and hears
the main session's answer in the same conversation, with nothing to open or track.

## Approach

**OpenAI's voice model talks. Life's main session thinks.** OpenAI's GPT-Live is built for this split: the voice
model holds the conversation and hands each request to a backend (client delegation), which sends back quiet
progress and speakable results.

**The Mac is the broker.** It creates the session and holds the key. On each delegation it gives his transcribed
words to the main session through the door `ask_life` uses (`askLifeMainSession`), forwards the turn's steps as
progress and its answer as speech. A new utterance mid-turn steers the running turn, as any ask does. The phone
carries audio only.

**What OpenAI gets:** his voice and anything the phone's microphone hears, the transcripts, and every answer Life
speaks. Not the memory, no token, no tool.

**Not chosen: OpenAI connected to Life's connector.** OpenAI would hold a standing credential and see every read.
It fails the audit test.

**Not chosen: ChatGPT's own voice mode with Life as a connector.** Same exposure, the requests are the model's
words, and it is one more app.

## Cost

The owner's ChatGPT Pro plan carries monthly API credits that OpenAI's docs list as covering GPT-Live and the
Realtime API. He claims them once for an API organisation he owns. They expire monthly, and OpenAI may change the
benefit. Listed price: $0.05 a minute active, $0.02 standby, about $45 a month at 30 minutes a day.

## Milestones

- [ ] Feel test · V01. A scratch page on the Mac against GPT-Live with a fake backend that waits 10 to 40 s and
  returns canned answers. No Life code, no Life data. The one question: does the fill-in conversation feel good at
  Life's real turn lengths? He judges.
- [ ] Real answers · V02. Swap the fake backend for a local script that asks Life at `reads`, on headphones, for
  an afternoon. Life's answers now reach OpenAI. `ask_life` on his paired token is full power, so the script uses a
  door that is `reads` by role, as the Siri session is. If none fits a script, stop and say so: V02 never runs at
  full power.
- [ ] Gate · V03. Build the product only if he wants it after V02.
- [ ] Broker · V04. The Mac's session route and delegation handler. His transcript verbatim as the ask's words.
  Steps to progress, the answer to speech, an interruption to a steer.
- [ ] Phone · V05. WebRTC audio, a duplex mode for `AudioSessionOwner`, and the voice surface, designed under the
  design brief with his pick.
- [ ] Life's own voice stays out of memory · V06. A `PlaybackQuiet` range for everything spoken aloud, so the
  Pendant never transcribes it and "hey Life" cannot fire twice.
- [ ] Spoken answers · V07. The main session knows the answer will be heard, not read: short, no tables.
- [ ] The privacy line · V08. `SECURITY.md` "What leaves the Mac", the line at the code, a setting that is off by
  default, and `scripts/gates/what-leaves.test.ts`.
- [ ] Chain test · V09. A synthetic session through the broker to an answer, in the blocking set of step 0.

## Decisions

- **GPT-Live with client delegation**, not classic Realtime with a tool. The delegation hands the app an id and
  the app builds the request from his transcript, which fits "his words verbatim". A tool call's arguments would be
  the model's words.
- **The owner's ruling of 19 Dec 2026, for the tests only.** Asked "may your voice go to OpenAI's API? OpenAI
  keeps abuse logs up to 30 days unless zero retention is granted", he picked "Yes, with real answers". That
  covers V01 and V02, read-only as the option he picked said. It is not the product's provider ruling: "model calls go only through
  the provider he chose" (`.claude/rules/models-and-prompts.md`) still needs his dated word in the product's PR.
- **Open, the owner's: the power of a voice ask.** Three facts weigh against full power. He reads dictated text
  before he sends it, and here nothing is read. The session has no speaker check, and the microphone hears anyone.
  The Siri session is `reads` because another company's model stood between him and Life. For full power: he opened
  the session on his own unlocked phone, as he does to type an ask. V02 is `reads` by his ruling. Full power in the
  product only with his ruling and a named proof that the words are his. Sends stay on a card's tap either way.
- **Open, the owner's: where the voice surface lives**, under "nothing draws over the thread".

## Waiting on the owner

1. Claim the API credits in his ChatGPT billing settings and link an API organisation.
2. An API key from it, in the Agents vault.

## Unverified

Read from OpenAI's docs on 19 Dec 2026 by a research agent. Nothing was run.

- GPT-Live's session length, delegation timeouts and how many delegations run at once.
- A token flow for the phone. Only the server-side exchange is documented.
- The limits on zero data retention for GPT-Live. Abuse logs are kept up to 30 days without it.
- The credit amount on his plan.
- That the voice model will not invent an answer before Life's arrives. OpenAI's own notes warn of it.

## Next safe action

V01 as soon as the key exists.
