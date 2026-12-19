# Hey Life that never silently fails, and a gate that keeps it so [READY]

Created: 2026-12-19
Updated: 2026-12-19
Branch: none yet
Thread: T3 Runtime Integration for Life
PRs: none yet

Step 0 of three. [Instant Hey Life](2026-12-19-instant-hey-life.md) and
[realtime voice](2026-12-19-realtime-voice.md) build on it.

## Goal

The owner's word of 19 Dec 2026: "making sure that hey life is actually super reliable and that we stop breaking
this. So, like, systemically, gate it somehow." He wants a clear "on it", the answer when one is needed, and a
notification he can act on.

Observable success:

- Every spoken ask the watcher sees ends with something he sees: a receipt then an answer, or a reason.
- An answer notification never reads like the receipt.
- A change that breaks the chain fails a blocking test before it lands.
- A break the tests cannot see (attribution, uploads, pushes) shows up in Life's own health within a day.

## What is wrong today

Read from code on main and from the live ask log of 16 to 18 Dec. Nothing was run end to end.

- Three of seven pendant asks registered, 40 to 85 s after speech ended. One arrived 49 minutes late. Three
  presses carried no words.
- An unattributed "hey Life" waits 40 s for a name, is recorded low, and is refused with "say it again". It is
  never raised when the voice server names him later (`host/watcher/hear-wake-words.ts`, the intake's `low` rule).
- A wake credited to someone else makes no ask and shows nothing.
- A transcript that fails five fetches is dropped with no entry and no push (`host/watcher/watch.ts`, `TRIES`).
- A spoken ask steered into a running turn, or answered by a reaction alone, ends with an empty answer. The phone
  then draws the answered push as "Life heard you" (`LifeWire/Models/ThreadNotification.swift`).
- The receipt push is sent once and never retried.
- The thread notification has no actions (`life.thread`, `actions: []`).
- No test runs the chain from a spoken turn to the receipt and the answer. `scripts/e2e/e2e-key-flows.test.ts` has
  no spoken-ask flow.

## Approach

One builder, after the T3 migration lands: it rewrites the same agent-service files.

The chain test comes first and must fail on main for each bug below before its fix. Fixtures are synthetic.

## Milestones

- [ ] Chain test · R01. One test from a voice-feed turn, through the ledger write and the agent-service tick, to
  the `thread.heard` push and a distinct outcome push. Cases: his voice, unattributed then named late, steered into a
  running turn, reaction-only answer, transcript lost, agents off.
- [ ] No silent end · R02. A lost transcript and a wake that makes no ask each leave a thread entry and one failure
  push with the reason. A late name raises a held ask while it is still fresh (`SPOKEN_ASK_FRESH`).
- [ ] Answers look like answers · R03. A steered or reaction-only spoken ask ends with a notification that shows
  the real reply or says plainly that no reply was needed. The receipt push is retried for a short bounded time.
- [ ] The gate · R04. The chain test joins the blocking set (`scripts/gates/finding-classes.ts`) and the e2e key
  flows. `.claude/rules/agent-service.md`, "Every spoken ask ends with something he sees", names it.
- [ ] Live health · R05. One status read compares wakes the watcher saw with thread entries opened and pushes
  delivered, per day. A gap raises Life's existing alert. Counts only, no words.
- [ ] Notification he can act on · R06. `life.thread` gets Reply (text) and Stop. Reply is his typed words on that
  exchange. Stop is the existing stop on the answer key.
- [ ] His feedback level · R07. One `SETTING_DEFINITIONS` entry for how much he hears back on a spoken ask (receipt
  and answer, answer only, failures only). Default: receipt and answer.
- [ ] Docs agree · R08. `docs/voice/research/hey-life.md` ("neither change is live"), `docs/product.md` and the 60 s
  open re-hear against "Hearing a conversation".

## Decisions

- **Tests before fixes** (19 Dec 2026): he has iterated on this many times without a chain test. The test is the
  deliverable. The fixes prove it.
- **Open, the owner's: an unsure voice.** Today a wake whose speaker Life cannot confirm is refused. Proposed: keep
  the refusal for anything that acts and let the main session answer a read-only question (`reads` power). The
  refusal is what stops a bystander commanding Life, so it stays as it is until he rules.

## Not in scope

Speed. The 30 s quiet wait, the watcher's wait and the naming wait stay until
[Instant Hey Life](2026-12-19-instant-hey-life.md).

## Next safe action

Brief one builder with R01 once `plan/2026-12-18-finish-t3.md` has landed.
