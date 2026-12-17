import Foundation
import ServerAPI

/// One transcription destination for a dictation field (`begin` captures audio, `words` turns it into final text).
public struct DictationDestination {
    /// Opens the microphone and prepares audio in the format this destination expects.
    public let begin: Dictation.Begin
    /// Transcribes a finished recording into final text.
    public let words: Dictation.Words

    /// Creates a dictation destination pairing a capture starter with its final-text transcriber.
    public init(begin: @escaping Dictation.Begin, words: @escaping Dictation.Words) {
        self.begin = begin
        self.words = words
    }
}

extension Dictation {
    /// Transcribes a finished recording into final text.
    public typealias Words = @Sendable (Data) async throws -> String

    /// Routes this field exclusively to `mode`'s destination, cancelling any active run or retained retry audio so
    /// audio recorded for one destination is never retried on the other.
    public func route(
        to mode: PhoneDictationMode, target: ServerClient.DictationTarget = .field,
        apple: DictationDestination, host: DictationDestination
    ) {
        cancel()
        self.target = target
        switch mode {
        case .appleOnDevice: (isLocal, begin, words) = (true, apple.begin, apple.words)
        case .pairedHost: (isLocal, begin, words) = (false, host.begin, host.words)
        }
    }
}
