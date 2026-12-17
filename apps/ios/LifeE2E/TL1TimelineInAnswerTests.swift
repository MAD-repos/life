import XCTest

/// TL1: a timeline draws its events in time order (one written out of order among them); a row's message ref unfolds
/// under the answer as evidence, a row's matter ref opens that matter's page. No model.
@MainActor internal final class TL1TimelineInAnswerTests: FlowTest {
    internal func testATimelineDrawsInTimeOrderAndItsRefOpens() {
        launch("TL1")
        askLife("How did the watch repair go?")
        let row: (String) -> XCUIElement = { words in
            self.app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
        }
        let opens: XCUIElement = app.buttons.matching(
            NSPredicate(format: "label CONTAINS %@", "Shop quoted the repair")
        ).firstMatch
        appears(opens, "the row that opens its matter")
        let took: XCUIElement = app.buttons.matching(
            NSPredicate(format: "label CONTAINS %@", "Took the watch to the repair shop, succeeded")
        )
        .firstMatch
        let cancelled: XCUIElement = row("Second shop visit, cancelled")
        appears(took, "the first row, succeeded, its message ref a button")
        appears(cancelled, "the row written out of order, cancelled")
        XCTAssertLessThan(took.frame.minY, cancelled.frame.minY, "rows in time order")
        XCTAssertLessThan(cancelled.frame.minY, opens.frame.minY, "rows in time order")
        // A message ref unfolds as evidence under the answer (one `fetch`): the thread stays, no page opens.
        took.tap()
        poll("the message read") { self.calls().contains { $0["tool"] as? String == "fetch" } }
        XCTAssertTrue(took.exists, "still on the thread")
        XCTAssertFalse(text("Getting the watch repaired").exists, "no matter page")
        opens.tap()
        appears(text("Getting the watch repaired"), "the matter's page")
    }

    deinit { _ = () }
}
