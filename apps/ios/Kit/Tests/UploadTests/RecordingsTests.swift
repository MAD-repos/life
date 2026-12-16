import Foundation
@testable import ServerAPI
import Testing
import Wire

private let job = UUID(uuidString: "00000000-0000-4000-8000-000000000003")!

/// A cited conversation plays its job from its first moment to its last inside the conversation's range, across the
/// separator between two stretches; what lies after its end (someone else's conversation) stays out.
@Test func aCitedConversationPlaysItsOwnStretchOfEachJob() throws {
    let conversation = try JSONDecoder.wire.decode(
        ServerClient.RecordedConversation.self, from: try wireFile("conversation"))
    #expect(conversation.spans == [RecordingSpan(job: job, from: 0, to: 40.4)])
    #expect(abs(conversation.seconds - 40.4) < 0.001)
}

/// The server's `starts` (a joined job) place each stretch, not the separators; a job none of whose stretches is in
/// the range is left out, and a malformed stretch is skipped.
@Test func aJoinedJobPlaysFromItsStartsAndAJobOutsideTheRangeIsLeftOut() throws {
    let other = UUID()
    let conversation = ServerClient.RecordedConversation(
        captureStartedAt: Date(timeIntervalSince1970: 100), captureEndedAt: Date(timeIntervalSince1970: 200),
        parts: [
            .init(
                jobId: job, segments: [[90_000, 120_000], [1], [150_000, 260_000]], separatorMs: 400,
                starts: [0, 5_000, 31_000]),
            .init(jobId: other, segments: [[300_000, 310_000]], separatorMs: 400, starts: nil),
        ])
    // From 10 s into the first stretch (100 s) to 50 s into the stretch starting at 31 s (200 s).
    #expect(conversation.spans == [RecordingSpan(job: job, from: 10, to: 81)])
}

/// A turn's clip decodes as the server cuts it, its span of the job's audio included; without audio it has nothing to
/// play.
@Test func aCitedTurnDecodesItsClip() throws {
    let clip = try JSONDecoder.wire.decode(ServerClient.TurnClip.self, from: try wireFile("turn-clip"))
    #expect(clip.text == "Remember the plumber.")
    #expect(clip.words?.count == 3)
    #expect(clip.span == RecordingSpan(job: job, from: 0, to: 2.8))
    let silent = try JSONDecoder.wire.decode(
        ServerClient.TurnClip.self, from: Data(#"{"audio":null,"text":"Hi","words":null}"#.utf8))
    #expect(silent.span == nil)
}
