import Foundation
import ServerAPI

extension Dictation {
    /// Why a run couldn't open the microphone or start dictation (thrown by `begin`).
    public enum StartFailure: Error {
        case busy
        case notStarted
        case refused
        case unsupportedDevice
        case unsupportedLanguage
    }

    /// Why the last press brought no words, said on the field's top line, with what fixes it.
    public enum Problem: Equatable {
        case busy
        /// On-device Apple Speech could not finish (model asset download failed or timed out); the same RAM recording
        /// may be retried locally without touching the host.
        case localUnavailable(Data)
        /// Nothing reached the paid step, or its answer was lost on the way: the same recording may go again
        /// (`DictationFailure`).
        case notReached(Data)
        case notStarted
        case notWritten
        case refused
        case unsupportedDevice
        case unsupportedLanguage

        public var line: String {
            switch self {
            case .notReached: "Your computer did not answer."
            case .localUnavailable: "On-device dictation isn’t ready. Check your connection and try again."
            case .notWritten: "Not written. Please say it again."
            case .refused: "Life cannot use the microphone."
            case .busy: "The microphone is busy. Try again after your call."
            case .notStarted: "Dictation could not start. Try again."
            case .unsupportedDevice: "On-device dictation isn’t supported on this iPhone."
            case .unsupportedLanguage: "On-device dictation doesn’t support this language."
            }
        }

        /// The quiet link after the line, when one fixes it: "Try again" retries the same recording locally or on the
        /// host (never billed twice, `DictationFailure`); "Speak again" opens the microphone, since those words aren't
        /// whole.
        public var fix: (title: String, symbol: String)? {
            switch self {
            case .notReached, .localUnavailable: ("Try again", "mic")
            case .notWritten: ("Speak again", "mic")
            case .refused: ("Open Settings", "arrow.up.right")
            case .busy, .notStarted, .unsupportedDevice, .unsupportedLanguage: nil
            }
        }

        internal init(_ failure: StartFailure) {
            switch failure {
            case .refused: self = .refused
            case .busy: self = .busy
            case .notStarted: self = .notStarted
            case .unsupportedDevice: self = .unsupportedDevice
            case .unsupportedLanguage: self = .unsupportedLanguage
            }
        }

        internal static func forFailure(_ error: any Error, audio: Data, isLocal: Bool) -> Self {
            if let apple: AppleDictationError = error as? AppleDictationError {
                switch apple {
                case .unsupportedDevice: return .unsupportedDevice
                case .unsupportedLanguage: return .unsupportedLanguage
                case .modelUnavailable: return .localUnavailable(audio)
                case .transcriptionFailed: return .notWritten
                }
            }
            if isLocal {
                if let urlError: URLError = error as? URLError, urlError.code == .timedOut {
                    return .localUnavailable(audio)
                }
                return .notWritten
            }
            return DictationFailure(error) == .notReached ? .notReached(audio) : .notWritten
        }
    }
}
