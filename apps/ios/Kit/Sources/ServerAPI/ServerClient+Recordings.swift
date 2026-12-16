import Foundation

/// A stretch of one job's audio (`GET transcripts/{jobId}/audio`), in seconds from the file's start.
public struct RecordingSpan: Sendable, Equatable {
    public var job: UUID
    public var from: Double
    public var to: Double

    public init(job: UUID, from: Double, to: Double) {
        (self.job, self.from, self.to) = (job, from, to)
    }
}

extension ServerClient {
    /// One turn of a recording as `GET /turns/clip` cuts it, the way a naming card's clips are: its span of its job's
    /// audio (`nil` for a job from before the audio store), its words and their timings (contract `TimedWords`).
    public struct TurnClip: Sendable, Decodable, Equatable {
        public struct Audio: Sendable, Decodable, Equatable {
            public var jobId: UUID
            public var start: Double
            public var end: Double
        }

        public var audio: Audio?
        public var text: String
        public var words: [[Int64]]?

        /// Its span of the job's audio; `nil` with no audio or an empty span.
        public var span: RecordingSpan? {
            audio.flatMap { $0.end > $0.start ? RecordingSpan(job: $0.jobId, from: $0.start, to: $0.end) : nil }
        }
    }

    /// A recorded conversation as `GET /conversations/{id}` gives it: its capture range and the jobs whose turns start
    /// inside it, each with its time map.
    public struct RecordedConversation: Sendable, Decodable, Equatable {
        public struct Part: Sendable, Decodable, Equatable {
            public var jobId: UUID
            /// The job's kept capture stretches, epoch ms, in the order they play.
            public var segments: [[Int64]]
            public var separatorMs: Int64
            /// Where each stretch begins in the job's audio (ms), when the server joined it; absent, each begins one
            /// separator after the one before.
            public var starts: [Double]?
        }

        public var captureStartedAt: Date
        public var captureEndedAt: Date
        public var parts: [Part]

        /// What plays the conversation: per job, in order, the audio from the first moment inside its range to the
        /// last (a job's stretches outside the range are someone else's conversation); a job with none is left out.
        public var spans: [RecordingSpan] {
            let start = Int64((captureStartedAt.timeIntervalSince1970 * 1000).rounded())
            let end = Int64((captureEndedAt.timeIntervalSince1970 * 1000).rounded())
            return parts.compactMap { part in
                var cursor: Double = 0
                var from: Double?
                var to: Double?
                for (index, segment) in part.segments.enumerated() where segment.count == 2 {
                    let (low, high) = (segment[0], segment[1])
                    let begins = part.starts.flatMap { $0.indices.contains(index) ? $0[index] : nil } ?? cursor
                    cursor = begins + Double(high - low + part.separatorMs)
                    let (inLow, inHigh) = (max(low, start), min(high, end))
                    guard inLow < inHigh else { continue }
                    from = min(from ?? .infinity, begins + Double(inLow - low))
                    to = max(to ?? 0, begins + Double(inHigh - low))
                }
                guard let from, let to, to > from else { return nil }
                return RecordingSpan(job: part.jobId, from: from / 1000, to: to / 1000)
            }
        }

        /// How long its spans play, in seconds.
        public var seconds: Double { spans.reduce(0) { $0 + $1.to - $1.from } }
    }

    /// One turn's clip, so a cited sentence plays; 404 when no live conversation holds it.
    public func turnClip(job: UUID, turn: Int) async throws -> TurnClip {
        var request = try request("turns/clip")
        request.url?.append(queryItems: [
            URLQueryItem(name: "jobId", value: lower(job)), URLQueryItem(name: "turnIndex", value: "\(turn)"),
        ])
        return try decode(TurnClip.self, try await send(request))
    }

    /// One recorded conversation, so a cited one plays whole; 404 for an id the voice server doesn't hold (an
    /// imported conversation's).
    public func recordedConversation(_ id: UUID) async throws -> RecordedConversation {
        try decode(RecordedConversation.self, try await send(try request("conversations/\(lower(id))")))
    }
}
