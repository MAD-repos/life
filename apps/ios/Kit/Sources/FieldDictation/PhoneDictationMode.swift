import Foundation
import LifeWire

/// How this phone transcribes field dictation and composer previews (`phone.dictation` in `read_settings`):
/// built-in Apple on-device speech by default, or the paired host transcription pipeline.
///
/// A `.pairedHost` opt-in is bound to the exact active `(lifeOrigin, lifeClientID, voiceServerID)` pairing. Re-pairing
/// with another computer (including an older host that omits `phone.dictation`), unpairing, or swapping either half
/// alone (Voice-only or Life-only, including partial dual-QR pairing) resolves back to `.appleOnDevice` until that
/// pairing explicitly consents to Host.
public enum PhoneDictationMode: String, Sendable, CaseIterable {
    case appleOnDevice = "apple"
    case pairedHost = "host"

    /// Structured identity of the active pairing pair (Life connector + Voice server).
    public struct Pairing: Equatable, Sendable {
        /// Life connector identity (`origin` + `clientID`).
        public let lifeID: String
        /// Pinned Voice server identity (`serverID`).
        public let voiceServerID: String

        internal var scope: String { "\(lifeID)\(PhoneDictationMode.separator)\(voiceServerID)" }

        /// Builds a pairing identity when both the Life connector and Voice server are paired.
        public init?(lifeOrigin: String?, lifeClientID: String?, voiceServerID: String?) {
            guard
                let resolvedLifeID: String = PhoneDictationMode.lifeIdentity(
                    origin: lifeOrigin, clientID: lifeClientID),
                let voiceServerID, !voiceServerID.isEmpty
            else { return nil }
            self.lifeID = resolvedLifeID
            self.voiceServerID = voiceServerID
        }
    }

    /// Result of applying a `read_settings` payload to dictation mode and unrelated phone settings.
    public struct ReadOutcome: Equatable, Sendable {
        /// Next coordinator action for unrelated phone settings (`appearance`, `noPendant`, etc.).
        public let action: PhoneSettingsCoordinator.Action
        /// True when Life still says `host` after a partial pairing change and should be reset to `apple` on Life.
        public let shouldResetHostOnLife: Bool
    }

    /// Where the phone keeps the pairing-scoped choice (`@AppStorage`), followed by `PhoneSettings`.
    public static let key: String = "dictation.mode"
    /// Life's `read_settings` / `change_setting` key for phone dictation mode.
    public static let settingKey: String = "phone.dictation"

    private static let awaitingConsentPrefix: String = "awaitingConsent"
    private static let separator: String = "\u{1F}"

    /// Resolves the stored value for `pairing`: only a `.pairedHost` opt-in recorded for this exact pairing activates
    /// host upload; missing, legacy unscoped, awaiting-consent, unpaired, or different-pairing values default to
    /// `.appleOnDevice`.
    public static func resolve(stored: String?, pairing: Pairing?) -> Self {
        guard let stored, let pairing, stored == Self.encodedHost(for: pairing) else { return .appleOnDevice }
        return .pairedHost
    }

    /// Reads the effective mode for `pairing` from `defaults`.
    public static func kept(for pairing: Pairing?, in defaults: UserDefaults = .standard) -> Self {
        Self.resolve(stored: defaults.string(forKey: Self.key), pairing: pairing)
    }

    /// Revokes cached Host consent immediately when the owner chooses Apple (or resets to default) in Settings, holding
    /// `awaitingConsent` so overlapping in-flight `read_settings` refreshes returning stale `host` (or `304 unchanged`)
    /// cannot restore Host even if the follow-up refresh after `change_setting` fails.
    public static func applyOwnerSelection(
        settingKey: String, value: SettingValue,
        lifeOrigin: String?, lifeClientID: String?,
        in defaults: UserDefaults = .standard
    ) {
        guard settingKey == Self.settingKey,
            value == .null || value == .string(Self.appleOnDevice.rawValue)
        else { return }
        if let lifeID: String = Self.lifeIdentity(origin: lifeOrigin, clientID: lifeClientID) {
            Self.write(Self.encodedAwaitingConsent(forLifeID: lifeID, voiceServerID: nil), in: defaults)
        } else if let current: String = defaults.string(forKey: Self.key), Self.parseHost(current) != nil {
            Self.write(nil, in: defaults)
        }
    }

    /// Applies `phone.dictation` immediately on every `read_settings` (never deferred behind unrelated `noPendant` or
    /// first-move uploads), then advances `coordinator` for the rest of the phone's settings.
    public static func applyRead(
        holdsPhoneSettings: Bool,
        phone: PhoneSettingValues,
        for pairing: Pairing?,
        coordinator: inout PhoneSettingsCoordinator,
        in defaults: UserDefaults = .standard
    ) -> ReadOutcome {
        let choice: Self? = holdsPhoneSettings ? phone.dictation.flatMap { Self(rawValue: $0.rawValue) } : nil
        let shouldReset: Bool = Self.applyChoice(choice, for: pairing, in: defaults)
        let action: PhoneSettingsCoordinator.Action = coordinator.onRead(
            holdsPhoneSettings: holdsPhoneSettings, phone: phone)
        return ReadOutcome(action: action, shouldResetHostOnLife: shouldReset)
    }

    /// Records that the paired Voice server changed or was cleared: any existing Host opt-in for that Life pairing is
    /// revoked and held in `awaitingConsent` so passive `read_settings` refreshes from the same Life never transfer
    /// Host consent to a different Voice server.
    public static func noteVoiceServerChanged(in defaults: UserDefaults = .standard) {
        guard let stored: String = defaults.string(forKey: Self.key),
            let host: (lifeID: String, voiceServerID: String) = Self.parseHost(stored)
        else { return }
        Self.write(Self.encodedAwaitingConsent(forLifeID: host.lifeID, voiceServerID: nil), in: defaults)
    }

    /// Records that a Life pairing completed while a previous Voice server is still paired (Life-only re-pair or the
    /// Life half of a combined pairing whose Voice half later fails): requires fresh consent before allowing Life's
    /// `host` setting to upload to that retained Voice server.
    public static func noteLifePaired(
        origin: String?, clientID: String?, retainedVoiceServerID: String?, in defaults: UserDefaults = .standard
    ) {
        guard let lifeID: String = Self.lifeIdentity(origin: origin, clientID: clientID),
            let retainedVoiceServerID, !retainedVoiceServerID.isEmpty
        else { return }
        Self.write(
            Self.encodedAwaitingConsent(forLifeID: lifeID, voiceServerID: retainedVoiceServerID), in: defaults)
    }

    /// Requires fresh Host consent for the active Life pairing after a Voice-only pairing change, even when no prior
    /// Host opt-in was cached locally yet.
    public static func requireFreshConsent(
        forLifeOrigin lifeOrigin: String?, lifeClientID: String?, in defaults: UserDefaults = .standard
    ) {
        guard let lifeID: String = Self.lifeIdentity(origin: lifeOrigin, clientID: lifeClientID) else { return }
        Self.write(Self.encodedAwaitingConsent(forLifeID: lifeID, voiceServerID: nil), in: defaults)
    }

    /// Applies `choice` from `read_settings` for `pairing` to `defaults`.
    /// Returns true when Life still holds `host` while a partial pairing change requires fresh consent, signaling the
    /// caller to reset `phone.dictation` back to `apple` on Life.
    internal static func applyChoice(_ choice: Self?, for pairing: Pairing?, in defaults: UserDefaults) -> Bool {
        let current: String? = defaults.string(forKey: Self.key)
        guard choice == .pairedHost else {
            Self.write(nil, in: defaults)
            return false
        }
        guard let pairing else {
            if let current, let host: (lifeID: String, voiceServerID: String) = Self.parseHost(current) {
                Self.write(Self.encodedAwaitingConsent(forLifeID: host.lifeID, voiceServerID: nil), in: defaults)
            }
            return false
        }
        if let current {
            if Self.isBlockedByAwaitingConsent(current, pairing: pairing) {
                return true
            }
            if let host: (lifeID: String, voiceServerID: String) = Self.parseHost(current) {
                if host.lifeID == pairing.lifeID, host.voiceServerID != pairing.voiceServerID {
                    Self.write(Self.encodedAwaitingConsent(forLifeID: pairing.lifeID, voiceServerID: nil), in: defaults)
                    return true
                }
                if host.voiceServerID == pairing.voiceServerID, host.lifeID != pairing.lifeID {
                    Self.write(
                        Self.encodedAwaitingConsent(forLifeID: pairing.lifeID, voiceServerID: pairing.voiceServerID),
                        in: defaults)
                    return true
                }
            }
        }
        Self.write(Self.encodedHost(for: pairing), in: defaults)
        return false
    }

    private static func isBlockedByAwaitingConsent(_ stored: String, pairing: Pairing) -> Bool {
        guard let consent: (lifeID: String, voiceServerID: String?) = Self.parseAwaitingConsent(stored),
            consent.lifeID == pairing.lifeID
        else { return false }
        return consent.voiceServerID == nil || consent.voiceServerID == pairing.voiceServerID
    }

    private static func lifeIdentity(origin: String?, clientID: String?) -> String? {
        guard let origin, !origin.isEmpty else { return nil }
        return "\(origin)\(Self.separator)\(clientID ?? "")"
    }

    private static func encodedHost(for pairing: Pairing) -> String {
        "\(Self.pairedHost.rawValue)\(Self.separator)\(pairing.scope)"
    }

    private static func encodedAwaitingConsent(forLifeID lifeID: String, voiceServerID: String?) -> String {
        "\(Self.awaitingConsentPrefix)\(Self.separator)\(lifeID)\(Self.separator)\(voiceServerID ?? "")"
    }

    private static func parseHost(_ stored: String) -> (lifeID: String, voiceServerID: String)? {
        let parts: [Substring] = stored.split(separator: Character(Self.separator), omittingEmptySubsequences: false)
        var iter: IndexingIterator<[Substring]> = parts.makeIterator()
        guard let tag: Substring = iter.next(),
            let origin: Substring = iter.next(),
            let clientID: Substring = iter.next(),
            let voiceServerID: Substring = iter.next(),
            iter.next() == nil,
            tag == Substring(Self.pairedHost.rawValue),
            !origin.isEmpty,
            !voiceServerID.isEmpty
        else { return nil }
        return ("\(origin)\(Self.separator)\(clientID)", String(voiceServerID))
    }

    private static func parseAwaitingConsent(_ stored: String) -> (lifeID: String, voiceServerID: String?)? {
        let parts: [Substring] = stored.split(separator: Character(Self.separator), omittingEmptySubsequences: false)
        var iter: IndexingIterator<[Substring]> = parts.makeIterator()
        guard let tag: Substring = iter.next(),
            let origin: Substring = iter.next(),
            let clientID: Substring = iter.next(),
            let voiceServerID: Substring = iter.next(),
            iter.next() == nil,
            tag == Substring(Self.awaitingConsentPrefix),
            !origin.isEmpty
        else { return nil }
        return ("\(origin)\(Self.separator)\(clientID)", voiceServerID.isEmpty ? nil : String(voiceServerID))
    }

    private static func write(_ value: String?, in defaults: UserDefaults) {
        if let value {
            if defaults.string(forKey: Self.key) != value {
                defaults.set(value, forKey: Self.key)
            }
        } else if defaults.object(forKey: Self.key) != nil {
            defaults.removeObject(forKey: Self.key)
        }
    }
}
