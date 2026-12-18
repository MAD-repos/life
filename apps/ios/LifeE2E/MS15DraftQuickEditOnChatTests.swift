import XCTest

/// MS15: the chat page is the draft's richest place (plan 2026-12-18-unified-draft, decision 8). Ben's chat page shows
/// the draft's quick edits and "Change something…" as its card does, and each answers the draft's own card with
/// `revise`, its words and the `cardVersion` he saw (`answer_request_for_owner`), never Ask Life. A chip tapped after a
/// Send that didn't go is a new answer: the draft shows it being redone, never sending. "Change something…" keeps the
/// draft in view while he types. Made-up people and chats only; every read is the server's
/// (`read_messaging_chat_page_draft_quick_edits`, `_revising`, `_revised`).
@MainActor internal final class MS15DraftQuickEditOnChatTests: FlowTest {
    private static let card = "dec_000000000001"
    private static let revised = "dec_000000000002"

    private func revise(of ref: String, _ words: String) -> [String: Any]? {
        answers().first { $0["ref"] as? String == ref && $0["revise"] as? String == words }
    }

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
        // His Send doesn't go: the draft stays, open, with why.
        tap(AID.askAnswer(Self.card, "send"))
        poll("his Send, answered not sent") {
            self.answers().contains { $0["ref"] as? String == Self.card && $0["outcome"] as? String == "not_sent" }
        }
        appears(shorter, "the quick edit, still there after a Send that didn't go")
        shorter.tap()
        poll("one revise answer on the draft's own card, on the version he saw") {
            self.revise(of: Self.card, "Shorter").map {
                ($0["options"] as? [String])?.isEmpty == true && $0["outcome"] as? String == "answered"
                    && $0["cardVersion"] as? String == "06903de92fbba834"
            } == true
        }
        XCTAssertTrue(
            calls().allSatisfy { $0["tool"] as? String != "ask_life" }, "a quick edit on the chat page never asks Life")
        // Life's next read: the card is being redone, Send waits; his earlier Send no longer says where it stands.
        appears(text("Updating reply…"), "the draft being redone, in Send's place")
        appears(text("“Shorter”"), "his change over the draft")
        XCTAssertFalse(text("Sending").exists, "a change is never shown as a send")
        // The card that revised it takes its place.
        step(2)
        appears(app.staticTexts["See you at 8!"], "the revised draft, on its chat page")
        appears(element(AID.askAnswer(Self.revised, "send")), "the revised draft's Send")
        XCTAssertFalse(text("Updating reply…").exists, "no longer redoing")
        shot("chat page after the revise")
        // "Change something…": the composer asks what to change, and the draft stays in view meanwhile.
        tap(AID.askChange(Self.revised))
        appears(text("Changing draft"), "the composer, saying what to change")
        XCTAssertTrue(app.staticTexts["See you at 8!"].exists, "the draft stays in view while he says what to change")
        // The composer's send is the one primary meanwhile: the draft's own Send is dimmed or out of view.
        let draftSend: XCUIElement = element(AID.askAnswer(Self.revised, "send"))
        XCTAssertFalse(draftSend.exists && draftSend.isEnabled, "one primary while he changes it")
        app.typeText("Mention Friday")
        let send: XCUIElement = app.buttons["Send"]
        appears(send, "the composer's Send")
        send.tap()
        poll("his change, a revise on the revised card, on the version he saw") {
            self.revise(of: Self.revised, "Mention Friday").map {
                $0["outcome"] as? String == "answered" && $0["cardVersion"] as? String == "7c783bfa4ff43606"
            } == true
        }
        XCTAssertTrue(calls().allSatisfy { $0["tool"] as? String != "ask_life" }, "never Ask Life")
    }

    /// The screen as it is now, kept with the run.
    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        (shot.name, shot.lifetime) = (name, .keepAlways)
        add(shot)
    }

    deinit { _ = () }
}
