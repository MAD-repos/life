@testable import AudioPipeline
import Foundation
import Synchronization
import Testing
import Timeline

internal struct PlaybackQuietTests {
    private actor TestDeadlineClock {
        private let state:
            Mutex<
                (
                    now: ContinuousClock.Instant,
                    sleepers: [UUID: (
                        deadline: ContinuousClock.Instant, continuation: CheckedContinuation<Void, any Error>
                    )]
                )
            > = Mutex((.now, [:]))

        nonisolated var now: ContinuousClock.Instant { state.withLock { $0.now } }

        nonisolated var clock: SpeechDeadline.Clock {
            SpeechDeadline.Clock(now: { self.now }, sleepUntil: { deadline in try await self.sleep(until: deadline) })
        }

        nonisolated func sleep(until deadline: ContinuousClock.Instant) async throws {
            let id: UUID = .init()
            try await withTaskCancellationHandler {
                try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
                    let immediateOutcome: Result<Void, any Error>? = state.withLock {
                        state -> Result<Void, any Error>? in
                        if Task.isCancelled { return .failure(CancellationError()) }
                        if state.now >= deadline { return .success(()) }
                        state.sleepers[id] = (deadline, continuation)
                        return nil
                    }
                    if let immediateOutcome { continuation.resume(with: immediateOutcome) }
                }
            } onCancel: {
                let waiter: CheckedContinuation<Void, any Error>? = state.withLock { state in
                    state.sleepers.removeValue(forKey: id)?.continuation
                }
                waiter?.resume(throwing: CancellationError())
            }
        }

        nonisolated func advance(by duration: Duration) {
            let woken: [CheckedContinuation<Void, any Error>] = state.withLock {
                state -> [CheckedContinuation<Void, any Error>] in
                state.now += duration
                let ready: [CheckedContinuation<Void, any Error>] = state.sleepers.values
                    .filter { $0.deadline <= state.now }
                    .map(\.continuation)
                for (key, entry) in state.sleepers where entry.deadline <= state.now {
                    state.sleepers.removeValue(forKey: key)
                }
                return ready
            }
            for waiter in woken { waiter.resume() }
        }
    }

    private static func at(_ seconds: Int64) -> CaptureInstant {
        CaptureInstant(millis: 1_790_000_000_000 + seconds * 1000)
    }

    @Test func onlyRoutesIntoTheRoomCountAsOutLoud() {
        #expect(PlaybackQuiet.isOutLoud([("Speaker", "Speaker")]))
        #expect(PlaybackQuiet.isOutLoud([("AirPlay", "Living Room")]))
        #expect(PlaybackQuiet.isOutLoud([("CarAudio", "CarPlay")]))
        #expect(PlaybackQuiet.isOutLoud([("BluetoothA2DPOutput", "JBL Flip 6")]))
        #expect(PlaybackQuiet.isOutLoud([("Headphones", "Headphones"), ("AirPlay", "Kitchen")]), "any output out loud")
        #expect(!PlaybackQuiet.isOutLoud([("BluetoothA2DPOutput", "Dave's AirPods Pro")]))
        #expect(!PlaybackQuiet.isOutLoud([("BluetoothA2DPOutput", "Bose QC Ultra Headphones")]))
        #expect(!PlaybackQuiet.isOutLoud([("Headphones", "Headphones")]))
        #expect(!PlaybackQuiet.isOutLoud([("BluetoothHFP", "Car kit")]), "a call headset")
        #expect(!PlaybackQuiet.isOutLoud([("Receiver", "Receiver")]))
        #expect(!PlaybackQuiet.isOutLoud([]))
    }

    @Test func aSpanOpensOutLoudGrowsWhilePlayingAndClosesPadded() throws {
        var quiet = PlaybackQuiet()
        let idle = quiet.update(outLoud: false, isPlaying: true, isSpeaking: false, at: Self.at(0))
        #expect(idle == nil, "paused or in headphones: nothing")
        let openedUpdate = quiet.update(outLoud: true, isPlaying: true, isSpeaking: false, at: Self.at(10))
        let opened = try #require(openedUpdate)
        #expect(opened.change == .opened)
        #expect(opened.span == Self.at(8)..<Self.at(40), "padded before, stored ahead past the next refresh")
        let early = quiet.update(outLoud: true, isPlaying: true, isSpeaking: false, at: Self.at(20))
        #expect(early == nil, "too soon to store again")
        let extendedUpdate = quiet.update(outLoud: true, isPlaying: true, isSpeaking: false, at: Self.at(25))
        let extended = try #require(extendedUpdate)
        #expect(extended.change == .extended)
        #expect(extended.span == Self.at(8)..<Self.at(55), "same start, so it replaces the stored one")
        let closedUpdate = quiet.update(outLoud: false, isPlaying: true, isSpeaking: false, at: Self.at(50))
        let closed = try #require(closedUpdate)
        #expect(closed.change == .closed)
        #expect(closed.span == Self.at(8)..<Self.at(52))
        let after = quiet.update(outLoud: false, isPlaying: true, isSpeaking: false, at: Self.at(60))
        #expect(after == nil)
        // Out loud again: a new span.
        let reopened = quiet.update(outLoud: true, isPlaying: true, isSpeaking: false, at: Self.at(90))
        #expect(reopened?.span.lowerBound == Self.at(88))
    }

    @Test func aSpokenPhraseKeepsOneQuietSpanAcrossRouteChanges() {
        var quiet = PlaybackQuiet()
        let start = quiet.update(outLoud: false, isPlaying: false, isSpeaking: true, at: Self.at(1))
        #expect(start?.change == .opened)
        #expect(start?.span == Self.at(-1)..<Self.at(31))
        #expect(quiet.update(outLoud: true, isPlaying: false, isSpeaking: true, at: Self.at(2)) == nil)
        #expect(quiet.update(outLoud: false, isPlaying: false, isSpeaking: true, at: Self.at(3)) == nil)
        let end = quiet.update(outLoud: true, isPlaying: false, isSpeaking: false, at: Self.at(4))
        #expect(end?.change == .closed)
        #expect(end?.span == Self.at(-1)..<Self.at(6))
    }

    @MainActor
    @Test func speechStopsWhileItsQuietRenewalIsStillWaiting() async throws {
        let testClock = TestDeadlineClock()
        let deadline = SpeechDeadline(clock: testClock.clock)
        let start = testClock.now
        // Simulate an initial write made near the end of its reservation, then delayed in storage.
        let savedEnd = start + .seconds(3)
        let stopAt = start + .milliseconds(PlaybackQuiet.speechMillisRemaining(until: Self.at(30), at: Self.at(27)))
        var stoppedAt: ContinuousClock.Instant?
        var speaking = false
        #expect(!deadline.canSpeak)
        testClock.advance(by: .milliseconds(50))
        deadline.saved(until: stopAt) {
            speaking = false
            stoppedAt = testClock.now
        }
        speaking = deadline.canSpeak
        #expect(speaking)

        // A renewal is in flight, but has not committed. The original stop must still run.
        let (renewals, renewal) = AsyncStream<ContinuousClock.Instant>.makeStream()
        let save = Task {
            for await end in renewals {
                deadline.saved(until: end) { speaking = false }
            }
        }
        defer {
            renewal.finish()
            save.cancel()
            deadline.cancel()
        }
        testClock.advance(by: stopAt - testClock.now + .milliseconds(100))
        for _ in 0..<50 where stoppedAt == nil {
            await Task.yield()
        }
        #expect(!speaking)
        let stopped = try #require(stoppedAt)
        #expect(stopped < savedEnd)
        renewal.yield(savedEnd + .seconds(30))
        renewal.finish()
        await save.value
        #expect(!deadline.canSpeak, "a late renewal cannot revive the phrase")
    }

    @MainActor
    @Test func expiredInitialReservationCannotBeRevivedByLateRenewal() {
        let testClock = TestDeadlineClock()
        let deadline = SpeechDeadline(clock: testClock.clock)
        let expiredAt = testClock.now + .seconds(1)
        var stopCount = 0
        testClock.advance(by: .seconds(2))
        deadline.saved(until: expiredAt) { stopCount += 1 }
        #expect(stopCount == 1)
        #expect(!deadline.canSpeak)
        deadline.saved(until: testClock.now + .seconds(30)) { stopCount += 1 }
        #expect(stopCount == 2)
        #expect(!deadline.canSpeak, "a late renewal cannot revive an already-expired initial save")
    }
}
