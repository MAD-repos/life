@testable import LifeTransport
import Foundation
import Testing

/// The events the bytes of `text` completed.
private func feed(_ text: String, to parser: inout SSEParser) -> [String] {
    Data(text.utf8).compactMap { parser.feed($0) }
}

@Test func anEventIsItsDataLinesJoinedAndEndedByABlankLine() {
    var parser = SSEParser()
    // Split anywhere: mid-line, mid-keyword, between the two newlines.
    let events = ["data: one\n", "\nda", "ta: two\r\ndata:three\n", "\n"].flatMap { feed($0, to: &parser) }
    #expect(events == ["one", "two\nthree"])
}

@Test func commentsAndOtherFieldsAreSkipped() {
    var parser = SSEParser()
    #expect(feed(": keep-alive\n\nevent: message\nid: 4\ndata: {\"a\":1}\n\n", to: &parser) == [#"{"a":1}"#])
}

@Test func anEventCutBeforeItsBlankLineIsNeverGiven() {
    var parser = SSEParser()
    #expect(feed("data: whole\n\ndata: half\n", to: &parser) == ["whole"])
}
