import Foundation
@testable import Library
import SourceStore
import Testing
import Timeline

private let base: Int64 = 1_790_000_000_000

private func run(_ from: Int64, _ to: Int64) -> FileRun {
    FileRun(interval: CaptureInstant(millis: base + from)..<CaptureInstant(millis: base + to), fileMillis: 0)
}

private func span(_ from: Int64, _ to: Int64) -> [Int64] { [base + from, base + to] }

@Test func aRecordingIsCoveredOnlyWhenEveryRunIsHeld() {
    let runs = [run(0, 60_000), run(120_000, 180_000)]
    #expect(LibraryStore.isCovered(runs, by: [span(0, 60_000), span(120_000, 180_000)]))
    // Out of order, overlapping, the gap between runs unheld, edges a frame short: still covered.
    #expect(
        LibraryStore.isCovered(
            runs, by: [span(130_000, 179_980), span(20, 30_000), span(29_000, 60_000), span(120_010, 131_000)]))
    // Any stretch of a run unheld past a frame, inside or at an edge, or a run missing.
    #expect(!LibraryStore.isCovered(runs, by: [span(0, 30_000), span(30_021, 60_000), span(120_000, 180_000)]))
    #expect(!LibraryStore.isCovered(runs, by: [span(0, 60_000), span(120_000, 179_979)]))
    #expect(!LibraryStore.isCovered(runs, by: [span(0, 60_000)]))
    // Nothing held, or no runs to prove, or a run shorter than the tolerance with nothing over it.
    #expect(!LibraryStore.isCovered(runs, by: []))
    #expect(!LibraryStore.isCovered([], by: [span(0, 1)]))
    #expect(!LibraryStore.isCovered([run(0, 10)], by: []))
    #expect(!LibraryStore.isCovered([run(0, 10)], by: [span(5_000, 6_000)]))
}

@Test func onlyRecordingsTheServerHoldsLeaveThePhone() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: "library-\(UUID().uuidString)")
    let library = try LibraryStore(directory: directory)
    let db = try SQLite(path: directory.appending(path: "library.sqlite").path)
    try FileManager.default.createDirectory(at: library.importedAudio, withIntermediateDirectories: true)
    // (recording, file, runs): one recording split into two conversations shares its file.
    let rows: [(String, String, [FileRun])] = [
        ("held", "held.m4a", [run(0, 60_000)]),
        ("partly", "partly.m4a", [run(0, 60_000)]),
        ("unanswered", "unanswered.m4a", [run(0, 60_000)]),
        ("unknown", "unknown.m4a", [run(0, 60_000)]),
        ("short", "short.m4a", [run(0, 10)]),
        ("split", "split.m4a", [run(0, 30_000)]),
        ("split", "split.m4a", [run(30_000, 60_000)]),
    ]
    for (n, (recording, file, runs)) in rows.enumerated() {
        let audio = ImportedAudio(recordingID: recording, file: file, runs: runs, captureTimeVerified: true)
        try Data("audio".utf8).write(to: library.importedAudio.appending(path: file))
        try db.run(
            "INSERT INTO imported_audio (id, json) VALUES (?1, ?2)",
            [.int(Int64(n)), .blob(try JSONEncoder().encode(audio))])
    }
    struct Down: Error {}
    let cleanup = try await library.dropImportedAudioTheServerHolds { recording in
        switch recording {
        case "held": [span(0, 60_000)]
        case "partly": [span(0, 30_000)]
        case "short": [span(5_000, 6_000)]
        case "split": [span(0, 30_000)]  // the second conversation's half isn't held
        case "unanswered": throw Down()
        default: []
        }
    }
    var expected = LibraryStore.ImportedAudioCleanup()
    (expected.deleted, expected.notHeld, expected.unanswered) = (1, 5, 1)
    #expect(cleanup == expected)
    let left = try FileManager.default.contentsOfDirectory(atPath: library.importedAudio.path).sorted()
    #expect(left == ["partly.m4a", "short.m4a", "split.m4a", "unanswered.m4a", "unknown.m4a"])
    #expect(try db.query("SELECT id FROM imported_audio ORDER BY id") { $0.int(0) } == [1, 2, 3, 4, 5, 6])
}
