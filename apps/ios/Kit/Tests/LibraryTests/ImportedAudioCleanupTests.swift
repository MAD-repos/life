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

@Test func aRecordingIsCoveredOnlyWhenEveryRunIsHeldWithinASecond() {
    let runs = [run(0, 60_000), run(120_000, 180_000)]
    #expect(LibraryStore.isCovered(runs, by: [span(0, 60_000), span(120_000, 180_000)]))
    // Out of order, overlapping, the gap between runs unheld, edges a second short: still covered.
    #expect(
        LibraryStore.isCovered(
            runs, by: [span(130_000, 179_000), span(500, 30_000), span(29_000, 60_000), span(121_000, 131_000)]))
    // A stretch of over a second unheld inside a run, or a run missing, or the end short.
    #expect(!LibraryStore.isCovered(runs, by: [span(0, 30_000), span(31_001, 60_000), span(120_000, 180_000)]))
    #expect(!LibraryStore.isCovered(runs, by: [span(0, 60_000)]))
    #expect(!LibraryStore.isCovered(runs, by: [span(0, 60_000), span(120_000, 178_999)]))
    // Nothing held, or no runs to prove.
    #expect(!LibraryStore.isCovered(runs, by: []))
    #expect(!LibraryStore.isCovered([], by: [span(0, 1)]))
}

@Test func onlyRecordingsTheServerHoldsLeaveThePhone() async throws {
    let directory = FileManager.default.temporaryDirectory.appending(path: "library-\(UUID().uuidString)")
    let library = try LibraryStore(directory: directory)
    let db = try SQLite(path: directory.appending(path: "library.sqlite").path)
    try FileManager.default.createDirectory(at: library.importedAudio, withIntermediateDirectories: true)
    for (n, recording) in ["held", "partly", "unanswered", "unknown"].enumerated() {
        let audio = ImportedAudio(
            recordingID: recording, file: "\(recording).m4a", runs: [run(0, 60_000)], captureTimeVerified: true)
        try Data("audio".utf8).write(to: library.importedAudio.appending(path: audio.file))
        try db.run(
            "INSERT INTO imported_audio (id, json) VALUES (?1, ?2)",
            [.int(Int64(n)), .blob(try JSONEncoder().encode(audio))])
    }
    struct Down: Error {}
    let cleanup = await library.dropImportedAudioTheServerHolds { recording in
        switch recording {
        case "held": [span(0, 60_000)]
        case "partly": [span(0, 30_000)]
        case "unanswered": throw Down()
        default: []
        }
    }
    var expected = LibraryStore.ImportedAudioCleanup()
    (expected.deleted, expected.notHeld, expected.unanswered) = (1, 2, 1)
    #expect(cleanup == expected)
    let left = try FileManager.default.contentsOfDirectory(atPath: library.importedAudio.path).sorted()
    #expect(left == ["partly.m4a", "unanswered.m4a", "unknown.m4a"])
    #expect(try db.query("SELECT id FROM imported_audio ORDER BY id") { $0.int(0) } == [1, 2, 3])
}
