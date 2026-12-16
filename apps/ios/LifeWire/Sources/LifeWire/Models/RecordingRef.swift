import Foundation

/// A `life:` ref that names something the voice server recorded, so the phone can play it from there: a transcript turn
/// (`<job>:<turn>@<instant>`, `turnRef` in `voice-turns.ts`) or a recorded conversation (its bare voice-server id). An
/// imported conversation's id (`claude:…`) or any other ref is none.
public enum RecordingRef: Sendable, Equatable {
    case turn(job: UUID, index: Int)
    case conversation(UUID)

    public init?(_ ref: String) {
        switch LifeRef(ref).kind {
        case .turn:
            guard let match = ref.wholeMatch(of: /([^:\s]+):(\d+)@\S+/), let job = UUID(uuidString: String(match.1)),
                let index = Int(match.2)
            else { return nil }
            self = .turn(job: job, index: index)
        case .conversation:
            guard let id = UUID(uuidString: ref) else { return nil }
            self = .conversation(id)
        default:
            return nil
        }
    }
}
