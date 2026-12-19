import Timeline

/// Decoded 16 kHz mono capture audio, for uploads and voice samples: the Pendant's pages (`SourceAudio`).
public protocol CaptureAudio: Sendable {
    /// Exactly `interval.millis × 16` samples; moments without audio are silence.
    func pcm(_ interval: Range<CaptureInstant>) async throws -> [Float]
}

extension SourceAudio: CaptureAudio {
    public func pcm(_ interval: Range<CaptureInstant>) async throws -> [Float] { try await samples(interval).samples }
}
