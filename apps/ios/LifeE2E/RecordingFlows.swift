import XCTest

/// VR1: a recording an answer cites plays where its link unfolds, from the paired voice server (the fake one, answering
/// with the server's wire fixtures): a turn as a read-along whose speed he picks, a conversation whole.
@MainActor internal final class VR1CitedRecordingPlaysTests: FlowTest {
    /// The clip's player and the conversation's, each with its speed.
    private static let players = 2

    internal func testACitedTurnAndConversationPlay() {
        launch("VR1")
        askLife()
        let turn = app.links["this morning"]
        appears(turn, "the cited turn's link")
        turn.tap()
        poll("the turn's clip asked of the voice server") {
            self.calls().contains { $0["voice"] as? String == "/turns/clip" }
        }
        let speed = app.buttons["Speed 1 times"]
        appears(speed, "the clip's speed")
        speed.tap()
        appears(app.buttons["Speed 1.5 times"], "the faster speed, picked")
        app.buttons["Play"].firstMatch.tap()
        appears(app.buttons["Pause"].firstMatch, "the clip playing")

        let conversation = app.links["your talk about the plumber"]
        appears(conversation, "the cited conversation's link")
        conversation.tap()
        appears(app.staticTexts["The recording"], "the conversation's player")
        // His pick holds for the next recording too.
        poll("both players at his speed") {
            self.app.buttons.matching(NSPredicate(format: "label == %@", "Speed 1.5 times")).count == Self.players
        }
        XCTAssertTrue(calls().contains { ($0["voice"] as? String)?.hasPrefix("/conversations/") == true })
        XCTAssertTrue(answers().isEmpty)
    }

    deinit {}
}
