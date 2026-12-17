import XCTest

@MainActor final class ComposerMotionTests: FlowTest {
    deinit { /* FlowTest tears down the app. */  }

    func testPreviewsStayPutThroughWrappingAndCorrection() {
        let short = "Please bring"
        let wrapped = "Please bring the blue notebook from the kitchen and leave it on my desk"
        let corrected = "Please bring the green notebook"
        let final = corrected + "."
        app.launchEnvironment["E2E_COMPOSER_WORDS"] = [short, wrapped, corrected, final].joined(separator: "\n")
        launch("Steer")
        appears(field, "composer")
        tapAtRest(app.buttons["Dictate"])
        let stop = app.buttons["Stop dictating"]
        appears(stop, "stop key")
        comesToRest(stop)
        let key = stop.frame
        var first: CGRect?
        for (index, words) in [short, wrapped, corrected].enumerated() {
            step(index)
            let preview = app.staticTexts[words].firstMatch
            appears(preview, "preview: \(words)")
            let frame = preview.frame
            print("Preview \(words) \(frame) Stop \(stop.frame)")
            if let first {
                XCTAssertEqual(frame.minX, first.minX, accuracy: 1)
                XCTAssertEqual(frame.minY, first.minY, accuracy: 1)
            } else {
                first = frame
            }
            XCTAssertLessThanOrEqual(frame.maxY, key.minY)
            XCTAssertEqual(stop.frame.midY, key.midY, accuracy: 1)
        }
        stop.tap()
        step(0)
        poll("completed draft") { field.value as? String == final }
        XCTAssertFalse(calls().contains { $0["tool"] as? String == "ask_life" })
        tapAtRest(app.buttons["Dictate"])
        appears(app.staticTexts[short].firstMatch, "second run")
        XCTAssertTrue(app.staticTexts[final].firstMatch.exists)
        app.buttons["Cancel dictation"].tap()
        poll("cancel preserves the draft") { field.value as? String == final }
    }
}
