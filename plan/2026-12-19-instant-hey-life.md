# Instant Hey Life: a wake heard on the phone and an urgent lane for its words [DRAFTING]

Created: 2026-12-19
Updated: 2026-12-19
Branch: none yet
Thread: T3 Runtime Integration for Life
PRs: none yet

Step 1 of three. It starts after [Hey Life reliable](2026-12-19-hey-life-reliable.md): a fast path on a chain
that drops asks only fails faster.

## Goal

The owner's words of 19 Dec 2026: a near-instant "hey Life" trigger; "2 seconds is definitely fine"; its words go
through "an urgent pipeline like it is right now for the dictation", to Microsoft MAI on OpenRouter "if need be",
"so that everything comes back even faster". His limits: no crushed memory or CPU, no battery cost he notices, and
the phone app must keep never being killed by iOS.

Observable success:

- He hears back within 2 s of saying "hey Life" that Life is listening.
- The ask is registered within 5 s of the end of his request, median, on a locked phone.
- A day of normal wear shows no iOS kill, no recording gap and no battery change he would notice.

## Where the time goes today

One timed ask: the last audio reached the phone 1.75 s after speech ended, registration took 39 s, the answer push
74 s. The waits are the voice server's 30 s of quiet, the watcher's 5 to 60 s, and up to 40 s for the speaker's name.
The research of 16 Dec 2026 is in `docs/voice/research/hey-life.md`.

## Approach

**Hear the wake on the phone, in audio it already has.** The phone receives the Pendant's 16 kHz pages about 1 s
behind his voice. A bounded observer runs a keyword detector on each new page after it is stored. No extra
microphone, no always-on audio session. Detection work is dropped before it can delay storage or the ACK.

**No training on his voice.** First candidate: sherpa-onnx keyword spotting, which takes the phrase as text.
Enrollment only if a measured failure calls for it.

**A wake is a press with a known start.** Press-to-ask already cuts the block at the press, flushes the Mac's proof
and takes the ask (`hearPress`). The phone posts a wake mark when it hears the phrase and an end mark when he
pauses. The server cuts at the end mark and takes the words from the wake to the end. One intake, one ask for a
wake the transcript also finds (dedup by ref).

**An urgent lane for those words.** The cut clip is transcribed ahead of background voice work, as composer
dictation is today. It follows the transcriber he already chose for the Pendant. MAI is the fallback his words
allow, under the decision below.

**The Mac stays in the path.** The main session, memory and the speaker check live there. What goes is the waiting.

**A wake mark carries no authority.** The detector knows the phrase, not the speaker. The voice server's speaker
check runs on the clip before Life acts, under the unsure-voice rule of step 0.

## Milestones

- [ ] Offline replay · I01. Run the detector on the Mac over a copy of stored Pendant audio. Count wakes the
  transcript confirms that it misses, and false candidates per hour. Report hours and counts. No phone work.
- [ ] Gate one · I02. Go on only if it finds at least 95 of 100 confirmed wakes with under one false candidate per
  hour. Otherwise try the next candidate in the research table or stop.
- [ ] Shadow on the phone · I03. The detector runs on live pages and only logs: candidates, CPU per page, memory,
  thermal state, recording gaps. No ask, no notification. One week, Low Power Mode included.
- [ ] Gate two · I04. Go on only with no iOS kill, no recording gap and no battery change beyond noise against the
  week before.
- [ ] Wake and end marks · I05. The phone posts both. The server cuts and takes the ask through the press path.
  The chain test of step 0 gains this case.
- [ ] Urgent transcription · I06. The clip jumps the voice server's queue. Measure registration time on a locked
  phone, ten harmless asks.
- [ ] Listening cue · I07. A buzz or a notification at detection, replaced by the receipt. Only if false
  candidates stayed rare in I03: a false buzz is worse than none.
- [ ] Docs and names · I08. `docs/glossary.md` (wake mark, end mark), `docs/voice/`, `SECURITY.md`,
  `apps/voice-server/openapi.json`.

## Decisions

- **Measure before shipping anything to the phone** (19 Dec 2026): his app has never been killed by iOS. The
  replay costs the phone nothing, and shadow mode proves the cost before any ask depends on it.
- **Reuse the press path**, not a second intake.
- **Open, the owner's: MAI for the urgent clip.** He said "if need be". Proposed: local first, measured in I06.
  If the local lane misses 5 s, or the Mac is busy, the clip goes to MAI through the voice server with zero
  retention, as remote dictation does. That widens today's grant, which is dictation only by its own wording
  (`SECURITY.md`), and a clip can hold a bystander's voice. It needs his plain yes and its `SECURITY.md` line in
  the same PR.
- **Not chosen: MAI straight from the phone.** It puts the OpenRouter key on the phone and saves a few
  milliseconds. The ask reaches the Mac anyway.

## Unverified

- The detector's package size, CPU and memory on his phone. Model rights, apart from the code's license.
- Whether a local notification can be replaced by the server's receipt (I07).
- How well the phone can tell the end of his request in pocket noise (`docs/voice/research/pendant-vad.md`).
- Android and the Omi: not in this plan. The Windows host is untouched: the change is the phone and the voice server.

## Next safe action

I01, once step 0's chain test exists and the Mac is not under heavy load.
