import Foundation
import Timeline

/// The one-time cleanup of recordings imported from the old app (owner's approval, 19 Dec 2026): a recording's file
/// and row go only when the voice server holds its audio; any other stays.
/// Follow-up: once a release reports `kept` 0, this and the `imported_audio` table go.
extension LibraryStore {
    public struct ImportedAudioCleanup: Sendable, Equatable {
        /// Files and rows dropped: the server's audio covers every run.
        public var deleted = 0
        /// Kept: the server's audio misses part of the recording.
        public var notHeld = 0
        /// Kept: the server didn't answer (offline, refused, down); the next launch asks again.
        public var unanswered = 0

        public init() {}
    }

    /// For each imported recording, asks `held` for the capture stretches (epoch ms `[from, to]`) whose audio the
    /// server holds of it, and drops the file and row only when they cover every run. Never drops on a thrown answer.
    public func dropImportedAudioTheServerHolds(
        held: @Sendable (_ recordingID: String) async throws -> [[Int64]]
    ) async -> ImportedAudioCleanup {
        var result = ImportedAudioCleanup()
        let rows = (try? db.query("SELECT id, json FROM imported_audio") { ($0.int(0), $0.blob(1)) }) ?? []
        for (id, json) in rows {
            guard let audio = try? decoder.decode(ImportedAudio.self, from: json) else {
                result.notHeld += 1
                continue
            }
            guard let segments = try? await held(audio.recordingID) else {
                result.unanswered += 1
                continue
            }
            guard Self.isCovered(audio.runs, by: segments) else {
                result.notHeld += 1
                continue
            }
            do {
                let file = importedAudio.appending(path: audio.file)
                if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
                try db.run("DELETE FROM imported_audio WHERE id = ?1", [.int(id)])
                result.deleted += 1
            } catch {
                result.notHeld += 1
                report(error)
            }
        }
        return result
    }

    /// The most a stretch of a run may go unheld: the old pipeline's segment edges round to its frames.
    static let unheldToleranceMillis: Int64 = 1_000

    /// Whether `segments` cover every run, each gap at most `unheldToleranceMillis`. No runs: nothing proves it.
    static func isCovered(_ runs: [FileRun], by segments: [[Int64]]) -> Bool {
        let spans = segments.compactMap { $0.count == 2 && $0[0] < $0[1] ? ($0[0], $0[1]) : nil }.sorted { $0 < $1 }
        guard !runs.isEmpty else { return false }
        return runs.allSatisfy { run in
            var cursor = run.interval.lowerBound.millis
            let end = run.interval.upperBound.millis
            for (from, to) in spans where to > cursor && from < end {
                if from - cursor > unheldToleranceMillis { return false }
                cursor = max(cursor, to)
            }
            return end - cursor <= unheldToleranceMillis
        }
    }
}
