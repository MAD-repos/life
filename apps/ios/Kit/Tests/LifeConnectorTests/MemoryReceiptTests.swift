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

/// Turn 1523 (17 Dec 2026): a write that landed shows its writer's line; Life's stored receipt survives any reload.
@MainActor @Test func everyConfirmedChangeIsOnTheReceiptAndLifesStoredReceiptWins() async throws {
    let life = FakeLife()
    life.asked = { _ in
        #"{"kind":"reply","entry":5,"text":"Done","refs":[],"acts":[{"kind":"done","what":"Added project \"Tidy cards\""},{"kind":"done"}]}"#
    }
    let thread = LifeThread(api: life)
    thread.ask("Tidy the test cards", screen: MainSessionScreen())
    try await until { thread.entries.first?.phase == .answered }
    let entry = try #require(thread.entries.first)
    #expect(entry.memoryReceipt == MemoryReceipt(words: [], changes: [#"Added project "Tidy cards""#]))
    var record = try wireEntry(5, words: entry.words, answer: entry.answer)
    record.askKey = UUID().uuidString
    record.memoryReceipt = MemoryReceipt(words: [], changes: ["Dropped a matter"])
    thread.adopt([record])
    #expect(thread.entries.first?.memoryReceipt?.changes == ["Dropped a matter"])
}

@Test func aReceiptCachedBeforeChangesReadsWithNone() throws {
    let old = try JSONDecoder().decode(MemoryReceipt.self, from: Data(#"{"words":["No ice"]}"#.utf8))
    #expect(old == MemoryReceipt(words: ["No ice"]) && !old.isEmpty)
    #expect(MemoryReceipt(words: [], changes: []).isEmpty)
    #expect(MemoryReceipt(acts: [.done(matter: nil), .setting]) == nil)
    let mixed = MemoryReceipt(acts: [
        .done(matter: nil, savedWords: "Window seat", what: "Saved to memory"),
        .done(matter: nil, what: #"Added to-do "Milk""#),
        .done(matter: nil, what: "Dropped a matter"),
    ])
    #expect(mixed == MemoryReceipt(words: ["Window seat"], changes: [#"Added to-do "Milk""#, "Dropped a matter"]))
}
