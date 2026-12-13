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

@Test internal func deliveredNotificationMigrationPreservesIdsPairingAndForcesSafeLiveRead() async throws {
    let macA: URL = try #require(URL(string: "https://mac-a.invalid"))
    let macB: URL = try #require(URL(string: "https://mac-b.invalid"))
    let records: [String: [AnyHashable: Any]] = deliveredRecords(macA, macB)
    let cutover: Date = .init(timeIntervalSince1970: 100)
    func migrated(_ id: String) throws -> [AnyHashable: Any] {
        let record: [AnyHashable: Any] = try #require(records[id])
        return try ClientNamingMigration.responseInfo(record, delivered: .distantPast, cutover: cutover)
    }
    let cardNote: [AnyHashable: Any] = try migrated("n-card")
    #expect(cardNote["kind"] as? String == "requestForOwner.new")
    #expect(cardNote["decision"] == nil)
    #expect(cardNote[OwnerRequestNotification.userInfoKey] == nil)
    #expect(cardNote["decisionLife"] == nil)
    #expect(cardNote["decisionClient"] == nil)
    #expect(cardNote[DraftReadyNotification.keptKey] as? String == #"{"digest":"d1"}"#)

    let cardRoute: NotificationRoute = try #require(NotificationRoute(userInfo: cardNote))
    #expect(
        cardRoute
            == .requestForOwner(
                "0123456789abcdef", requestForOwner: nil, life: macA.absoluteString, client: "client-a"))

    // Matching pairing performs a safe live read (never trusts removed legacy blob); unpaired & mismatched reject with 0 reads.
    try await verifyPairing(cardRoute, macA, migrated("n-unpaired"), migrated("n-who"))
    // Calendar and suggestion notifications keep their payload and migrated pairing stamp.
    let calNote: [AnyHashable: Any] = try migrated("n-cal")
    #expect(
        NotificationRoute(userInfo: calNote)
            == .appointment(
                "cccccccccccccccc", kept: #"{"id":"apt_1"}"#, life: macA.absoluteString, client: "client-a"))

    let sugNote: [AnyHashable: Any] = try migrated("n-sug")
    #expect(
        NotificationRoute(userInfo: sugNote)
            == .suggestion(
                "dddddddddddddddd", kept: #"{"digest":"d2","suggestion":"sug_1"}"#,
                life: macA.absoluteString, client: "client-a"))

    let original: [AnyHashable: Any] = try #require(records["n-card"])
    #expect(original["decision"] != nil)
    #expect(
        try ClientNamingMigration.responseInfo(original, delivered: cutover, cutover: cutover)["kind"] as? String
            == "decision.new")
}

@Test internal func notificationCutoverIsStableAndRejectsConflictingPairings() throws {
    let (defaults, suite): (UserDefaults, String) = try freshNamingDefaults()
    defer { defaults.removePersistentDomain(forName: suite) }
    let first: Date = ClientNamingMigration.notificationCutover(defaults: defaults, now: .now)
    #expect(ClientNamingMigration.notificationCutover(defaults: defaults, now: .distantFuture) == first)
    let mixed: [String: String] = ["decisionClient": "first", OwnerRequestNotification.pairingKey: "other"]
    #expect(throws: CocoaError.self) {
        try ClientNamingMigration.responseInfo(mixed, delivered: .distantPast, cutover: first)
    }
}

@Test internal func coldLaunchUpgradeNotificationUserInfoConversionPreservesUnpairedSentinelAndIsIdempotent() throws {
    let legacy: [AnyHashable: Any] = [
        "kind": "decision.new",
        "pushId": "0123456789abcdef",
        "decision": #"{"ref":"dec_old"}"#,
        "decisionLife": "https://mac-a.invalid",
        "decisionClient": OwnerRequestNotification.unpairedStamp,
    ]
    let converted: [AnyHashable: Any] = try ClientNamingMigration.responseInfo(
        legacy, delivered: .distantPast, cutover: .now)
    #expect(converted["kind"] as? String == "requestForOwner.new")
    #expect(converted["decision"] == nil)
    #expect(converted[OwnerRequestNotification.userInfoKey] == nil)
    #expect(converted[OwnerRequestNotification.lifeKey] as? String == "https://mac-a.invalid")
    #expect(converted[OwnerRequestNotification.pairingKey] as? String == OwnerRequestNotification.unpairedStamp)
    let repeated: [AnyHashable: Any] = try ClientNamingMigration.responseInfo(
        converted, delivered: .distantPast, cutover: .now)
    #expect(NotificationRoute(userInfo: repeated) == NotificationRoute(userInfo: converted))
    let route: NotificationRoute = try #require(NotificationRoute(userInfo: converted))
    #expect(
        route
            == .requestForOwner(
                "0123456789abcdef", requestForOwner: nil, life: "https://mac-a.invalid",
                client: OwnerRequestNotification.unpairedStamp))
}

private func deliveredRecords(_ macA: URL, _ macB: URL) -> [String: [AnyHashable: Any]] {
    let legacyCardJSON: String =
        #"{"ref":"dec_0123456789abcdef","cardVersion":"cv1","pushId":"0123456789abcdef","group":"agent question","title":"Book movers","question":"Book them?","asker":"desk","options":[],"clips":[],"likelyPeople":[],"links":[]}"#

    return [
        "n-card": [
            "kind": "decision.new",
            "pushId": "0123456789abcdef",
            "decision": legacyCardJSON,
            "decisionLife": macA.absoluteString,
            "decisionClient": "client-a",
            "draftReady": #"{"digest":"d1"}"#,
        ],
        "n-unpaired": [
            "kind": "decision.new",
            "pushId": "aaaaaaaaaaaaaaaa",
            "decisionLife": macA.absoluteString,
            "decisionClient": OwnerRequestNotification.unpairedStamp,
        ],
        "n-who": [
            "kind": "decision.new",
            "pushId": "bbbbbbbbbbbbbbbb",
            "decision": legacyCardJSON,
            "decisionLife": macB.absoluteString,
            "decisionClient": "client-b",
        ],
        "n-cal": [
            "kind": "calendar.added",
            "pushId": "cccccccccccccccc",
            CalendarNotification.appointmentKey: #"{"id":"apt_1"}"#,
            "decisionLife": macA.absoluteString,
            "decisionClient": "client-a",
        ],
        "n-sug": [
            "kind": DraftReadyNotification.suggestionKind,
            "pushId": "dddddddddddddddd",
            DraftReadyNotification.keptKey: #"{"digest":"d2","suggestion":"sug_1"}"#,
            "decisionLife": macA.absoluteString,
            "decisionClient": "client-a",
        ],
        "n-pendant": ["route": NotificationRoute.pendantRoute],
        "n-v2": [
            "kind": "requestForOwner.new",
            "pushId": "eeeeeeeeeeeeeeee",
            OwnerRequestNotification.lifeKey: macA.absoluteString,
            OwnerRequestNotification.pairingKey: "client-a",
        ],
    ]
}

private func verifyPairing(
    _ cardRoute: NotificationRoute, _ macA: URL, _ unpairedNote: [AnyHashable: Any], _ whoNote: [AnyHashable: Any]
) async {
    let pairedA: PairingTarget = .init(origin: macA, clientID: "client-a")
    let liveReads: Mutex<Int> = Mutex(0)
    let canonicalInbox: String =
        #"{"requestsForOwner":[{"ref":"dec_0123456789abcdef","cardVersion":"cv2","pushId":"0123456789abcdef","group":"agent question","title":"Book movers","question":"Book them?","asker":"agent_service","options":[],"clips":[],"likelyPeople":[],"links":[]}]}"#
    if case let .requestForOwner(pushId, kept, life, client) = cardRoute {
        #expect(kept == nil)
        let lookup: OwnerRequestNotification.Lookup = await OwnerRequestNotification.lookup(
            pushId: pushId, kept: kept, life: life, client: client, pairedWith: pairedA
        ) { _ in
            liveReads.withLock { $0 += 1 }
            return canonicalInbox
        }
        guard case .found(let found) = lookup else {
            Issue.record("Expected live lookup to find canonical request")
            return
        }
        #expect(found.cardVersion == "cv2")
        #expect(found.asker == "agent_service")
        #expect(liveReads.withLock { $0 } == 1)
    }

    #expect(unpairedNote[OwnerRequestNotification.pairingKey] as? String == OwnerRequestNotification.unpairedStamp)
    for note in [unpairedNote, whoNote] {
        guard case let .requestForOwner(pushId, kept, life, client)? = NotificationRoute(userInfo: note) else {
            Issue.record("Expected a request with its original pairing")
            continue
        }
        let lookup: OwnerRequestNotification.Lookup = await OwnerRequestNotification.lookup(
            pushId: pushId, kept: kept, life: life, client: client, pairedWith: pairedA
        ) { _ in
            liveReads.withLock { $0 += 1 }
            return canonicalInbox
        }
        #expect(lookup == .notFound)
        #expect(liveReads.withLock { $0 } == 1)
    }

}
