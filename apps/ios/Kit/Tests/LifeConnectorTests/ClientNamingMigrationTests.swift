@testable import LifeCache
@testable import LifeMessaging
@testable import LifeReadState
@testable import LifeThreadState
@testable import LifeTransport
@testable import LifeWire
import Foundation
import Synchronization
import Testing
import Wire

internal func freshNamingDefaults() throws -> (defaults: UserDefaults, suite: String) {
    let suite: String = "ClientNamingMigrationTests.\(UUID())"
    let defaults: UserDefaults = try #require(UserDefaults(suiteName: suite))
    defaults.removePersistentDomain(forName: suite)
    return (defaults, suite)
}

@MainActor @Test internal func threadCacheMigrationPreservesPendingAsksCodesDraftsAndReads() throws {
    let dir: URL = FileManager.default.temporaryDirectory.appending(path: "migrate-thread-\(UUID())")
    let cache: ReadCache = .init(directory: dir)
    defer { cache.clear() }
    let pendingSendingID: UUID = .init()
    let pendingOffID: UUID = .init()
    let pendingUnreachableID: UUID = .init()
    let askedAt: Date = .init(timeIntervalSince1970: 1_795_000_000)

    let keptObject: [String: Any] = savedAsks(pendingSendingID, pendingOffID, pendingUnreachableID)
    let keptData: Data = try JSONSerialization.data(withJSONObject: keptObject, options: [.sortedKeys])
    cache.store(try #require(String(data: keptData, encoding: .utf8)), key: "thread", asked: askedAt)

    // locked-thread-upgrade: a directory in place of the file makes a read fail deterministically.
    let url: URL = dir.appending(path: "thread.json")
    let held: URL = dir.appending(path: "held")
    try FileManager.default.moveItem(at: url, to: held)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false)
    let thread: LifeThread = .init(api: FakeLife(), cache: cache)
    thread.adopt([])
    try FileManager.default.removeItem(at: url)
    try FileManager.default.moveItem(at: held, to: url)
    try verifyFailedRewrite(thread, dir, url, keptData)
    thread.restoreIfNeeded()
    let storedAfterFirst: (text: String, at: Date) = try #require(cache.load("thread"))
    #expect(abs(storedAfterFirst.at.timeIntervalSince(askedAt)) < 2)
    #expect(thread.entries.count == 3)
    let firstAsk: ThreadEntry = try #require(thread.entries.first { $0.id == pendingSendingID })
    #expect(firstAsk.key == "ask-key-1")
    #expect(firstAsk.words == "Ask about the word ‘desk’")
    #expect(firstAsk.phase == .waiting)
    #expect(firstAsk.matter == "m_move")
    #expect(firstAsk.screen?.open == "m_move")

    let offAsk: ThreadEntry = try #require(thread.entries.first { $0.id == pendingOffID })
    #expect(offAsk.code == .agentServiceOff)
    #expect(offAsk.key == "ask-key-2")

    let unreachableAsk: ThreadEntry = try #require(thread.entries.first { $0.id == pendingUnreachableID })
    #expect(unreachableAsk.code == .agentServiceUnreachable)
    #expect(unreachableAsk.key == "ask-key-3")

    try verifyRestoredRead(thread)
    thread.restoreIfNeeded()
    #expect(thread.entries.count == 3)
    #expect(cache.load("thread")?.text == storedAfterFirst.text)
    thread.adopt([])
    let reopened: LifeThread = .init(api: FakeLife(), cache: cache)
    #expect(reopened.entries.map(\.id) == thread.entries.map(\.id))
}

@MainActor @Test internal func readsCacheMigrationConvertsDeskSettingKeysAndPreservesQueuedAnswers() throws {
    let dir: URL = FileManager.default.temporaryDirectory.appending(path: "migrate-reads-\(UUID())")
    let cache: ReadCache = .init(directory: dir)
    defer { cache.clear() }
    let (defaults, suite): (UserDefaults, String) = try freshNamingDefaults()
    defer { defaults.removePersistentDomain(forName: suite) }

    let askedAt: Date = .init(timeIntervalSince1970: 1_795_000_100)
    var queued: QueuedAnswers = .init()
    queued.add(
        AnswerRequest(ref: "dec_q1", options: ["send"], note: "Go ahead", cardVersion: "cv_q1"),
        key: "tap-key-1", origin: try #require(URL(string: "https://mac-a.invalid")), clientID: "client-a", at: askedAt)
    queued.add(
        AnswerRequest(ref: "dec_q2", options: ["yes"], cardVersion: "cv_q2"),
        key: "tap-key-2", origin: try #require(URL(string: "https://mac-a.invalid")), clientID: "client-a", at: askedAt)
    let queuedText: String = try #require(String(data: JSONEncoder().encode(queued), encoding: .utf8))
    cache.store(queuedText, key: "queued_answers", asked: askedAt)

    let catalogText: String = #"{"version":"cat-1","tokens":{}}"#
    cache.store(catalogText, key: "design-catalog-client-a", asked: askedAt)

    cache.store(ClientNamingMigrationFixtures.legacySettings, key: "read_settings", asked: askedAt)

    let outcome: ClientNamingMigration.CacheOutcome = ClientNamingMigration.migrateReadsCache(cache, defaults: defaults)
    #expect(outcome == .init(migratedEntries: 1, isComplete: true, wasAlreadyDone: false))

    // Queued answers and design catalog stay untouched byte-for-byte and decode into ThreadRequests.
    #expect(cache.load("queued_answers")?.text == queuedText)
    #expect(cache.load("design-catalog-client-a")?.text == catalogText)
    try verifyQueuedOnUnlock(dir, cache, queued)
    // Settings decode cleanly under canonical keys with original timestamp preserved.
    let migratedSettings: (text: String, at: Date) = try #require(cache.load("read_settings"))
    #expect(abs(migratedSettings.at.timeIntervalSince(askedAt)) < 2)
    let view: SettingsView = try SettingsView.parsed(migratedSettings.text)
    #expect(view.setting("agentService")?.value == .bool(true))
    #expect(view.setting("agentService.defaultRuntime")?.value == .string("codex"))
    #expect(view.setting("agentService.claudeLogin")?.value == .string("ok"))
    #expect(view.setting("phone.appearance")?.value == .string("dark"))
    #expect(view.setting("memory.deskNote")?.value == .string("desk"))
    #expect(view.setting("desk") == nil)
    #expect(view.setting("desk.defaultRuntime") == nil)

    // Idempotent with and without marker.
    #expect(
        ClientNamingMigration.migrateReadsCache(cache, defaults: defaults)
            == .init(migratedEntries: 0, isComplete: true, wasAlreadyDone: true))
    let (retryDefaults, retrySuite): (UserDefaults, String) = try freshNamingDefaults()
    defer { retryDefaults.removePersistentDomain(forName: retrySuite) }
    #expect(
        ClientNamingMigration.migrateReadsCache(cache, defaults: retryDefaults)
            == .init(migratedEntries: 0, isComplete: true, wasAlreadyDone: false))
    #expect(cache.load("read_settings")?.text == migratedSettings.text)
}

@Test internal func encryptedChatListCacheMigrationMapsOkToUnknownWithoutExposingPlaintext() throws {
    let dir: URL = FileManager.default.temporaryDirectory.appending(path: "migrate-chats-\(UUID())")
    let pairing: LifeEndpoint = credentials(host: newHost()).endpoint
    let secret: Data = .init(repeating: 9, count: 32)
    let cache: ReadCache = .init(directory: dir, secret: secret, pairing: pairing)
    defer { cache.clear() }
    let (defaults, suite): (UserDefaults, String) = try freshNamingDefaults()
    defer { defaults.removePersistentDomain(forName: suite) }

    let askedAt: Date = .init(timeIntervalSince1970: 1_795_000_200)

    let key: String = "chat-list-false-chat-"
    cache.store(ClientNamingMigrationFixtures.legacyChatList, key: key, asked: askedAt)

    // Another pairing's ciphertext in the same directory must stay untouched (never deleted).
    let foreignKey: String = "chat-list-foreign"
    let foreignCache: ReadCache = .init(directory: dir, secret: Data(repeating: 3, count: 32), pairing: pairing)
    foreignCache.store(ClientNamingMigrationFixtures.legacyChatList, key: foreignKey, asked: askedAt)

    let first: ClientNamingMigration.CacheOutcome = ClientNamingMigration.migrateChatListCache(
        cache, defaults: defaults)
    #expect(first == .init(migratedEntries: 1, isComplete: true, wasAlreadyDone: false))

    // Verify ciphertext and backup exclusion on disk: zero plaintext exposure.
    let fileURL: URL = dir.appending(path: "\(key).json")
    let diskBytes: Data = try Data(contentsOf: fileURL)
    #expect(!diskBytes.contains(Data("Private rent code 8821".utf8)))
    #expect(!diskBytes.contains(Data("networkReach".utf8)))
    #expect(!diskBytes.contains(Data("unknown".utf8)))
    #expect(try fileURL.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
    #expect(FileManager.default.fileExists(atPath: dir.appending(path: "\(foreignKey).json").path))

    // Verify decrypted model maps `ok` -> `unknown` (never `ready`) and keeps private chat data and timestamp.
    let loaded: (text: String, at: Date) = try #require(cache.load(key))
    #expect(abs(loaded.at.timeIntervalSince(askedAt)) < 2)
    let list: ChatList = try ChatList.parsed(loaded.text)
    let states: [String: NetworkReach.State] = Dictionary(
        uniqueKeysWithValues: list.networkReach.map { ($0.source, $0.reach.state) })
    #expect(states["whatsapp"] == .unknown)
    #expect(states["imessage"] == .ready)
    #expect(states["telegram"] == .connecting)
    #expect(states["signal"] == .signedOut)
    #expect(list.networkReach.first { $0.source == "whatsapp" }?.reach.reads == true)
    #expect(list.networkReach.first { $0.source == "whatsapp" }?.reach.why == "Connected before cutover")
    #expect(list.chats.first?.last.preview == "Private rent code 8821")

    // Idempotent with and without marker.
    #expect(
        ClientNamingMigration.migrateChatListCache(cache, defaults: defaults)
            == .init(migratedEntries: 0, isComplete: true, wasAlreadyDone: true))
    let (retryDefaults, retrySuite): (UserDefaults, String) = try freshNamingDefaults()
    defer { retryDefaults.removePersistentDomain(forName: retrySuite) }
    #expect(
        ClientNamingMigration.migrateChatListCache(cache, defaults: retryDefaults)
            == .init(migratedEntries: 0, isComplete: true, wasAlreadyDone: false))
    #expect(cache.load(key)?.text == loaded.text)
}

@Test internal func lockedProtectedCacheDefersCompletionUntilReadable() throws {
    let dir: URL = FileManager.default.temporaryDirectory.appending(path: "migrate-locked-\(UUID())")
    let pairing: LifeEndpoint = credentials(host: newHost()).endpoint
    let secret: Data = .init(repeating: 11, count: 32)
    let cache: ReadCache = .init(directory: dir, secret: secret, pairing: pairing)
    defer {
        try? FileManager.default.setAttributes(
            [.posixPermissions: 0o600], ofItemAtPath: dir.appending(path: "chat-list-locked.json").path)
        cache.clear()
    }
    let (defaults, suite): (UserDefaults, String) = try freshNamingDefaults()
    defer { defaults.removePersistentDomain(forName: suite) }

    let payload: String = """
        {"version":"v1","unreadChats":0,"archivedCount":0,"networkReach":[{"source":"whatsapp","label":"WhatsApp","unread":0,"state":"ok","signals":{"readReceipts":false,"typing":false},"takes":{"readReceipts":true,"typing":true}}],"chats":[]}
        """
    cache.store(payload, key: "chat-list-locked")
    let fileURL: URL = dir.appending(path: "chat-list-locked.json")
    try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: fileURL.path)

    // Only assert the locked branch when the process cannot read chmod 000 files (non-root user).
    if (try? Data(contentsOf: fileURL)) == nil {
        let locked: ClientNamingMigration.CacheOutcome = ClientNamingMigration.migrateChatListCache(
            cache, defaults: defaults)
        #expect(locked == .init(migratedEntries: 0, isComplete: false, wasAlreadyDone: false))
        #expect(!defaults.bool(forKey: ClientNamingMigration.chatListMarkerKey))
        #expect(FileManager.default.fileExists(atPath: fileURL.path))
    }

    try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: fileURL.path)
    let unlocked: ClientNamingMigration.CacheOutcome = ClientNamingMigration.migrateChatListCache(
        cache, defaults: defaults)
    #expect(unlocked == .init(migratedEntries: 1, isComplete: true, wasAlreadyDone: false))
    #expect(defaults.bool(forKey: ClientNamingMigration.chatListMarkerKey))
    let list: ChatList = try ChatList.parsed(try #require(cache.load("chat-list-locked")).text)
    #expect(list.networkReach.first?.reach.state == .unknown)
}

@MainActor @Test internal func malformedCachedJsonIsPreservedWithoutCrashingOrDroppingOfflineData() throws {
    let base: URL = FileManager.default.temporaryDirectory.appending(path: "migrate-corrupt-\(UUID())")
    let reads: ReadCache = .init(directory: base.appending(path: "reads"))
    let thread: ReadCache = .init(directory: base.appending(path: "thread"))
    let chats: ReadCache = .init(
        directory: base.appending(path: "chats"), secret: Data(repeating: 4, count: 32),
        pairing: credentials(host: newHost()).endpoint)
    defer { try? FileManager.default.removeItem(at: base) }
    let (defaults, suite): (UserDefaults, String) = try freshNamingDefaults()
    defer { defaults.removePersistentDomain(forName: suite) }

    reads.store("{not-json", key: "read_settings")
    thread.store("corrupt-thread", key: "thread")
    chats.store("corrupt-chat-list", key: "chat-list-false-chat-")

    ClientNamingMigration.migrateReadsCache(reads, defaults: defaults)
    ClientNamingMigration.migrateChatListCache(chats, defaults: defaults)
    LifeThread(api: FakeLife(), cache: thread).adopt([])

    #expect(reads.load("read_settings")?.text == "{not-json")
    #expect(thread.load("thread")?.text == "corrupt-thread")
    #expect(chats.load("chat-list-false-chat-")?.text == "corrupt-chat-list")
}

private func savedAsks(_ pendingSendingID: UUID, _ pendingOffID: UUID, _ pendingUnreachableID: UUID) -> [String: Any] {
    let start: TimeInterval = 780_000_000
    let step: TimeInterval = 10
    let lastAsk: TimeInterval = start + step + step
    return [
        "pending": [
            [
                "id": pendingSendingID.uuidString,
                "at": start,
                "words": "Ask about the word ‘desk’",
                "key": "ask-key-1",
                "phase": "sending",
                "refs": [],
                "matter": "m_move",
                "screen": ["open": "m_move", "tab": "life", "title": "Flat move"],
                "tap": false,
            ],
            [
                "id": pendingOffID.uuidString,
                "at": start + step,
                "words": "Draft reply to Maya",
                "key": "ask-key-2",
                "phase": "failed",
                "refs": [],
                "why": "Agents are off",
                "code": "desk_off",
            ],
            [
                "id": pendingUnreachableID.uuidString,
                "at": lastAsk,
                "words": "Check invoice",
                "key": "ask-key-3",
                "phase": "failed",
                "refs": [],
                "why": "No answer",
                "code": "desk_unreachable",
            ],
        ],
        "wire": [],
        "read": ClientNamingMigrationFixtures.legacyRead,
        "readAt": lastAsk + step,
    ]
}

@MainActor private func verifyRestoredRead(_ thread: LifeThread) throws {
    let keptRead: (text: String, at: Date) = try #require(thread.keptRead)
    let parsed: ThreadRead = try ThreadRead.parsed(keptRead.text)
    let openAsk: RequestThreadItem = try #require(parsed.ask("dec_open1"))
    let openCard: RequestForOwner = try #require(openAsk.requestForOwner)
    #expect(openCard.asker == "agent_service")
    #expect(openCard.draft?.text == "Keep ‘desk’ in this draft.")
    #expect(
        openCard.lifeLinks == [
            .init(ref: "dec_prev", kind: .requestForOwner),
            .init(ref: "ep_1", kind: .episode),
        ])
    #expect(openCard.confirm?.first?.asker == "agent_service")
    #expect(openCard.confirm?.first?.lifeLinks?.first?.kind == .requestForOwner)

    let closedAsk: RequestThreadItem = try #require(parsed.ask("dec_closed1"))
    #expect(closedAsk.closed?.answer?.note == "Keep the word ‘desk’")
    #expect(closedAsk.asked?.asker == "agent_service")

    let openingOnly: RequestThreadItem = try #require(parsed.ask("dec_opening_only"))
    #expect(openingOnly.requestForOwner?.asker == "agent_service")
    #expect(openingOnly.requestForOwner?.lifeLinks?.first?.kind == .requestForOwner)
    #expect(parsed.entries.first?.words == "Remember the word ‘desk’")

}

@MainActor private func verifyQueuedOnUnlock(_ dir: URL, _ cache: ReadCache, _ queued: QueuedAnswers) throws {
    let url: URL = dir.appending(path: "queued_answers.json")
    let held: URL = dir.appending(path: "held")
    try FileManager.default.moveItem(at: url, to: held)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false)
    let asks: ThreadRequests = .init(cache: cache)
    #expect(asks.queued.entries.isEmpty)
    try FileManager.default.removeItem(at: url)
    try FileManager.default.moveItem(at: held, to: url)
    asks.restoreQueuedIfNeeded()
    asks.restoreQueuedIfNeeded()
    #expect(asks.queued == queued)

}

@MainActor private func verifyFailedRewrite(_ thread: LifeThread, _ dir: URL, _ file: URL, _ original: Data) throws {
    let files: FileManager = .default
    try files.setAttributes([.posixPermissions: 0o500], ofItemAtPath: dir.path)
    defer { try? files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: dir.path) }
    guard !files.isWritableFile(atPath: dir.path) else { return }
    thread.restoreIfNeeded()
    thread.adopt([])
    #expect(thread.entries.isEmpty)
    #expect(try Data(contentsOf: file) == original)
}
