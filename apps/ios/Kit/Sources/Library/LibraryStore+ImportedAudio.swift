import Foundation
import SourceStore
import Timeline

/// The one-time cleanup of recordings imported from the old app (owner's approval, 19 Dec 2026): a recording's file
/// and row go only when the voice server holds its audio; any other stays.
/// Follow-up: once a release reports `notHeld` and `unanswered` 0, this, the server's lookup and the table go.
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

    /// For each imported recording, asks `held` once for the capture stretches (epoch ms `[from, to]`) whose audio the
    /// server holds of it. A file goes, with its rows, only when every row naming it is covered (`isCovered`): one
    /// recording may be several conversations. Never drops on a thrown answer; throws, dropping nothing, when a row
    /// can't be read.
    @preconcurrency
    public func dropImportedAudioTheServerHolds(
        held: @Sendable (_ recordingID: String) async throws -> [[Int64]]
    ) async throws -> ImportedAudioCleanup {
        var result = ImportedAudioCleanup()
        let decoder = JSONDecoder()  // `ImportedAudio` holds no dates
        let rows = try db.query("SELECT id, json FROM imported_audio") {
            ($0.int(0), try decoder.decode(ImportedAudio.self, from: $0.blob(1)))
        }
        var answers: [String: [[Int64]]?] = [:]
        var covered: [Int64: Bool] = [:]
        for (id, audio) in rows {
            if answers[audio.recordingID] == nil {
                do {
                    answers[audio.recordingID] = .some(try await held(audio.recordingID))
                } catch {
                    answers[audio.recordingID] = .some(nil)
                }
            }
            guard let segments = answers[audio.recordingID] ?? nil else {
                result.unanswered += 1
                continue
            }
            covered[id] = Self.isCovered(audio.runs, by: segments)
        }
        for (name, named) in Dictionary(grouping: rows, by: \.1.file) {
            let answered = named.filter { covered[$0.0] != nil }
            guard answered.count == named.count, answered.allSatisfy({ covered[$0.0] == true }) else {
                result.notHeld += answered.count
                continue
            }
            do {
                let file = importedAudio.appending(path: name)
                if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
                for (id, _) in named { try db.run("DELETE FROM imported_audio WHERE id = ?1", [.int(id)]) }
                result.deleted += named.count
            } catch {
                result.notHeld += named.count
                report(error)
            }
        }
        return result
    }

    /// The most a stretch of a run may go unheld: one Opus frame of rounding at a segment's edge, no more.
    static let unheldToleranceMillis: Int64 = 20

    /// Whether `segments` cover every run, each gap at most `unheldToleranceMillis`, each run overlapping some held
    /// stretch. No runs or nothing held: nothing proves it.
    static func isCovered(_ runs: [FileRun], by segments: [[Int64]]) -> Bool {
        let spans = segments.compactMap { $0.count == 2 && $0[0] < $0[1] ? ($0[0], $0[1]) : nil }.sorted { $0 < $1 }
        guard !runs.isEmpty, !spans.isEmpty else { return false }
        return runs.allSatisfy { run in
            var cursor = run.interval.lowerBound.millis
            let end = run.interval.upperBound.millis
            var overlaps = false
            for (from, to) in spans where to > cursor && from < end {
                if from - cursor > unheldToleranceMillis { return false }
                (cursor, overlaps) = (max(cursor, to), true)
            }
            return overlaps && end - cursor <= unheldToleranceMillis
        }
    }
}
