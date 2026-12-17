import Foundation
@testable import FieldDictation
@testable import ServerAPI
import Testing

@MainActor @Test(arguments: [PhoneDictationMode.appleOnDevice, .pairedHost])
func composerPreviewsNeverBecomeDraftsOrSendInsteadOfTheFinal(_ mode: PhoneDictationMode) async throws {
    let source = DictationDestination(
        begin: { _ in
            DictationRun(level: { 0.1 }, previewAudio: { Data([1]) }, finish: { Data([2]) })
        },
        words: { bytes in bytes == Data([1]) ? "part" : "the whole sentence" })
    let other = DictationDestination(
        begin: { _ in throw Dictation.StartFailure.notStarted },
        words: { _ in
            Issue.record("wrong route"); return ""
        })
    let run = Dictation(begin: other.begin, words: other.words) { false }
    run.previewEvery = .milliseconds(5)
    run.route(
        to: mode, apple: mode == .appleOnDevice ? source : other,
        host: mode == .pairedHost ? source : other, target: .composer)
    run.start()
    try await until { run.preview == "part" }
    #expect(run.phase == .listening && run.landed == nil)
    run.send()
    try await until { run.landed != nil }
    #expect(run.preview.isEmpty && run.landed?.words == "the whole sentence")
    #expect(run.landed?.shouldSend(to: .composer) == true)
    run.start()
    try await until { run.preview == "part" }
    run.cancel()
    #expect(run.phase == .rest && run.preview.isEmpty)
}

@MainActor @Test func anEmptyFinalNeverSendsAPreviewOrAnExistingComposerDraft() async throws {
    let run = Dictation(
        begin: { _ in DictationRun(level: { 0 }, previewAudio: { Data([1]) }, finish: { Data([2]) }) },
        words: { $0 == Data([1]) ? "guess" : " " }, refused: { false })
    run.target = .composer
    run.previewEvery = .milliseconds(5)
    run.start()
    try await until { run.preview == "guess" }
    run.send()
    try await until { run.phase == .rest }
    #expect(run.landed == nil && run.preview.isEmpty && run.problem == .notWritten)
}
