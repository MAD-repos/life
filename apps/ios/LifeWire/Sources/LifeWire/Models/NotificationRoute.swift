import Foundation

/// What a push from Life says, read from its payload: where a tapped notification opens the app, or the cards whose
/// notifications go. One mapping for every kind Life sends (`apps/push-relay/push.ts`): its cards, the appointments it added, and
/// the spoken asks it heard, answered or could not do, and the phone's own Pendant alerts.
public enum NotificationRoute: Sendable, Equatable {
    /// A new request in Life's inbox (`kind` `requestForOwner.new`): its `pushId`, beside `aps` (`host/owner-request-push.ts`),
    /// and the request as the service extension kept it (JSON, under `requestForOwner`: `OwnerRequestNotification.userInfoKey`)
    /// with the Life it was read from (`requestForOwnerLife`, `requestForOwnerClient`), so a tap shows it before any read only under
    /// that exact pairing.
    case requestForOwner(String, requestForOwner: String?, life: String?, client: String? = nil)
    /// An appointment Life added to his calendar (`kind` `calendar.added`, category `life.calendar`): its `pushId`,
    /// which `read_life_calendar_appointment` takes, and the appointment as the service extension kept it (JSON, under
    /// `CalendarNotification.appointmentKey`) with its issuing pairing (`requestForOwnerLife`, `requestForOwnerClient`); a tap opens
    /// Calendar on it only under that exact pairing, or the thread otherwise.
    case appointment(String, kept: String?, life: String? = nil, client: String? = nil)
    /// A quick suggestion Life made (`kind` `chat.suggestions_ready`): its `pushId`, and the ids the service kept
    /// (`DraftReadyNotification.keptKey`: the suggestion id and its bubbles' digest) with its pairing stamp.
    case suggestion(String, kept: String?, life: String?, client: String?)
    /// A Pendant alert the phone posted itself (`IncidentNotifier`, `route` `pendant`): a tap opens the Pendant.
    case pendant
    /// Life's thread targeting a specific spoken/thread exchange (`thread.heard`, `thread.answered`, `thread.failed`),
    /// or a local exact alert match. Preserves `pushId`, the extension-resolved `entryId`, and pairing stamp.
    case thread(pushId: String? = nil, entryId: Int? = nil, life: String? = nil, client: String? = nil)
    /// Cards that left Life's inbox (answered anywhere, withdrawn, lapsed): their `pushId`s, a background push never
    /// shown, so never tapped (`kind` `requestsForOwner.removed`). Their notifications are removed.
    case removed(Set<String>)

    /// The push id a card's or a suggestion's notification carries: what `removed` names.
    public var pushId: String? {
        switch self {
        case .requestForOwner(let id, _, _, _), .suggestion(let id, _, _, _): id
        case .appointment, .pendant, .thread, .removed: nil
        }
    }

    /// A card's push id alone (`.requestForOwner`): what an inbox read can say is gone.
    public var cardPushId: String? {
        if case .requestForOwner(let id, _, _, _) = self { id } else { nil }
    }

    /// The `route` of the phone's own Pendant alerts.
    public static let pendantRoute = "pendant"

    /// The server sends `kind` and `pushId`, or `removed`, beside `aps`. A push that names nothing to open
    /// (`voice.waiting`, `voice.ready`) reads as nil: it opens the app as it was.
    public init?(userInfo: [AnyHashable: Any]) {
        let kind = userInfo["kind"] as? String
        if let removed = userInfo["removed"] as? [String] {
            self = .removed(Set(removed))
        } else if userInfo["route"] as? String == Self.pendantRoute {
            self = .pendant
        } else if kind == "calendar.added", let pushId = userInfo["pushId"] as? String {
            self = .appointment(
                pushId,
                kept: userInfo[CalendarNotification.appointmentKey] as? String,
                life: userInfo[OwnerRequestNotification.lifeKey] as? String,
                client: userInfo[OwnerRequestNotification.pairingKey] as? String)
        } else if kind == DraftReadyNotification.suggestionKind, let pushId = userInfo["pushId"] as? String {
            // Before the `pushId` fallback: a suggestion's push is never read as a card.
            self = .suggestion(
                pushId,
                kept: userInfo[DraftReadyNotification.keptKey] as? String,
                life: userInfo[OwnerRequestNotification.lifeKey] as? String,
                client: userInfo[OwnerRequestNotification.pairingKey] as? String)
        } else if kind == "exactAlert.matched" || kind?.hasPrefix("thread.") == true {
            // A spoken ask heard, answered or failed, or a local exact alert match: target that exact exchange.
            let rawEntry = userInfo[ThreadNotification.entryIdKey]
            let entryId: Int? =
                if let intVal = rawEntry as? Int {
                    intVal
                } else if let numVal = rawEntry as? NSNumber {
                    numVal.intValue
                } else if let strVal = rawEntry as? String {
                    Int(strVal)
                } else {
                    nil
                }
            self = .thread(
                pushId: userInfo["pushId"] as? String,
                entryId: entryId,
                life: userInfo[OwnerRequestNotification.lifeKey] as? String,
                client: userInfo[OwnerRequestNotification.pairingKey] as? String)
        } else if let pushId = userInfo["pushId"] as? String {
            self = .requestForOwner(
                pushId,
                requestForOwner: userInfo[OwnerRequestNotification.userInfoKey] as? String,
                life: userInfo[OwnerRequestNotification.lifeKey] as? String,
                client: userInfo[OwnerRequestNotification.pairingKey] as? String)
        } else {
            return nil
        }
    }
}
