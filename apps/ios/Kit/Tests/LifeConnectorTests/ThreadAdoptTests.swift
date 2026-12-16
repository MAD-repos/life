@testable import LifeCache
@testable import LifeThreadState
@testable import LifeTransport
@testable import LifeWire
import Foundation
import Synchronization
import Testing
import Wire

private let reply = #"{"kind":"reply","entry":4,"text":"Done.","refs":[],"acts":[]}"#

private func record(_ id: Int, words: String, answer: String) throws -> ThreadWireEntry {
    let fields: [String: Any] = [
        "id": id, "at": ISO8601DateFormatter().string(from: Date()), "words": words, "answer": answer, "handed": [],
        "reactions": [], "refs": [],
    ]
    return try JSONDecoder.wire.decode(ThreadWireEntry.self, from: JSONSerialization.data(withJSONObject: fields))
}

/// Regression thread-row-keeps-identity-on-adopt: a read adopting his answered ask swapped its row's id for Life's, so the
/// row was rebuilt (a note typed in it lost) and the scroll had to be retargeted. The row keeps its id, across launches.
@MainActor @Test func threadRowKeepsIdentityOnAdopt() async throws {
    let life = FakeLife()
    life.asked = { _ in reply }
    let cache = ReadCache(directory: FileManager.default.temporaryDirectory.appending(path: "adopt-\(UUID())"))
    let thread = LifeThread(api: life, cache: cache)
    let id = try #require(thread.ask("Hello", screen: MainSessionScreen()))
    let deadline = ContinuousClock.now + .seconds(10)
    while thread.entries.first?.phase != .answered, ContinuousClock.now < deadline {
        try await Task.sleep(for: .milliseconds(1))
    }
    try #require(thread.entries.first?.phase == .answered)
    let rows: [String] = thread.timeline(calendar: .current).lines.map(\.id)
    #expect(rows.contains(id.uuidString))
    thread.adopt([try record(4, words: "Hello", answer: "Done.")])
    #expect(thread.timeline(calendar: .current).lines.map(\.id) == rows)
    #expect(thread.entries.map(\.id) == [id])
    #expect(thread.scroll.target == .follow(id))
    #expect(LifeThread(api: life, cache: cache).entries.map(\.id) == [id])
}

/// A thread cache saved before row ids were kept still opens, whole.
@MainActor @Test func aCacheSavedBeforeRowIDsStillOpens() throws {
    let cache = ReadCache(directory: FileManager.default.temporaryDirectory.appending(path: "adopt-\(UUID())"))
    // The cache as an earlier build wrote it: its own encoder, no `rowIDs` key.
    let wire = String(decoding: try JSONEncoder().encode([record(4, words: "Hi", answer: "Yes.")]), as: UTF8.self)
    cache.store(#"{"pending":[],"wire":\#(wire)}"#, key: "thread")
    #expect(LifeThread(api: FakeLife(), cache: cache).entries.map(\.entry) == [4])
}

@MainActor @Test(arguments: [MCPError.timedOut, .streamDropped])
internal func droppedAskReattachesWithoutForegroundChange(_ failure: MCPError) async throws {
    let life: FakeLife = FakeLife()
    let thread: LifeThread = LifeThread(api: life)
    life.asked = { _ in throw failure }
    let id: UUID = try #require(thread.ask("Hello", screen: MainSessionScreen()))
    try await until { thread.live[id]?.stage == .reconnecting }
    #expect(thread.entries.first?.phase == .sending)
    life.asked = { _ in reply }
    try await until { thread.entries.first?.answer == "Done." }
    let keys: [String?] = life.askedKeys.withLock { $0 }
    #expect(keys.count == 2 && keys[0] == keys[1])
}

@MainActor @Test internal func droppedAskSettlesByKeyFromHistoryBeforeRetry() async throws {
    let life: FakeLife = FakeLife()
    let thread: LifeThread = LifeThread(api: life)
    life.asked = { _ in throw MCPError.streamDropped }
    let id: UUID = try #require(thread.ask("Hello", screen: MainSessionScreen()))
    var finished: ThreadWireEntry = try record(4, words: "Hello", answer: "Done.")
    finished.askKey = thread.entries.first?.key
    thread.refreshConversation = { [weak thread] in thread?.adopt([finished]) }
    try await until { thread.entries.first?.answer == "Done." }
    #expect(thread.entries.count == 1 && thread.entries.first?.id == id)
    #expect(life.askedKeys.withLock { $0.count } == 1)
}

@MainActor @Test internal func stopDuringReconnectDoesNotResubmit() async throws {
    let life: FakeLife = FakeLife()
    let thread: LifeThread = LifeThread(api: life)
    life.asked = { _ in throw MCPError.streamDropped }
    let id: UUID = try #require(thread.ask("Hello", screen: MainSessionScreen()))
    try await until { thread.live[id]?.stage == .reconnecting }
    await thread.stop()
    await thread.sendWaiting(screen: MainSessionScreen())
    #expect(thread.entries.first?.phase == .stopped)
    #expect(life.askedKeys.withLock { $0.count } == 2)
}
