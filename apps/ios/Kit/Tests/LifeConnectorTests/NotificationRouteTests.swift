@testable import LifeWire
import Foundation
import Testing

@Test func otherPayloadsOpenNothing() {
    #expect(NotificationRoute(userInfo: [:]) == nil)
    #expect(NotificationRoute(userInfo: ["voice": "processing"]) == nil)
    // An alert about nothing to name (`voice.waiting`): the Pendant's audio waits, nothing to open.
    #expect(
        NotificationRoute(userInfo: ["aps": ["alert": ["title": "Open Life", "body": "Audio waiting."]]]) == nil)
}

@Test func aNewCardOpensItsCardAndSeveralOpenTheInbox() {
    // As `apns.ts` sends it: the kind, the card's id, and no count (the badge is the phone's own read).
    let one: [AnyHashable: Any] = [
        "aps": [
            "alert": ["title": "Life needs your answer", "body": "Tap to see what it asks."],
            "thread-id": "life-requests-for-owner",
            "category": "life.requestForOwner",
        ],
        "kind": "requestForOwner.new", "pushId": "9f2c41d07ab35e68",
    ]
    #expect(NotificationRoute(userInfo: one) == .requestForOwner("9f2c41d07ab35e68", requestForOwner: nil, life: nil))
    // The card the service extension kept with it comes along, with its Life, so the tap shows it before any read.
    let kept = one.merging(["requestForOwner": "{\"ref\":\"c1\"}", "requestForOwnerLife": "https://life.example.test"])
    { $1 }
    #expect(
        NotificationRoute(userInfo: kept)
            == .requestForOwner(
                "9f2c41d07ab35e68", requestForOwner: "{\"ref\":\"c1\"}", life: "https://life.example.test"))
    // A thread id alone names nothing to open.
    #expect(NotificationRoute(userInfo: ["aps": ["thread-id": "life-requests-for-owner"]]) == nil)
}

@Test func cardsThatLeftTheInboxAreRemoved() {
    let gone: [AnyHashable: Any] = [
        "aps": ["content-available": 1], "kind": "requestsForOwner.removed",
        "removed": ["9f2c41d07ab35e68", "0123456789abcdef"],
    ]
    #expect(NotificationRoute(userInfo: gone) == .removed(["9f2c41d07ab35e68", "0123456789abcdef"]))
}

@Test func anAppointmentLifeAddedOpensItsEventSheet() {
    // As voice's `apnsRequestOf` sends it: `kind` and `pushId` beside `aps`, category `life.calendar`, no count.
    let added: [AnyHashable: Any] = [
        "aps": ["alert": ["title": "Life", "body": "Added to your calendar"], "category": "life.calendar"],
        "kind": "calendar.added", "pushId": "0123456789abcdef",
    ]
    #expect(NotificationRoute(userInfo: added) == .appointment("0123456789abcdef", kept: nil))
    // The appointment the service extension kept comes along with its issuing pairing, so the tap opens Calendar on it
    // only under that exact pairing.
    let kept = added.merging([
        "appointment": "{\"id\":\"a1\"}", "requestForOwnerLife": "http://127.0.0.1:4242",
        "requestForOwnerClient": "client-a",
    ]) { $1 }
    #expect(
        NotificationRoute(userInfo: kept)
            == .appointment(
                "0123456789abcdef", kept: "{\"id\":\"a1\"}", life: "http://127.0.0.1:4242", client: "client-a"))
}

@Test func aPendantAlertOpensThePendant() {
    // As `IncidentNotifier` posts it: no kind, no pushId, the Pendant route.
    let alert: [AnyHashable: Any] = ["route": NotificationRoute.pendantRoute]
    #expect(NotificationRoute(userInfo: alert) == .pendant)
}

@Test func aSpokenAsksReplyOpensTheThreadNeverACard() {
    // Every `thread.` kind — `thread.heard`, `thread.answered`, `thread.failed`: its `pushId` only collapses the last
    // into the newest; no category.
    for kind in ["thread.heard", "thread.answered", "thread.failed"] {
        let reply: [AnyHashable: Any] = [
            "aps": ["alert": ["title": "Life answered you", "body": "Tap to read the answer."]],
            "kind": kind, "pushId": "0123456789abcdef",
        ]
        #expect(NotificationRoute(userInfo: reply) == .thread, "\(kind)")
    }
}

@Test func aReadyBackgroundPushOpensNothing() {
    // `voice.ready` only asks the app to collect what is ready: a background push, never shown, never tapped.
    #expect(NotificationRoute(userInfo: ["aps": ["content-available": 1], "kind": "voice.ready"]) == nil)
}

/// Regression case `apns-wire-fixtures-route` (#1638): every APNs payload written by `apnsRequestOf` decodes to its
/// route in `NotificationRoute`, never relying solely on hand-written Swift dictionaries.
@Test internal func apnsWireFixturesDecodeEveryPushKind() throws {
    let raw: Any = try JSONSerialization.jsonObject(with: Data(wireText("apns-payloads.json").utf8))
    let payloads: [String: [AnyHashable: Any]] = try #require(raw as? [String: [AnyHashable: Any]])
    let expected: [String: NotificationRoute?] = [
        "calendar.added": .appointment("0123456789abcdef", kept: nil),
        "chat.suggestions_ready": .suggestion("1122334455667788", kept: nil, life: nil, client: nil),
        "exactAlert.matched": .thread,
        "requestForOwner.new": .requestForOwner("9f2c41d07ab35e68", requestForOwner: nil, life: nil),
        "requestsForOwner.removed": .removed(["9f2c41d07ab35e68", "0123456789abcdef"]),
        "thread.answered": .thread,
        "thread.failed": .thread,
        "thread.heard": .thread,
        "voice.ready": nil,
        "voice.waiting": nil,
    ]
    #expect(Set(payloads.keys) == Set(expected.keys))
    for (kind, route) in expected {
        let userInfo: [AnyHashable: Any] = try #require(payloads[kind])
        #expect(NotificationRoute(userInfo: userInfo) == route, "\(kind)")
    }
}
