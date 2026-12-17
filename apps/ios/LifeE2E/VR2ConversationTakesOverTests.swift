import XCTest

/// VR2: a clip he left paused in an earlier answer still holds the player: a cited conversation's Play takes it over. The
/// clip is 30 s long, so it can't end by itself before the pause.
@MainActor internal final class VR2ConversationTakesOverTests: FlowTest {
    internal func testAConversationTakesOverAClipLeftPaused() {
        launch("VR2")
        askLife()
        let turn: XCUIElement = app.links["this morning"]
        appears(turn, "the cited turn's link")
        tapMiddle(of: turn)
        let play: XCUIElement = app.buttons["Play"].firstMatch
        let pause: XCUIElement = app.buttons["Pause"].firstMatch
        appears(play, "the clip's Play")
        tapAtRest(play)
        appears(pause, "the clip playing")
        tapAtRest(pause)
        vanishes(pause, "the clip paused")

        askLife()
        let talks: XCUIElementQuery = app.links.matching(identifier: "the plumber talk")
        poll("the second answer") { talks.count > 1 }
        let talk: XCUIElement = talks.element(boundBy: talks.count - 1)
        tapMiddle(of: talk)
        appears(app.staticTexts["The recording"], "the conversation's player")
        let plays: XCUIElementQuery = app.buttons.matching(identifier: "Play")
        poll("both players") { plays.count > 1 }
        tapAtRest(plays.element(boundBy: plays.count - 1))
        appears(pause, "the conversation playing")
        XCTAssertGreaterThan(pause.frame.minY, talk.frame.maxY, "the conversation plays, not the earlier clip")
    }

    deinit {}
}
