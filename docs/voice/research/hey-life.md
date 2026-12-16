# Hey Life on the Pendant

Explanation of two ways to address Life, researched 16 December 2026. The button is the preferred next experiment.
On-device wake detection is parked. Neither change is live.

> “When does my train leave?” → short press
>
> “Hey Life, when does my train leave?”

Both should give Life the same spoken request. The press marks the end of the question. The greeting marks its
start. Earlier conversation can explain “my train” or “that one”. Only the owner's request carries authority.

## Button first

The owner chose a short press to submit the preceding request without saying “Hey Life”. A long press pauses
or resumes the Limitless Pendant. A short press must never change recording state, even while paused.
If there is no fresh, complete request, say so. Never start the microphone, fall back to old speech or act on a
bystander's words.

The [current controls](../pendant.md#button-and-lights-official-help) differ. In
[`DrainCoordinator`](../../../apps/ios/Kit/Sources/Capture/DrainCoordinator.swift) a live short press while paused
still asks the device to resume. The [recording tests](../../../apps/ios/Kit/Tests/CaptureTests/RecordingControlTests.swift)
expect that behavior. The [retired shortcut](../decisions.md) sent the previous minute for separate transcription.
Keep that shortcut retired.

1. Use the live [button event](pendant.md#4-button) and corrected capture time. Distinguish the gesture from a
   status replay, a held button and the same press on flash. [PressClock](../../../apps/ios/Kit/Sources/Capture/PressClock.swift)
   checks freshness, but a recent duplicate can pass that check. Test reconnection and counter reset.
2. A press can arrive before the last audio page. Prioritize the existing [speech upload and cut](../processing.md)
   through the press, including the final syllable. Bound the request at the press even if the same page also
   contains later speech. Preserve the rest of that page for normal processing. Keep the existing single job per
   page, quiet ranges, deletions and durable acknowledgement rules.
3. Use the last coherent request in the owner's verified speech, including continuations and corrections.
   Keep surrounding turns available as context. If the speaker or request is ambiguous, ask for clarification
   before acting. A press alone does not turn a conversation into instructions or approve a send.
4. Reuse [spoken intake](../../../apps/server/src/agent-service/main-session/spoken-and-told-ask-intake.ts) and the
   main conversation. The [ask writer](../../../apps/server/src/host/owner-requests/asks.ts) deduplicates by ref.
   A press and a spoken wake for the same request must resolve to one ask, even after restart. Two separate asks
   with identical words must still work. Do not route a press through typed input.

The desired first notification confirms registration. The second gives a short, supported answer. Tapping either
should open that exchange, including the current state of any continuing work. A detected press alone cannot
confirm registration. A handoff alone cannot confirm a reminder.

The Omi CV1 also has a button. [Firmware 3.0.26](https://github.com/BasedHardware/omi/blob/Omi_CV1_v3.0.26/omi/firmware/omi/src/lib/core/button.c#L113-L121)
reports a single tap over a current Bluetooth connection. Life [disconnects between Omi drains](omi.md#what-the-app-does)
and currently does not subscribe to button events. Verify continuous button delivery and uninterrupted recording
on the target firmware before promising parity. An old button state read at reconnect is insufficient.

## Where the delay comes from

In a short background capture test, 22 pages delivered 1,459 audio frames with a median delay of 0.92 s and
a 95th percentile of 1.59 s. This measured arrival at the phone. It did not test wake recognition or button latency.
In a separate spoken request, the last page arrived about 1.75 s after speech ended. Registration took about
39 s and the answer push reached Apple's service about 74 s after speech ended. These are individual observations.

A button avoids continuous keyword detection and gives an explicit endpoint. It saves little time if Life still
waits for the normal background upload, block closure and watcher. Measure these stages separately. The phone
can coalesce audio for 15 s and the server normally waits for 30 s of quiet. These waits overlap.
The [Mac's ordered proof](../sync.md) normally advances on events or a ten-second heartbeat. Measure whether an
on-demand proof can safely arrive sooner after earlier events are applied. A cached idle flag cannot replace it.

First test a locked phone with a harmless spoken question and a short press immediately after the last word.
Record timing and counts only. Check press receipt, final page, quiet clearance, transcript, speaker, one
registered ask and display on the phone. Repeat across a page boundary, with a second speaker, while paused,
after reconnect and with both triggers. Verify no audio loss, duplicate work or recording changes.

## If hands-free detection returns

Reuse fresh audio from the Limitless download stream. No extra microphone, pairing change or separate live mode
is needed for the experiment. After a successful new page write, a bounded observer can consume the existing
[16 kHz mono Opus packets](../../../apps/ios/Kit/Sources/AudioPipeline/OpusCodec.swift). Drop detection work before
delaying storage or ACK. Trust the corrected [timeline](../timeline.md) at the live tail. Skip backlogs, duplicates,
uncertain time, phone and Mac dictation and playback. If quiet clearance cannot be established, skip acceleration.
Keep a few seconds in memory across contiguous pages and reset at gaps. A wake can straddle two pages.

| Candidate | What to test |
| --- | --- |
| [sherpa-onnx](https://k2-fsa.github.io/sherpa/onnx/kws/index.html) with its [Swift wrapper](https://github.com/k2-fsa/sherpa-onnx/blob/master/swift-api-examples/SherpaOnnx.swift) | First offline baseline. Specify the phrase without training. Measure package size and CPU cost. Check model rights separately from code. |
| [BC-ResNet](https://github.com/Qualcomm-AI-research/bcresnet) | If the baseline costs too much or misses speech, train a small phrase model and test a Core ML conversion. Include feature extraction and continuous false wakes in the comparison. |
| [microWakeWord](https://github.com/OHF-Voice/micro-wake-word) and [openWakeWord](https://github.com/dscripka/openWakeWord) | Alternatives for custom training. Check frontend parity, embedding cost, model licenses and accented speech. |

Use a lightweight first pass. Only a likely match should trigger more expensive verification. Prefer prioritizing
the same eligible audio through existing transcription and speaker attribution. Keep the spoken checks above.
If testing [Apple speech transcription](https://developer.apple.com/documentation/speech/speechanalyzer) for a
short second pass, verify language support, memory and locked-screen execution first.

### Battery and recognition

Compare capture alone with capture plus detection on the same phone under matched speech loads. Follow
[Apple's Bluetooth background guidance](https://developer.apple.com/library/archive/documentation/NetworkingInternetWeb/Conceptual/CoreBluetooth_concepts/CoreBluetoothBackgroundProcessingForIOSApps/PerformingTasksWhileYourAppIsInTheBackground.html).
Start with offline replay, then observe on a locked phone without dispatching asks or sending notifications.

- Measure extra battery drain, CPU per page, memory, suspension, thermal state, recording gaps and end-of-speech
  latency. Include Low Power Mode and both quiet and speech-heavy periods.
- Count missed requests, false candidates per hour, verified false wakes and other speakers accepted separately.
  Include English and French accents, soft speech, pauses, fabric noise, traffic, nearby conversation, media and
  similar phrases. Report test hours and counts. A short clean run cannot establish a rare false-wake rate.

### Rehearsal only if it helps

Start without enrollment. [Apple's personalization research](https://machinelearning.apple.com/research/personalized-hey-siri)
and [speaker verification research](https://www.isca-archive.org/interspeech_2026/hu26c_interspeech.pdf)
suggest separating phrase recognition from speaker identity. First check whether the existing speaker check
already handles the problem. A speaker filter cannot recover a phrase the detector missed.

If a specific failure persists, compare a few optional local examples against the same baseline. This costs
setup time and requires permission to retain voice data. Test on different days, rooms and noise conditions
excluded from tuning. Keep enrollment only if it cuts false accepts at matched recall or misses at matched
false accepts without a meaningful energy penalty. Keep examples and derived profiles local and deletable.
Use confirmed examples for any later tuning. Never treat the detector's own guesses as ground truth.
