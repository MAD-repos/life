import Foundation
import LifeWire

/// Convert local snapshots once. Notification Center retains its original delivery records.
public enum ClientNamingMigration {
    public struct CacheOutcome: Sendable, Equatable {
        public let migratedEntries: Int
        public let isComplete: Bool
        public let wasAlreadyDone: Bool
    }

    // Retired pre-cutover identifiers read strictly as one-time migration inputs (D25).
    private enum PreviousKeys {
        static let deskOffCode: String = "desk_off"
        static let deskUnreachableCode: String = "desk_unreachable"
        static let deskActor: String = "desk"
        static let deskSettingKey: String = "desk"
        static let deskSettingPrefix: String = "desk."
        static let decisionKey: String = "decision"
        static let decisionKind: String = "decision"
        static let decisionNewKind: String = "decision.new"
        static let decisionLifeKey: String = "decisionLife"
        static let decisionClientKey: String = "decisionClient"
        static let decisionThread: String = "life-decisions"
        static let networkReachOK: String = "ok"
    }

    private enum Canonical {
        static let agentServiceOffCode: String = MainSessionErrorCode.agentServiceOff.rawValue
        static let agentServiceUnreachableCode: String = MainSessionErrorCode.agentServiceUnreachable.rawValue
        static let agentServiceActor: String = "agent_service"
        static let agentServiceSettingKey: String = "agentService"
        static let agentServiceSettingPrefix: String = "agentService."
        static let requestForOwnerKey: String = "requestForOwner"
        static let requestForOwnerKind: String = RequestForOwner.LifeLink.Kind.requestForOwner.rawValue
        static let requestForOwnerNewKind: String = "requestForOwner.new"
        static let requestForOwnerThread: String = "life-requests-for-owner"
        static let networkReachUnknown: String = NetworkReach.State.unknown.rawValue
    }

    /// One-time completion markers stored in `UserDefaults`, one per cache/store so locked encrypted files can retry
    /// independently without blocking other stores.
    public static let readsMarkerKey: String = "clientNamingMigration.reads.v1"
    /// Completion of the encrypted chat-list conversion.
    public static let chatListMarkerKey: String = "clientNamingMigration.chatList.v1"
    /// First launch using current notification keys.
    public static let notificationsMarkerKey: String = "clientNamingMigration.notifications.v1"

    // MARK: Persisted ReadCache migration

    /// Converts `lifelog/life-reads` by updating the agent service keys in `read_settings.json`
    /// while preserving `queued_answers` and `design-catalog-*` untouched.
    @discardableResult
    public static func migrateReadsCache(
        _ cache: ReadCache, defaults: UserDefaults = .standard
    ) -> CacheOutcome {
        migrate(
            cache, defaults.bool(forKey: readsMarkerKey), { defaults.set(true, forKey: readsMarkerKey) },
            keys: ["read_settings"], convert: convertSettingsPayload)
    }

    /// Converts encrypted `lifelog/chat-list` entries in memory through `ReadCache`, mapping `networkReach[].state`
    /// from `ok` to `unknown` (never `ready`) and re-sealing with the same pairing key, file protection and timestamp.
    @discardableResult
    public static func migrateChatListCache(
        _ cache: ReadCache, defaults: UserDefaults = .standard
    ) -> CacheOutcome {
        migrate(
            cache, defaults.bool(forKey: chatListMarkerKey), { defaults.set(true, forKey: chatListMarkerKey) },
            keys: try cache.allKeys(), convert: convertChatListPayload)
    }

    private static func migrate(
        _ cache: ReadCache, _ completed: Bool, _ finish: () -> Void,
        keys loadKeys: @autoclosure () throws -> [String], convert: (String) -> String?
    ) -> CacheOutcome {
        if completed {
            return CacheOutcome(migratedEntries: 0, isComplete: true, wasAlreadyDone: true)
        }
        var migrated: Int = 0
        var hasUnavailable: Bool = false
        guard let keys = try? loadKeys() else {
            return CacheOutcome(migratedEntries: 0, isComplete: false, wasAlreadyDone: false)
        }
        for key in keys {
            switch cache.loadForMigration(key) {
            case .missing, .unreadable:
                continue
            case .unavailable:
                hasUnavailable = true
            case let .loaded(text, timestamp):
                if let converted = convert(text) {
                    guard cache.write(converted, key: key, asked: timestamp) else {
                        hasUnavailable = true
                        continue
                    }
                    migrated += 1
                }
            }
        }
        if !hasUnavailable {
            finish()
        }
        return CacheOutcome(migratedEntries: migrated, isComplete: !hasUnavailable, wasAlreadyDone: false)
    }

    /// Notification Center owns delivered content. Only import responses delivered before this upgrade.
    public static func notificationCutover(defaults: UserDefaults, now: Date) -> Date {
        if let saved = defaults.object(forKey: notificationsMarkerKey) as? Date { return saved }
        defaults.set(now, forKey: notificationsMarkerKey)
        return now
    }

    /// Translate only pre-upgrade taps. Reject mixed pairing stamps and fetch the card live.
    public static func responseInfo(
        _ info: [AnyHashable: Any], delivered: Date, cutover: Date
    ) throws -> [AnyHashable: Any] {
        guard delivered < cutover else { return info }
        var next: [AnyHashable: Any] = info
        for (old, current) in [
            (PreviousKeys.decisionLifeKey, OwnerRequestNotification.lifeKey),
            (PreviousKeys.decisionClientKey, OwnerRequestNotification.pairingKey),
            (PreviousKeys.decisionKey, OwnerRequestNotification.userInfoKey),
        ] {
            guard let value = next.removeValue(forKey: old) else { continue }
            guard next[current] == nil else { throw CocoaError(.coderInvalidValue) }
            if old != PreviousKeys.decisionKey { next[current] = value }
        }
        if next["kind"] as? String == PreviousKeys.decisionNewKind { next["kind"] = Canonical.requestForOwnerNewKind }
        return next
    }

    /// Maps a legacy thread identifier (`life-decisions`) to its canonical value (`life-requests-for-owner`).
    public static func convertedThreadIdentifier(_ threadIdentifier: String) -> String {
        threadIdentifier == PreviousKeys.decisionThread ? Canonical.requestForOwnerThread : threadIdentifier
    }

    /// Converts a persisted `LifeThread.Kept` JSON string; returns `nil` when unchanged or malformed.
    package static func convertThreadPayload(_ text: String) -> String? {
        guard var root = try? parseJSONObject(text) else { return nil }
        var changed: Bool = false
        if var pending = root["pending"] as? [[String: Any]] {
            let codes: [String: String] = [
                PreviousKeys.deskOffCode: Canonical.agentServiceOffCode,
                PreviousKeys.deskUnreachableCode: Canonical.agentServiceUnreachableCode,
            ]
            for index in pending.indices {
                guard let code = pending[index]["code"] as? String, let replacement = codes[code] else { continue }
                pending[index]["code"] = replacement
                changed = true
            }
            if changed { root["pending"] = pending }
        }
        if let readText = root["read"] as? String, let convertedRead = convertThreadReadPayload(readText) {
            root["read"] = convertedRead
            changed = true
        }
        return changed ? encodeJSONObject(root) : nil
    }

    /// Converts an embedded `read_life_conversation` JSON string inside `LifeThread.Kept.read`.
    private static func convertThreadReadPayload(_ text: String) -> String? {
        guard var root = try? parseJSONObject(text) else { return nil }
        var changed: Bool = false
        if var items = root["items"] as? [[String: Any]] {
            var itemsChanged: Bool = false
            for index in items.indices where items[index]["kind"] as? String == "ask" {
                if migrateAskItem(&items[index]) { itemsChanged = true }
            }
            if itemsChanged {
                root["items"] = items
                changed = true
            }
        }
        if var opening = root["opening"] as? [String: Any], var asks = opening["asks"] as? [[String: Any]] {
            var asksChanged: Bool = false
            for index in asks.indices where migrateAskItem(&asks[index]) {
                asksChanged = true
            }
            if asksChanged {
                opening["asks"] = asks
                root["opening"] = opening
                changed = true
            }
        }
        return changed ? encodeJSONObject(root) : nil
    }

    /// Converts a cached `read_settings` JSON string to current agent service keys.
    private static func convertSettingsPayload(_ text: String) -> String? {
        guard var root = try? parseJSONObject(text), var settings = root["settings"] as? [[String: Any]] else {
            return nil
        }
        var changed: Bool = false
        for index in settings.indices {
            guard let key = settings[index]["key"] as? String else { continue }
            if key == PreviousKeys.deskSettingKey {
                settings[index]["key"] = Canonical.agentServiceSettingKey
                changed = true
            } else if key.hasPrefix(PreviousKeys.deskSettingPrefix) {
                settings[index]["key"] =
                    Canonical.agentServiceSettingPrefix + key.dropFirst(PreviousKeys.deskSettingPrefix.count)
                changed = true
            }
        }
        guard changed else { return nil }
        root["settings"] = settings
        return encodeJSONObject(root)
    }

    /// Converts a cached `read_chat_list` JSON string (`networkReach[].state`: `ok` -> `unknown`, never `ready`).
    private static func convertChatListPayload(_ text: String) -> String? {
        guard var root = try? parseJSONObject(text), var reach = root["networkReach"] as? [[String: Any]] else {
            return nil
        }
        var changed: Bool = false
        for index in reach.indices where reach[index]["state"] as? String == PreviousKeys.networkReachOK {
            reach[index]["state"] = Canonical.networkReachUnknown
            changed = true
        }
        guard changed else { return nil }
        root["networkReach"] = reach
        return encodeJSONObject(root)
    }

    private static func migrateAskItem(_ item: inout [String: Any]) -> Bool {
        let prior: Any? = item.removeValue(forKey: PreviousKeys.decisionKey)
        let key: String = Canonical.requestForOwnerKey
        if item[key] == nil { item[key] = prior }
        if var card = item[key] as? [String: Any], migrateRequestForOwnerObject(&card) {
            item[key] = card
            return true
        }
        return prior != nil
    }

    private static func migrateRequestForOwnerObject(_ object: inout [String: Any]) -> Bool {
        var changed: Bool = false
        if object["asker"] as? String == PreviousKeys.deskActor {
            object["asker"] = Canonical.agentServiceActor
            changed = true
        }
        if var links = object["lifeLinks"] as? [[String: Any]] {
            var linksChanged: Bool = false
            for index in links.indices where links[index]["kind"] as? String == PreviousKeys.decisionKind {
                links[index]["kind"] = Canonical.requestForOwnerKind
                linksChanged = true
            }
            if linksChanged {
                object["lifeLinks"] = links
                changed = true
            }
        }
        if var confirms = object["confirm"] as? [[String: Any]] {
            var confirmsChanged: Bool = false
            for index in confirms.indices where migrateRequestForOwnerObject(&confirms[index]) {
                confirmsChanged = true
            }
            if confirmsChanged {
                object["confirm"] = confirms
                changed = true
            }
        }
        return changed
    }

    private static func parseJSONObject(_ text: String) throws -> [String: Any] {
        guard let object = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else {
            throw CocoaError(.propertyListReadCorrupt)
        }
        return object
    }

    private static func encodeJSONObject(_ object: [String: Any]) -> String? {
        guard let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]) else { return nil }
        return String(data: data, encoding: .utf8)
    }
}
