import Foundation

/// How this phone transcribes field dictation after recording stops (`phone.dictation` in `read_settings`):
/// built-in Apple on-device speech by default, or the paired host transcription pipeline.
///
/// A `.pairedHost` opt-in is bound to the exact active pairing (`pairingScope`); re-pairing with another computer
/// (including an older host that omits `phone.dictation`) or unpairing resolves back to `.appleOnDevice` until that
/// pairing explicitly provides its choice.
public enum PhoneDictationMode: String, Sendable, CaseIterable {
    case appleOnDevice = "apple"
    case pairedHost = "host"

    /// Where the phone keeps the pairing-scoped choice (`@AppStorage`), followed by `PhoneSettings`.
    public static let key: String = "dictation.mode"

    private static let separator: String = "\u{1F}"

    /// Canonical identity of the active pairing pair (Life connector + Voice server), or nil when either half is
    /// unpaired.
    public static func pairingScope(
        lifeOrigin: String?, lifeClientID: String?, voiceServerID: String?
    ) -> String? {
        guard let lifeOrigin, !lifeOrigin.isEmpty,
            let voiceServerID, !voiceServerID.isEmpty
        else { return nil }
        return "\(lifeOrigin)\(Self.separator)\(lifeClientID ?? "")\(Self.separator)\(voiceServerID)"
    }

    /// Resolves the stored value for `pairing`: only a `.pairedHost` opt-in recorded for this exact pairing activates
    /// host upload; missing, legacy unscoped, unpaired, or different-pairing values default to `.appleOnDevice`.
    public static func resolve(stored: String?, pairing: String?) -> Self {
        guard let stored, let pairing, !pairing.isEmpty,
            stored == Self.encodedHost(for: pairing)
        else { return .appleOnDevice }
        return .pairedHost
    }

    /// Reads the effective mode for `pairing` from `defaults`.
    public static func kept(for pairing: String?, in defaults: UserDefaults = .standard) -> Self {
        Self.resolve(stored: defaults.string(forKey: Self.key), pairing: pairing)
    }

    /// Applies `choice` from `read_settings` for `pairing` to `defaults`.
    /// Passing `nil` (an older host that omits `phone.dictation`) or `.appleOnDevice` clears any prior host opt-in so
    /// re-pairing never inherits another computer's choice.
    public static func apply(_ choice: Self?, for pairing: String?, in defaults: UserDefaults = .standard) {
        let next: String? =
            if choice == .pairedHost, let pairing, !pairing.isEmpty {
                Self.encodedHost(for: pairing)
            } else {
                nil
            }
        if let next {
            if defaults.string(forKey: Self.key) != next {
                defaults.set(next, forKey: Self.key)
            }
        } else if defaults.object(forKey: Self.key) != nil {
            defaults.removeObject(forKey: Self.key)
        }
    }

    private static func encodedHost(for pairing: String) -> String {
        "\(Self.pairedHost.rawValue)\(Self.separator)\(pairing)"
    }
}
