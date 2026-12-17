import XCTest

/// Life works on something long: a quick question gets its answer meanwhile, and interrupted work is taken up again.
@MainActor final class C23LongWorkTests: FlowTest {
    func testAQuickQuestionIsAnsweredWhileTheWorkGoesOn() {
        launch("QuickQuestion")
        say("Compare the two offers")
        let working = text("Checking your schedule")
        appears(working, "the work under way")
        say("When is my flight?")
        let answer = text("Your flight is at 9:40")
        appears(answer, "the quick answer")
        let question = text("When is my flight?")
        XCTAssertGreaterThanOrEqual(answer.frame.minY, question.frame.maxY)
        XCTAssertTrue(app.buttons["Stop"].exists, "the comparison still runs")
        keep("quick-answer-while-working")
        vanishes(app.buttons["Stop"], "the comparison settled", within: 60)
        // Each answer stays under its own question.
        let comparison = text("The first offer is cheaper")
        appears(comparison, "the comparison")
        XCTAssertLessThanOrEqual(comparison.frame.minY, question.frame.minY)
        XCTAssertTrue(answer.exists)
        keep("both-answers")
    }

    func testInterruptedWorkOffersContinueAndIsNeverSentAgain() {
        launch("Interrupted")
        say("Compare the two offers")
        appears(text("Life restarted before it finished this."), "what happened")
        let resume = app.buttons["Continue"]
        appears(resume, "Continue")
        keep("interrupted")
        // His question is no retry: a tap on it sends nothing.
        text("Compare the two offers").tap()
        XCTAssertEqual(asks(), ["Compare the two offers"])
        resume.tap()
        appears(text("The first offer is cheaper"), "the answer to Continue")
        XCTAssertEqual(asks(), ["Compare the two offers", "Continue"])
        vanishes(resume, "Continue, once taken")
        keep("continued")
    }

    private func say(_ words: String) {
        appears(field, "the thread")
        field.tap()
        if !app.keyboards.firstMatch.waitForExistence(timeout: 3) { field.tap() }
        field.typeText(words)
        app.buttons["Send"].tap()
    }

    private func asks() -> [String] {
        calls().filter { $0["tool"] as? String == "ask_life" }.compactMap { $0["words"] as? String }
    }

    private func keep(_ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        (shot.name, shot.lifetime) = (name, .keepAlways)
        add(shot)
    }
}
