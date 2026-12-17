import XCTest

/// MS12: Messaging's search takes a whole word while its answers replace the list, and its clear button brings the list
/// back and puts the keyboard away.
@MainActor internal final class MS12SearchKeepsTypingTests: FlowTest {
    internal func testAWholeWordIsTyped() {
        launch("MS3")
        tap(AID.messagingTab)
        let field: XCUIElement = app.searchFields.firstMatch
        appears(field, "the search field")
        field.tap()
        app.typeText("B")
        appears(element(AID.chatSearch), "the answers in the list's place")
        app.typeText("en")
        poll("the whole word") { field.value as? String == "Ben" }
        app.buttons["Clear search"].tap()
        appears(element(AID.messagingList), "the chat list again")
        vanishes(app.keyboards.firstMatch, "the keyboard put away")
    }

    deinit { _ = () }
}
