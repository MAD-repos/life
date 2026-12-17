import Foundation
import ServerAPI
import Testing

@Suite struct LatestTurnsTests {
    private func lines(_ turns: [(LatestTurns.Speaker, String)]) -> [LatestTurns.Turn] {
        LatestTurns.Passage(
            jobId: "j", startAt: .now, voices: .done,
            turns: turns.enumerated().map { .init(turnIndex: $0, text: $1.1, speaker: $1.0) }
        ).lines
    }
    private let nadia = LatestTurns.Speaker(.recognized, voice: "n", name: "Nadia", match: 0.8)

    @Test func whatOneVoiceSaysInARowIsOneLine() {
        let read = lines([(nadia, "So."), (nadia, "Nine."), (.init(.unmatched, voice: "x"), "Okay."), (nadia, "Good.")])
        #expect(read.map(\.text) == ["So. Nine.", "Okay.", "Good."])
        #expect(read.map(\.id) == [0, 2, 3])
    }

    @Test func twoUnnamedVoicesStayApart() {
        #expect(lines([(.init(.unmatched, voice: "x"), "Hi."), (.init(.unmatched, voice: "y"), "Hi.")]).count == 2)
    }
}
