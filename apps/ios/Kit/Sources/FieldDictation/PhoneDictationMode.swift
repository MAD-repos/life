import Foundation

/// How this phone transcribes field dictation after recording stops (`phone.dictation` in `read_settings`):
/// built-in Apple on-device speech by default, or the paired host transcription pipeline.
public enum PhoneDictationMode: String, Sendable, CaseIterable {
    case appleOnDevice = "apple"
    case pairedHost = "host"

    /// Where the phone keeps it (`@AppStorage`), followed by `PhoneSettings`.
    public static let key: String = "dictation.mode"

    /// The choice kept in `defaults` (`@AppStorage`'s store); unset defaults to Apple on-device dictation.
    public static func kept(in defaults: UserDefaults = .standard) -> Self {
        defaults.string(forKey: Self.key).flatMap(Self.init(rawValue:)) ?? .appleOnDevice
    }
}
