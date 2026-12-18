import XCTest

/// MS14: one draft everywhere (plan 2026-12-18-unified-draft). His hand edit of a draft on its matter page keeps the same
/// card (`kind: "edited"`, the same ref, a new `cardVersion`); its chat page then shows that card, and its Send there
/// sends it once. Edited, the draft says "Your own words" once on the chat, card and matter pages, and its card page has
/// one ••• (the draft's). Made-up people and chats only. Step 1's chat page is the server's edited page
/// (`read_messaging_chat_page_draft_edited.json`): his words end its last bubble.
@MainActor internal final class MS14DraftEditedOnMatterSendsFromChatTests: FlowTest {
    private static let card = "dec_000000000001"

    internal func testADraftEditedOnItsMatterSendsFromItsChat() {
        launch("MS14")
        // The matter, opened from Life's answer.
        askLife("How is the quote going?")
        let opens: XCUIElement = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Quote sent")).firstMatch
        appears(opens, "the row that opens its matter")
        opens.tap()
        appears(text("Life’s draft · not sent"), "the matter's draft, its minimal header")
        // His hand edit, from the matter: the one field takes the draft's words.
        tap(AID.draftEdit(Self.card))
        let rows: XCUIElement = element(AID.askHandEdit(Self.card))
        appears(rows, "the draft's words in the field")
        app.typeText(" Thanks!")
        // While he edits, the field's send is the one primary: the draft's own Send dims and waits.
        XCTAssertFalse(element(AID.askAnswer(Self.card, "send")).isEnabled, "one primary while he edits")
        let send: XCUIElement = app.buttons["Send"]
        appears(send, "the field's Send")
        send.tap()
        poll("his edit, one answer on the same card") {
            self.answers().contains {
                $0["ref"] as? String == Self.card && ($0["options"] as? [String])?.isEmpty == true
            }
        }
        // Life's next read has the edited card; its chat page shows it, with the same Send.
        step(1)
        goBack("the matter's page")
        tap(AID.messagingTab)
        appears(element(AID.chatRow), "the chat list")
        app.descendants(matching: .any).matching(identifier: AID.chatRow).firstMatch.tap()
        appears(element(AID.chatPage), "the chat page")
        // His words once: "Your own words" heads it, never "Life drafted this" over it.
        appears(app.staticTexts["Your own words"], "the same draft, on its chat, his own words")
        XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label == %@", "Your own words")).count, 1)
        XCTAssertFalse(app.staticTexts["Life drafted this"].exists, "one provenance on the chat page")
        appears(
            app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Table is at 8 Thanks!")).firstMatch,
            "his edited words, on its chat"
        )
        shot("chat page")
        // Its card, from the draft's •••: one ••• on it, the draft's own, and his own words once.
        tap(AID.draftMore(Self.card))
        let seeCard: XCUIElement = app.buttons["See card"]
        appears(seeCard, "See card, in the draft's •••")
        seeCard.tap()
        appears(app.staticTexts["Can you come Friday? Thanks!"], "the edited card's page")
        appears(element(AID.draftMore(Self.card)), "the draft's own •••")
        XCTAssertFalse(element(AID.askMoreMenu).exists, "no second ••• at the top of a draft's card")
        XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label == %@", "Your own words")).count, 1)
        XCTAssertFalse(app.staticTexts["Life drafted this"].exists, "one provenance on the card page")
        shot("card page")
        goBack("the card's page")
        let draftSend: XCUIElement = element(AID.askAnswer(Self.card, "send"))
        appears(draftSend, "its Send on the chat page")
        draftSend.tap()
        poll("sent once, from the chat page") {
            self.sends().filter { ($0["options"] as? [String]) == ["send"] }.count == 1
        }
        // Its matter, read again: his own words, once, and "not sent" while Life's read says it waits.
        app.buttons["BackButton"].firstMatch.tap()
        tap(AID.lifeTab)
        opens.tap()
        appears(text("Your own words · not sent"), "the matter's edited draft, its one header")
        XCTAssertFalse(text("Life’s draft").exists, "one provenance on the matter page")
        shot("matter page")
    }

    /// The screen as it is now, kept with the run.
    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        (shot.name, shot.lifetime) = (name, .keepAlways)
        add(shot)
    }

    deinit { _ = () }
}
