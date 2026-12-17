import Foundation

/// The owner's words from this phone's microphone while dictating, encoded as they come in memory: 16 kHz mono PCM in,
/// either Ogg Opus (for the paired host pipeline, through the same encoder and muxer as an upload) or 16 kHz mono
/// little-endian Int16 PCM (for on-device Apple Speech). Nothing is written to disk.
public final class DictationRecording {
    public enum Encoding: Sendable, Equatable {
        case oggOpus
        case pcm16kMono
    }

    /// A dictation stops taking sound before this: the server takes at most 10 minutes of audio.
    public static let capMillis: Int64 = 600_000

    private let capMillis: Int64
    private let ogg: (encoder: OpusPacketEncoder, writer: OggOpusWriter)?
    // Already encoded audio only. A preview never flushes the live encoder or advances the final file.
    private static let previewSeconds = 6
    private static let previewPackets = previewSeconds * PendantAudio.sampleRate / PendantAudio.samplesPerPacket
    private var recent: [Data] = []
    private var pcmData: Data
    private var samples: Int = 0
    /// What was heard since the stream last took a level, and that level.
    private var heard: (squares: Float, count: Int) = (0, 0)
    private var level: Float = 0

    /// How long it holds, in ms.
    public var millis: Int64 { Int64(samples / PendantAudio.samplesPerMilli) }

    public convenience init(encoding: Encoding = .oggOpus) throws {
        try self.init(encoding: encoding, capMillis: Self.capMillis)
    }

    internal init(encoding: Encoding, capMillis: Int64) throws {
        self.capMillis = capMillis
        switch encoding {
        case .oggOpus:
            let encoder: OpusPacketEncoder = try OpusPacketEncoder(bitRate: PreparedAudio.bitRate)
            let writer: OggOpusWriter = try OggOpusWriter(url: nil, preSkip: encoder.leadingSamples)
            ogg = (encoder: encoder, writer: writer)
            pcmData = Data()
        case .pcm16kMono:
            ogg = nil
            pcmData = Data()
        }
    }

    /// Takes 16 kHz mono samples; past the cap they're left out.
    public func append(_ new: [Float]) throws {
        let room: Int = Int(capMillis) * PendantAudio.samplesPerMilli - samples
        let taken: [Float] = Array(new.prefix(max(0, room)))
        guard !taken.isEmpty else { return }
        if let ogg {
            let packets = try ogg.encoder.encode(taken)
            try ogg.writer.append(packets)
            recent.append(contentsOf: packets)
            if recent.count > Self.previewPackets { recent.removeFirst(recent.count - Self.previewPackets) }
        } else {
            let extraBytes: Int = taken.count * MemoryLayout<Int16>.size
            let start: Int = pcmData.count
            pcmData.count = start + extraBytes
            pcmData.withUnsafeMutableBytes { raw in
                guard
                    let base: UnsafeMutablePointer<Int16> = raw.baseAddress?.advanced(by: start)
                        .assumingMemoryBound(to: Int16.self)
                else {
                    return
                }
                for (index, sample) in taken.enumerated() {
                    let clamped: Float = max(-1, min(1, sample))
                    base[index] = Int16((clamped * Float(Int16.max)).rounded()).littleEndian
                }
            }
        }
        // Counted only once encoded.
        samples += taken.count
        heard = (heard.squares + taken.reduce(0) { $0 + $1 * $1 }, heard.count + taken.count)
    }

    /// The loudness of everything appended since the last take, 0 to 1 (root mean square), so each of the field's
    /// bars is its whole moment, not only the buffer that came last; the last level again when nothing came since.
    public func takeLevel() -> Float {
        if heard.count > 0 { (level, heard) = ((heard.squares / Float(heard.count)).squareRoot(), (0, 0)) }
        return level
    }

    /// A bounded rolling window in this run's format. Only complete Opus packets enter a preview.
    public func previewAudio() throws -> Data? {
        guard let ogg else {
            let bytes = Self.previewSeconds * PendantAudio.sampleRate * MemoryLayout<Int16>.size
            return pcmData.isEmpty ? nil : Data(pcmData.suffix(bytes))
        }
        let skip = ogg.encoder.leadingSamples
        let count = recent.count * PendantAudio.samplesPerPacket - skip
        guard count > 0 else { return nil }
        let copy = try OggOpusWriter(url: nil, preSkip: skip)
        try copy.append(recent)
        _ = try copy.finish(totalSamples: count)
        return copy.data
    }

    /// The whole stream, trimmed to the samples taken.
    public func finish() throws -> Data {
        if let ogg {
            try ogg.writer.append(ogg.encoder.encode(nil))
            _ = try ogg.writer.finish(totalSamples: samples)
            return ogg.writer.data
        }
        return pcmData
    }
}
