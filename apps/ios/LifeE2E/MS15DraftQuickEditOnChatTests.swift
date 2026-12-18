import XCTest

/// MS15: the chat page is the draft's richest place (plan 2026-12-18-unified-draft, decision 8). Ben's chat page shows
/// the draft's quick edits and "Change something…" as its card does; a quick edit answers the draft's own card with
/// `revise` and its words (`answer_request_for_owner`), never Ask Life. Life's next read has the card being redone
/// ("Updating reply…" in Send's place), then the card that revised it, its new words on the chat page. Made-up people
/// and chats only; every read is the server's (`read_messaging_chat_page_draft_quick_edits`, `_revising`, `_revised`).
@MainActor internal final class MS15DraftQuickEditOnChatTests: FlowTest {
    private static let card = "dec_000000000001"

    internal func testAQuickEditOnTheChatPageRevisesTheDraftsCard() {
        launch("MS15")
        tap(AID.messagingTab)
        appears(element(AID.chatRow), "the chat list")
        app.descendants(matching: .any).matching(identifier: AID.chatRow).firstMatch.tap()
        appears(element(AID.chatPage), "the chat page")
        appears(app.staticTexts["Life drafted this"], "Life's draft")
        let shorter: XCUIElement = app.buttons["Shorter"]
        appears(shorter, "the draft's quick edit, on its chat page")
        appears(app.buttons["Warmer"], "its other quick edit")
        appears(element(AID.askChange(Self.card)), "Change something…, on its chat page")
        shot("chat page with quick edits")
        shorter.tap()
        poll("one revise answer on the draft's own card") {
            self.answers().contains {
                $0["ref"] as? String == Self.card && $0["revise"] as? String == "Shorter"
                    && ($0["options"] as? [String])?.isEmpty == true && $0["outcome"] as? String == "answered"
            }
        }
        XCTAssertTrue(
            calls().allSatisfy { $0["tool"] as? String != "ask_life" }, "a quick edit on the chat page never asks Life")
        // Life's next read: the card is being redone, Send waits.
        appears(text("Updating reply…"), "the draft being redone, in Send's place")
        appears(text("“Shorter”"), "his change over the draft")
        // The card that revised it takes its place.
        step(2)
        appears(app.staticTexts["See you at 8!"], "the revised draft, on its chat page")
        appears(element(AID.askAnswer("dec_000000000002", "send")), "the revised draft's Send")
        XCTAssertFalse(text("Updating reply…").exists, "no longer redoing")
        shot("chat page after the revise")
        XCTAssertEqual(answers().count, 1, "one answer, the revise")
    }

    /// The screen as it is now, kept with the run.
    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        (shot.name, shot.lifetime) = (name, .keepAlways)
        add(shot)
    }

    deinit { _ = () }
}
