import Foundation

/// A `life:` ref that names something the voice server recorded, so the phone can play it from there: a transcript turn
/// (`<job>:<turn>@<instant>`, `turnRef` in `voice-turns.ts`) or a recorded conversation (its bare voice-server id). An
/// imported conversation's id (`claude:…`) or any other ref is none: every other kind of Life's ref grammar
/// (`LifeRef`) starts with a prefix no voice-server id has.
public enum RecordingRef: Sendable, Equatable {
    case turn(job: UUID, index: Int)
    case conversation(UUID)

    public init?(_ ref: String) {
        if let id = UUID(uuidString: ref) {
            self = .conversation(id)
        } else if let match = ref.wholeMatch(of: /([^:\s]+):(\d+)@\S+/), let job = UUID(uuidString: String(match.1)),
            let index = Int(match.2)
        {
            self = .turn(job: job, index: index)
        } else {
            return nil
        }
    }
}
