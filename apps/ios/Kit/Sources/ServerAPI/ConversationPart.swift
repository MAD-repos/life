import Foundation

/// One job of a recorded conversation (`GET /conversations/{id}`'s `parts`): its id and its time map.
public struct ConversationPart: Sendable, Decodable, Equatable {
    private enum CodingKeys: CodingKey { case jobId, segments, separatorMs, starts }

    public var jobId: UUID
    /// The job's kept capture stretches, epoch ms `[from, to]`, in the order they play.
    public var segments: [[Int64]]
    public var separatorMs: Int64
    /// Where each stretch begins in the job's audio (ms), when the server joined it; empty, each begins one
    /// separator after the one before.
    public var starts: [Double]

    internal init(jobId: UUID, segments: [[Int64]], separatorMs: Int64, starts: [Double]) {
        (self.jobId, self.segments, self.separatorMs, self.starts) = (jobId, segments, separatorMs, starts)
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        jobId = try container.decode(UUID.self, forKey: .jobId)
        segments = try container.decode([[Int64]].self, forKey: .segments)
        separatorMs = try container.decode(Int64.self, forKey: .separatorMs)
        starts = try container.decodeIfPresent([Double].self, forKey: .starts) ?? []
    }

    /// Its audio from the first moment inside `range` (epoch ms) to the last, in ms; `nil` with none inside.
    internal func audioMillis(inside range: Range<Int64>) -> ClosedRange<Double>? {
        var cursor: Double = 0
        var inside: ClosedRange<Double>?
        for (index, segment) in segments.enumerated() {
            guard let low = segment.first, let high = segment.last, low < high else { continue }
            let begins = starts.indices.contains(index) ? starts[index] : cursor
            cursor = begins + Double(high - low + separatorMs)
            let (inLow, inHigh) = (max(low, range.lowerBound), min(high, range.upperBound))
            guard inLow < inHigh else { continue }
            let here = (begins + Double(inLow - low))...(begins + Double(inHigh - low))
            inside = inside.map { min($0.lowerBound, here.lowerBound)...max($0.upperBound, here.upperBound) } ?? here
        }
        return inside
    }
}
