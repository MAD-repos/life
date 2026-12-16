@testable import LifeThreadState
import LifeWire
import Foundation
import Testing

@MainActor @Test func onlyConfirmedMemoryWritesSurviveMatchingThreadReads() async throws {
    let life = FakeLife()
    life.asked = { _ in
        #"{"kind":"reply","entry":4,"text":"Saved to memory","refs":[],"acts":[{"kind":"done"},{"kind":"done","savedWords":"Window seat"},{"kind":"done","savedWords":"No ice"}]}"#
    }
    let thread = LifeThread(api: life)
    thread.ask("Remember my preferences", screen: MainSessionScreen())
    try await until { thread.entries.first?.phase == .answered }
    let entry = try #require(thread.entries.first)
    #expect(entry.memoryReceipt?.words == ["Window seat", "No ice"])
    var record = try wireEntry(4, words: entry.words, answer: entry.answer)
    record.askKey = entry.key
    for _ in 0..<2 {
        thread.adopt([record])
        #expect(thread.entries.first?.memoryReceipt?.words == entry.memoryReceipt?.words)
    }
    record.askKey = UUID().uuidString
    thread.adopt([record])
    #expect(thread.entries.first?.memoryReceipt?.words == nil)
}
