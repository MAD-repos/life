import Foundation

/// Why on-device Apple Speech dictation could not produce words. Never silently falls back to network speech
/// recognition or the paired host pipeline.
public enum AppleDictationError: Error, Equatable, Sendable {
    case modelUnavailable
    case transcriptionFailed
    case unsupportedDevice
    case unsupportedLanguage
}
