import Foundation
@testable import ServerAPI
import Testing
import Wire

private let job = UUID(uuidString: "00000000-0000-4000-8000-000000000003") ?? UUID()

/// A cited conversation plays its job from its first moment to its last inside the conversation's range, across the
/// separator between two stretches; what lies after its end (someone else's conversation) stays out.
@Test internal func aCitedConversationPlaysItsOwnStretchOfEachJob() throws {
    let conversation = try JSONDecoder.wire.decode(RecordedConversation.self, from: try wireFile("conversation"))
    #expect(conversation.spans == [RecordingSpan(job: job, start: 0, end: 40.4)])
}

/// The server's `starts` (a joined job) place each stretch, not the separators; a job none of whose stretches is in
/// the range is left out, and a malformed stretch is skipped.
@Test internal func aJoinedJobPlaysFromItsStartsAndAJobOutsideTheRangeIsLeftOut() {
    let other = UUID()
    let conversation = RecordedConversation(
        captureStartedAt: Date(timeIntervalSince1970: 100), captureEndedAt: Date(timeIntervalSince1970: 200),
        parts: [
            .init(
                jobId: job, segments: [[90_000, 120_000], [1], [150_000, 260_000]], separatorMs: 400,
                starts: [0, 5_000, 31_000]),
            .init(jobId: other, segments: [[300_000, 310_000]], separatorMs: 400, starts: []),
        ])
    // From 10 s into the first stretch (100 s) to 50 s into the stretch starting at 31 s (200 s).
    #expect(conversation.spans == [RecordingSpan(job: job, start: 10, end: 81)])
}

/// A turn's clip decodes as the server cuts it, its span of the job's audio included; without audio it has nothing to
/// play.
@Test internal func aCitedTurnDecodesItsClip() throws {
    let clip = try JSONDecoder.wire.decode(TurnClip.self, from: try wireFile("turn-clip"))
    #expect(clip.text == "Remember the plumber.")
    #expect(clip.words.count == 3)
    #expect(clip.span == RecordingSpan(job: job, start: 0, end: 2.8))
    let silent = try JSONDecoder.wire.decode(
        TurnClip.self, from: Data(#"{"audio":null,"text":"Hi","words":null}"#.utf8))
    #expect(silent.span == nil)
    #expect(silent.words.isEmpty)
}
