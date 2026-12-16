import Foundation

/// One turn of a recording as `GET /turns/clip` cuts it, the way a naming card's clips are: its span of its job's audio
/// (`nil` for a job from before the audio store), its words and their timings (contract `TimedWords`, empty without).
public struct TurnClip: Sendable, Decodable, Equatable {
    public struct Audio: Sendable, Decodable, Equatable {
        public var jobId: UUID
        public var start: Double
        public var end: Double
    }

    private enum CodingKeys: CodingKey { case audio, text, words }

    public var audio: Audio?
    public var text: String
    public var words: [[Int64]]

    /// Its span of the job's audio; `nil` with no audio or an empty span.
    public var span: RecordingSpan? {
        audio.flatMap { audio in
            audio.end > audio.start ? RecordingSpan(job: audio.jobId, start: audio.start, end: audio.end) : nil
        }
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        audio = try container.decodeIfPresent(Audio.self, forKey: .audio)
        text = try container.decode(String.self, forKey: .text)
        words = try container.decodeIfPresent([[Int64]].self, forKey: .words) ?? []
    }
}
