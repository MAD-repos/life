@testable import LifeThreadState
import Foundation
import LifeWire
import Synchronization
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

@MainActor @Test func failedAndStoppedTurnsAdoptAuthoritativeWriteReceiptsOnRefresh() async throws {
    let receipt = MemoryReceipt(words: ["No ice"], changes: [#"Added project "Tidy cards""#])

    // Failed turn (server returned error with entry number): adopts receipt across refreshes, ignores unrelated keys.
    let failedLife = FakeLife()
    failedLife.asked = { _ in #"{"kind":"error","entry":11,"error":"Timed out"}"# }
    let failedThread = LifeThread(api: failedLife)
    failedThread.ask("Tidy the test cards", screen: MainSessionScreen())
    try await until { failedThread.entries.first?.phase == .failed }
    let failedEntry = try #require(failedThread.entries.first)
    #expect(failedEntry.memoryReceipt == nil)

    var unrelated = try wireEntry(12, words: "Other ask", error: "Timed out")
    unrelated.askKey = UUID().uuidString
    unrelated.memoryReceipt = receipt
    failedThread.adopt([unrelated])
    #expect(failedThread.entries.first(where: { $0.id == failedEntry.id })?.memoryReceipt == nil)

    var failedRecord = try wireEntry(11, words: failedEntry.words, error: "Timed out")
    failedRecord.askKey = failedEntry.key
    failedRecord.memoryReceipt = receipt
    for _ in 0..<2 {
        failedThread.adopt([failedRecord])
        let current = try #require(failedThread.entries.first(where: { $0.id == failedEntry.id }))
        #expect(current.phase == .failed && current.memoryReceipt == receipt)
    }

    // Stopped turn (cancelled before error/reply): adopts receipt by matching askKey and keeps .stopped status.
    let stoppedLife = FakeLife()
    let started = Mutex(false)
    let (stream, release) = AsyncStream<Void>.makeStream()
    stoppedLife.asked = { _ in
        let wasStarted = started.withLock { value in
            defer { value = true }
            return value
        }
        guard !wasStarted else { return "{}" }
        for await _ in stream {
            // Drained: only its end matters.
        }
        throw MCPError.cancelled
    }
    let stoppedThread = LifeThread(api: stoppedLife)
    stoppedThread.ask("Add milk then stop", screen: MainSessionScreen())
    try await until { started.withLock { $0 } }
    await stoppedThread.stop()
    release.finish()
    try await until { stoppedThread.entries.first?.phase == .stopped }
    let stoppedEntry = try #require(stoppedThread.entries.first)
    #expect(stoppedEntry.memoryReceipt == nil)

    var otherStopped = try wireEntry(22, words: "Unrelated")
    otherStopped.askKey = UUID().uuidString
    otherStopped.memoryReceipt = receipt
    stoppedThread.adopt([otherStopped])
    #expect(stoppedThread.entries.first(where: { $0.id == stoppedEntry.id })?.memoryReceipt == nil)

    var stoppedRecord = try wireEntry(21, words: stoppedEntry.words)
    stoppedRecord.askKey = stoppedEntry.key
    stoppedRecord.memoryReceipt = receipt
    for _ in 0..<2 {
        stoppedThread.adopt([stoppedRecord])
        let current = try #require(stoppedThread.entries.first(where: { $0.id == stoppedEntry.id }))
        #expect(current.phase == .stopped && current.memoryReceipt == receipt)
    }
}
