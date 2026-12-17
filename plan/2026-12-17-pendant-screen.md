# The Pendant's page shows what it hears, live [DONE]

Created: 2026-12-17
Updated: 2026-12-17
Branch: t3/revive-pendant-status-screen
Thread: the Pendant screen thread
PRs: #3470

## Goal

The owner asked for the lifelog-era page back, better: the pendant's battery, the audio still on the pendant and the
phone, how transcription is doing, and a scrollable list of the latest turns, live. Words show as soon as they land; the
speaker shows as waiting, identifying, a name, or a guess with its likeness. The list goes back a bounded way. Easy to
read, with transitions that show what changed.

## What lifelog had

| Then | Now |
| --- | --- |
| Battery, with time left learned from its own drain | Revived as one line. `BatteryLife` still learns; no screen read it |
| Pendant and phone storage, a sync tile, a progress line | Revived as one path, pendant to phone to computer. `NotOnTheMac` already measures it |
| Cards for transcription off, not paired, the Mac away | Revived as the path's one sentence |
| Sound activity ("Hearing sound, just now") | Left out: the arriving turns say it better |
| The lens, storage rings, page counts, evidence sentences | Left out: they served the builder |
| Live turns with their speakers | Never existed on this page. New |

## The contract

`GET /turns/latest`, device token only, `Cache-Control: no-store`, in `openapi.json`. Not in `READS`: no reader needs it.
One bounded snapshot, read again every 2 seconds while the page is seen. No version, no held request: the plan review
showed a wait would need its own list of everything that can change the answer, time passing included.

- `passages`: one per job, newest first, its turns in the order spoken. Whole passages until 40 turns, none older than
  24 hours, hidden words already out (`shownWords`, the one rule). Real speech is scraps and monologues: about 1,500
  turns a day, half under 40 characters, so a flat list of turns reads badly.
- `voices`, per passage, since the sampler listens to a whole job at once: `waiting`, `identifying`, `done`, or `off`.
- `speaker.state`, first that applies, for the turn's own row or else its label's (`speakerOf`):
  1. `named`: the owner's row names one person. `recognized`: recognition's row does, with `match`.
  2. `unmatched`: the owner answered without one name (unknown, stranger, not relevant, several people), or the turn has
     no label. Never a guess over his answer.
  3. `pending`: its passage is not listened to yet.
  4. `guess`: its nearest person at `likenessThreshold` or more.
  5. `too_short`: its label's turns measure under `minSpeakerSeconds`.
  6. `unmatched`: anything else. An empty completion keeps no reason, so none is claimed.
- `speaker.voice`: the same for every turn of one voice, so an unnamed one can be followed without a label.
- `wordless`: seconds gathering, queued and being written; `blockedBy` (transcription off, the Mac away);
  `waitingSince`, the oldest of it, so a hold with no name still shows as late; `gaveUpSeconds`, the last day's failed
  jobs, whose pages are never taken again.

Why not the feed: `GET /changes` is a log every reader follows, and the phone keeps no turns. "Identifying" and a guess
are passing states, not changes to store. Why not `/status/live`: the Mac host polls it, and it must carry no words.

**Guesses** come from `readSpeakerVoices` as it is, its exclusions included (the span's conversations and the voice's
own), over the window's turns. On the live archive (read-only, 17 Dec, a loaded Mac) a page read took 4 to 75 ms and the
guesses 0.4 to 3.2 s: too long inside a request. So the naming worker works them out as a third kind, `likeness`
(`naming-cache.ts`). The request answers with the last ones and starts newer ones when voices changed since
(`VOICE_CHANGE_KINDS`), only when a listed voice needs a guess. A correction shows a read or two later.

Inputs that reach the list: an owner answer for a voice or one turn, several people, a recognized row, a stranger, media
(hidden), a null label, an unnamed group, a job never cut, a job cut with nothing kept, recognition off, words inside a
quiet range (hidden whole or in part), phone-origin audio, a job cut again. Each gets a test.

## The phone

- Kit: `LatestTurns` (wire) and `SoundJourney` (where the sound is and the one thing to say), tested.
- `PendantView` follows the route only while the page is on screen and the app in front. Nothing is kept on disk.
- A failed read keeps what is shown and tries again; the path says the computer is not answering.

## Checks that would expose a wrong result

- Server: one test per input above; hidden words never leave; the window bounds both ways, time passing with no write
  included; a guess changes after a correction on another job, through the worker; the reads stay on indexes; every token
  but the device's gets 403.
- Kit: the wire fixture the server writes decodes; every standing, and nothing unknown, late or given up said as fine.
- Reading stops on backgrounding and dismissal, and starts over for another server.
- Copy of the live archive: counts and timings only, never words.
- Simulator against a real voice server on a made-up archive, light and dark.

## Plan review

17 Dec, independent: reshape, four blockers (speaker states, guess cache, wait fingerprint, health). All taken above; its
simpler snapshot replaced the held request.

## Owner's picks

17 Dec: a voice with no name is a coloured face without a label. TV folds into one line as a follow-up, once it is told
from people reliably.

## Proof

17 Dec, simulator, the real page paired to a real voice server on a made-up archive: queued, words, identifying, guess,
named, each within one read, with the line being read unmoved. Server stopped: the words stay, the path says the
computer is not answering, and it recovers alone. Page closed or covered by a system alert: no reads.

## Milestones

- [x] Inventory · P01
- [x] Design shown to the owner, on his real speech · P02
- [x] Server route · P03
- [x] Phone reads it · P04
- [x] Proof and review · P05
- [x] Landed · P06
