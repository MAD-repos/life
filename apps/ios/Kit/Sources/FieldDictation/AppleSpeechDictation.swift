import Foundation

#if !os(watchOS)
    /// On-device dictation backed by Apple's `SpeechAnalyzer` (`SpeechTranscriber`, with on-device
    /// `DictationTranscriber` fallback for older devices or on-device-only locales). Runs after recording stops and
    /// collects final results only: no volatile partials, no `SFSpeechRecognizer`, and no audio sent off-device.
    public struct AppleSpeechDictation: Sendable {
        internal protocol Backend: Sendable {
            var isSpeechTranscriberAvailable: Bool { get }
            func speechTranscriberLocale(equivalentTo locale: Locale) async -> Locale?
            func dictationTranscriberLocale(equivalentTo locale: Locale) async -> Locale?
            func hasAnyDictationLocale() async -> Bool
            func transcribeWithSpeechTranscriber(pcm16kMono: Data, locale: Locale) async throws -> String
            func transcribeWithDictationTranscriber(pcm16kMono: Data, locale: Locale) async throws -> String
        }

        private enum Choice: Equatable {
            case dictation(Locale)
            case speech(Locale)
        }

        public static let live: Self = .init(backend: AppleSpeechLiveBackend())

        /// The owner's preferred iOS language (`Locale.preferredLanguages` avoids `CFBundleDevelopmentRegion` forcing
        /// English on non-English phones).
        public static var preferredLocale: Locale {
            Locale.preferredLanguages.first.map(Locale.init(identifier:)) ?? .current
        }

        private let backend: any Backend

        internal init(backend: any Backend) {
            self.backend = backend
        }

        /// Joins Apple Speech final segments while preserving Apple's inter-segment spacing across Latin and CJK
        /// scripts without introducing double spaces.
        internal static func joinFinalParts(_ parts: [String]) -> String {
            parts.joined().trimmingCharacters(in: .whitespacesAndNewlines)
        }

        /// Fast local preflight before opening the microphone: verifies on-device module and locale support without
        /// downloading assets or touching the network.
        public func checkAvailability(locale: Locale = Self.preferredLocale) async throws {
            _ = try await resolveModule(for: locale)
        }

        /// Transcribes a finished 16 kHz mono little-endian Int16 PCM buffer on-device and returns final text only.
        public func transcribe(pcm16kMono: Data, locale: Locale = Self.preferredLocale) async throws -> String {
            try Task.checkCancellation()
            let choice: Choice = try await resolveModule(for: locale)
            guard pcm16kMono.count >= MemoryLayout<Int16>.size else { return "" }
            switch choice {
            case .speech(let resolved):
                do {
                    return try await backend.transcribeWithSpeechTranscriber(pcm16kMono: pcm16kMono, locale: resolved)
                } catch AppleDictationError.unsupportedLanguage, AppleDictationError.unsupportedDevice {
                    guard let fallback: Locale = await backend.dictationTranscriberLocale(equivalentTo: locale) else {
                        throw backend.isSpeechTranscriberAvailable
                            ? AppleDictationError.unsupportedLanguage : .unsupportedDevice
                    }
                    return try await backend.transcribeWithDictationTranscriber(
                        pcm16kMono: pcm16kMono, locale: fallback)
                }
            case .dictation(let resolved):
                return try await backend.transcribeWithDictationTranscriber(pcm16kMono: pcm16kMono, locale: resolved)
            }
        }

        private func resolveModule(for locale: Locale) async throws -> Choice {
            if backend.isSpeechTranscriberAvailable,
                let resolved: Locale = await backend.speechTranscriberLocale(equivalentTo: locale)
            {
                return .speech(resolved)
            }
            if let resolved: Locale = await backend.dictationTranscriberLocale(equivalentTo: locale) {
                return .dictation(resolved)
            }
            if !backend.isSpeechTranscriberAvailable, !(await backend.hasAnyDictationLocale()) {
                throw AppleDictationError.unsupportedDevice
            }
            throw AppleDictationError.unsupportedLanguage
        }
    }
#endif
