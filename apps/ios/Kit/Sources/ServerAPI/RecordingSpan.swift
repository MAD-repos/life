import Foundation

/// A stretch of one job's audio (`GET transcripts/{jobId}/audio`), in seconds from the file's start.
public struct RecordingSpan: Sendable, Equatable {
    public var job: UUID
    public var start: Double
    public var end: Double

    public init(job: UUID, start: Double, end: Double) {
        (self.job, self.start, self.end) = (job, start, end)
    }
}
