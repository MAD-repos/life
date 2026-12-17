import XCTest

/// TL2: a timeline says what each event came to and what lies before it; a second event of a day says its time alone, or
/// nothing when it has none, yet VoiceOver always says the day; a row's matter ref still opens. No model.
@MainActor internal final class TL2TimelineStatesTests: FlowTest {
    /// The smallest tap target, in points (`Metrics.tapTarget`).
    private static let tapTarget: CGFloat = 44

    internal func testATimelineSaysItsStatesAndStretches() {
        launch("TL2")
        askLife("What happened with my parcel?")
        let row: (String) -> XCUIElement = { words in
            self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
        }
        appears(row("Delivery failed, no one at the door, failed"), "the failed delivery")
        let found: XCUIElement = row("Found at the wrong depot, what happened before it is unclear")
        let sent: XCUIElement = app.buttons.matching(
            NSPredicate(format: "label CONTAINS %@", "Sent back out, succeeded")
        ).firstMatch
        appears(found, "the event after an unclear gap")
        appears(sent, "the second event of that day")
        XCTAssertTrue(sent.label.contains("19"), "its day is said though not shown again: \(sent.label)")
        appears(row("New delivery, waiting, Between 10 and noon, not happened yet"), "the one still to come")
        // The shortest row there is, one line with no date shown: still a full tap target.
        XCTAssertGreaterThanOrEqual(sent.frame.height, Self.tapTarget, "the one-line row's tap target")
        sent.tap()
        appears(text("Getting the watch repaired"), "the matter's page")
    }

    deinit { _ = () }
}
