import XCTest

/// VR1: a recording an answer cites plays where its link unfolds, from the paired voice server (the fake one, answering
/// with the server's wire fixtures): a turn as a read-along whose speed he picks, then a conversation whole at that speed
/// (an answer's prose unfolds one link at a time, so the conversation takes the turn's place).
@MainActor internal final class VR1CitedRecordingPlaysTests: FlowTest {
    private static let half: Double = 0.5
    private static let middle: CGVector = .init(dx: half, dy: half)

    /// A link in a SwiftUI text has no activation point XCTest trusts; its frame's middle is on its words (one line).
    private static func tapMiddle(of link: XCUIElement) {
        link.coordinate(withNormalizedOffset: middle).tap()
    }

    internal func testACitedTurnAndConversationPlay() {
        launch("VR1")
        askLife()
        let turn: XCUIElement = app.links["this morning"]
        appears(turn, "the cited turn's link")
        Self.tapMiddle(of: turn)
        poll("the turn's clip asked of the voice server") {
            self.calls().contains { $0["voice"] as? String == "/turns/clip" }
        }
        let speed = app.buttons["Speed 1 times"]
        appears(speed, "the clip's speed")
        speed.tap()
        appears(app.buttons["Speed 1.5 times"], "the faster speed, picked")
        app.buttons["Play"].firstMatch.tap()
        appears(app.buttons["Pause"].firstMatch, "the clip playing")

        let conversation = app.links["the plumber talk"]
        appears(conversation, "the cited conversation's link")
        Self.tapMiddle(of: conversation)
        appears(app.staticTexts["The recording"], "the conversation's player")
        // His pick holds for the next recording too.
        appears(app.buttons["Speed 1.5 times"], "the conversation at his speed")
        app.buttons["Play"].firstMatch.tap()
        appears(app.buttons["Pause"].firstMatch, "the conversation playing")
        XCTAssertTrue(calls().contains { ($0["voice"] as? String)?.hasPrefix("/conversations/") == true })
        XCTAssertTrue(answers().isEmpty)
    }

    /// A clip he left paused in an earlier answer still holds the player: the conversation's Play takes it over.
    internal func testAConversationTakesOverAClipLeftPaused() {
        launch("VR1")
        askLife()
        let turn: XCUIElement = app.links["this morning"]
        appears(turn, "the cited turn's link")
        Self.tapMiddle(of: turn)
        appears(app.buttons["Play"].firstMatch, "the clip's Play")
        app.buttons["Play"].firstMatch.tap()
        appears(app.buttons["Pause"].firstMatch, "the clip playing")
        app.buttons["Pause"].firstMatch.tap()
        appears(app.buttons["Play"].firstMatch, "the clip paused")

        askLife()
        let talks: XCUIElementQuery = app.links.matching(identifier: "the plumber talk")
        poll("the second answer") { talks.count > 1 }
        Self.tapMiddle(of: talks.element(boundBy: talks.count - 1))
        appears(app.staticTexts["The recording"], "the conversation's player")
        let plays: XCUIElementQuery = app.buttons.matching(identifier: "Play")
        poll("both players") { plays.count > 1 }
        plays.element(boundBy: plays.count - 1).tap()
        appears(app.buttons["Pause"].firstMatch, "the conversation playing")
    }

    deinit {}
}
