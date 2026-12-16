import CaptureTypes
import Foundation
import PendantProtocol
import Testing
import Timeline

@testable import Capture

@Test func pressGateDeduplicatesStaleReplayedAndDuplicatePressesAndHandlesRebootReset() {
    let phone: Int64 = 1_790_000_000_000
    func press(at stamp: Int64?, count: UInt64, event: ButtonEvent = .short) -> ButtonStatus {
        ButtonStatus(event: event, eventTimestampMillis: stamp.map(UInt64.init), shortPressesSinceBoot: count)
    }
    var gate = PressGate()
    // 1. Stale press replayed at connect -> rejected.
    #expect(
        gate.accept(
            press(at: phone - 3_600_000, count: 2), previousPresses: nil, clockOffsetMillis: nil,
            receivedAtMillis: phone)
            == nil)
    // 2. Live press on first status -> accepted with clock offset correction.
    let first: CaptureInstant? = gate.accept(
        press(at: phone + 3_000, count: 2), previousPresses: nil, clockOffsetMillis: 3_000, receivedAtMillis: phone)
    #expect(first == CaptureInstant(millis: phone))
    // 3. Duplicate notification on same connection (same counter, even within liveMillis) -> rejected.
    #expect(
        gate.accept(
            press(at: phone + 3_000, count: 2), previousPresses: 2, clockOffsetMillis: 3_000,
            receivedAtMillis: phone + 500) == nil)
    // 4. Reconnect replay of the same press (previousPresses == nil, same stamp/counter) -> rejected.
    #expect(
        gate.accept(
            press(at: phone + 3_000, count: 2), previousPresses: nil, clockOffsetMillis: 3_000,
            receivedAtMillis: phone + 2_000) == nil)
    // 5. Long press -> never accepted as a short-press trigger.
    #expect(
        gate.accept(
            press(at: phone + 4_000, count: 3, event: .long), previousPresses: 2, clockOffsetMillis: nil,
            receivedAtMillis: phone + 4_000) == nil)
    // 6. Second distinct short press (counter rises) -> accepted.
    let second: CaptureInstant? = gate.accept(
        press(at: phone + 10_000, count: 3), previousPresses: 2, clockOffsetMillis: nil,
        receivedAtMillis: phone + 10_200)
    #expect(second == CaptureInstant(millis: phone + 10_000))
    // 7. Reboot counter reset (counter drops to 1 with fresh unseen stamp) -> accepted.
    let afterReboot: CaptureInstant? = gate.accept(
        press(at: phone + 60_000, count: 1), previousPresses: 3, clockOffsetMillis: nil,
        receivedAtMillis: phone + 60_100)
    #expect(afterReboot == CaptureInstant(millis: phone + 60_000))
}

@Test func onlyALivePressPassesPressClock() {
    let phone: Int64 = 1_790_000_000_000
    func press(at stamp: Int64?, count: UInt64) -> ButtonStatus {
        ButtonStatus(event: .short, eventTimestampMillis: stamp.map(UInt64.init), shortPressesSinceBoot: count)
    }
    #expect(PressClock.isLive(press(at: phone - 600, count: 2), previousPresses: nil, receivedAtMillis: phone))
    #expect(PressClock.isLive(press(at: nil, count: 3), previousPresses: 2, receivedAtMillis: phone))
    #expect(
        !PressClock.isLive(press(at: phone - 3_600_000, count: 2), previousPresses: nil, receivedAtMillis: phone),
        "an old press replayed at connect")
    #expect(
        !PressClock.isLive(press(at: phone - 200, count: 2), previousPresses: 2, receivedAtMillis: phone),
        "duplicate counter on the same connection is never live even within liveMillis")
    #expect(!PressClock.isLive(press(at: nil, count: 2), previousPresses: 2, receivedAtMillis: phone))
}

@Test func onlyAFreshShortPressMeasuresTheClock() {
    let phone: Int64 = 1_790_000_000_000
    func press(_ event: ButtonEvent, at stamp: Int64, count: UInt64) -> ButtonStatus {
        ButtonStatus(event: event, eventTimestampMillis: UInt64(stamp), shortPressesSinceBoot: count)
    }
    // The RTC runs 4 s fast.
    #expect(
        PressClock.offset(press(.short, at: phone + 4000, count: 3), previousPresses: 2, receivedAtMillis: phone)
            == 4000)
    #expect(
        PressClock.offset(press(.short, at: phone - 3_600_000, count: 3), previousPresses: nil, receivedAtMillis: phone)
            == nil, "the first status of a connection may replay an old press")
    #expect(
        PressClock.offset(press(.short, at: phone + 4000, count: 3), previousPresses: 3, receivedAtMillis: phone) == nil
    )
    #expect(
        PressClock.offset(press(.long, at: phone + 4000, count: 3), previousPresses: 2, receivedAtMillis: phone) == nil)
    #expect(
        PressClock.offset(press(.short, at: phone + 300, count: 3), previousPresses: 2, receivedAtMillis: phone) == nil,
        "under a second is latency, not drift")
    #expect(PressClock.offset(press(.short, at: 1000, count: 3), previousPresses: 2, receivedAtMillis: phone) == nil)
}
