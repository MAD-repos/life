import Foundation

/// Crash-safe on-disk recovery store for dictation recordings: raw 16 kHz mono Int16 PCM is written progressively
/// during capture beside atomic JSON metadata, and is deleted ONLY after transcribed words confirm insertion into the
/// destination draft or the user explicitly cancels/discards.
public final class DictationRecoveryStore: @unchecked Sendable {
    public struct PendingRecording: Codable, Equatable, Sendable {
        public let id: UUID
        public let mode: String
        public let target: String
        public let pairingScope: String?
        public let createdAt: Date

        public init(id: UUID, mode: String, target: String, pairingScope: String?, createdAt: Date = .now) {
            (self.id, self.mode, self.target, self.pairingScope, self.createdAt) =
                (id, mode, target, pairingScope, createdAt)
        }
    }

    public static let shared: DictationRecoveryStore = {
        let base =
            FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return DictationRecoveryStore(
            directory: base.appending(path: "lifelog/dictation-recovery", directoryHint: .isDirectory))
    }()

    public let directory: URL
    private let fm = FileManager.default

    public init(directory: URL) {
        self.directory = directory
    }

    /// Creates the recovery directory (excluded from iCloud backup), writes atomic metadata, and returns the `.pcm`
    /// journal URL for progressive capture.
    public func begin(
        id: UUID = UUID(), mode: PhoneDictationMode, target: String, pairingScope: String?, createdAt: Date = .now
    ) throws -> (recording: PendingRecording, pcmURL: URL) {
        try ensureDirectory()
        let entry = PendingRecording(
            id: id, mode: mode.rawValue, target: target, pairingScope: pairingScope, createdAt: createdAt)
        let meta = try JSONEncoder().encode(entry)
        try meta.write(to: metaURL(for: id), options: .atomic)
        let pcm = pcmURL(for: id)
        if !fm.fileExists(atPath: pcm.path) {
            fm.createFile(atPath: pcm.path, contents: nil)
        }
        return (entry, pcm)
    }

    /// All unlanded recordings with non-empty PCM audio on disk, newest first.
    public func pending(forTarget target: String? = nil) -> [PendingRecording] {
        guard let files = try? fm.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) else {
            return []
        }
        let entries: [PendingRecording] = files.compactMap { url in
            guard url.pathExtension == "json",
                let data = try? Data(contentsOf: url),
                let entry = try? JSONDecoder().decode(PendingRecording.self, from: data)
            else { return nil }
            if let target, entry.target != target { return nil }
            let pcm = pcmURL(for: entry.id)
            let size = (try? fm.attributesOfItem(atPath: pcm.path)[.size] as? NSNumber)?.intValue ?? 0
            return size > 0 ? entry : nil
        }
        return entries.sorted { $0.createdAt > $1.createdAt }
    }

    /// Most recent unlanded recording with audio for `target` whose stored `mode` and `pairingScope` match the
    /// caller's current destination. Never returns a recording from another chat, mode, or paired computer.
    public func latestPending(
        forTarget target: String, matchingMode mode: PhoneDictationMode? = nil, pairingScope: String? = nil
    ) -> PendingRecording? {
        pending(forTarget: target).first { entry in
            if let mode, entry.mode != mode.rawValue { return false }
            if let mode, mode != .appleOnDevice, entry.pairingScope != pairingScope { return false }
            return true
        }
    }

    /// Loads raw 16 kHz mono Int16 PCM bytes for a pending recording.
    public func loadPCM(id: UUID) throws -> Data {
        try Data(contentsOf: pcmURL(for: id))
    }

    /// Deletes both the `.pcm` journal and `.json` metadata for `id`. Call ONLY after confirmed draft insertion or
    /// explicit user discard.
    public func delete(id: UUID) {
        try? fm.removeItem(at: pcmURL(for: id))
        try? fm.removeItem(at: metaURL(for: id))
    }

    private func pcmURL(for id: UUID) -> URL {
        directory.appending(path: "\(id.uuidString).pcm")
    }

    private func metaURL(for id: UUID) -> URL {
        directory.appending(path: "\(id.uuidString).json")
    }

    private func ensureDirectory() throws {
        if !fm.fileExists(atPath: directory.path) {
            try fm.createDirectory(at: directory, withIntermediateDirectories: true)
        }
        var url = directory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
    }
}
