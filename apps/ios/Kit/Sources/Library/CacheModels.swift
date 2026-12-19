import Foundation
import Timeline
import Wire

/// Why a conversation's words or summary wait (`waiting.reason`).
public enum WaitingReason: String, Sendable, UnknownTolerant {
    /// The Mac is away: summaries, or audio past its dictation watermark.
    case macAway
    case creditsOut, transcriptionOff
    /// Heard-through stalled while the Pendant records.
    case phoneQuiet
    case unknown
}
