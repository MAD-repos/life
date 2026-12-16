import Foundation
@testable import LifeWire
import Testing

/// A cited turn or recorded conversation plays from the voice server; an imported conversation, a malformed turn or any
/// other ref has nothing to play.
@Test func onlyARecordedTurnOrConversationPlays() throws {
    let job = try #require(UUID(uuidString: "00000000-0000-4000-8000-000000000003"))
    #expect(
        RecordingRef("00000000-0000-4000-8000-000000000003:2@2026-10-14T10:06:00.000Z") == .turn(job: job, index: 2))
    #expect(RecordingRef("00000000-0000-4000-8000-000000000003") == .conversation(job))
    #expect(RecordingRef("job-1:3@2026-10-14T10:06:00.000Z") == nil)
    #expect(RecordingRef("claude:w1") == nil)
    #expect(RecordingRef("obs_0123456789ab") == nil)
    #expect(RecordingRef("person:sam") == nil)
}
