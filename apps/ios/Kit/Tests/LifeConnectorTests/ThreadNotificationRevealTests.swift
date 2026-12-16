import Foundation
import LifeThreadState
import LifeWire
import Testing

@MainActor @Test func tappingAThreadNotificationRevealsExactExchangeOnColdAndWarmOpens() async throws {
    let calendar = Calendar(identifier: .gregorian)
    let entryAt = Date(timeIntervalSince1970: 1_790_000_000)
    let coldOpenAt = entryAt.addingTimeInterval(600)  // 10 minutes later -> clean opening normally hides earlier turns
    let life = FakeLife()
    let thread = LifeThread(api: life, now: { coldOpenAt })

    // Cold open: `came()` starts a clean sitting at `coldOpenAt`, setting `shownFrom = coldOpenAt`.
    #expect(thread.came() == true)
    #expect(thread.opening.isShown(entryAt) == false, "before tap, earlier turn is behind Show earlier")

    // Tap notification before network arrives -> pending reveal stays active so scenePhase won't jump to top.
    thread.focusExchange(entryId: 99, calendar: calendar)
    #expect(thread.hasPendingExchangeReveal == true)

    // Targeted read lands for entry 99 (including grounded progress / answer / Matter status).
    let focusedJSON = """
        {
          "matchedEntryId": 99,
          "items": [
            {
              "kind": "entry",
              "id": 99,
              "at": "\(entryAt.ISO8601Format())",
              "words": "When does my train leave?",
              "answer": "Your train leaves at 18:42.",
              "answeredAt": "\(entryAt.addingTimeInterval(4).ISO8601Format())",
              "error": null,
              "follows": null,
              "handed": [{"kind": "lookup", "running": false, "matter": "mat_train", "matterStatus": "open"}],
              "reactions": [],
              "refs": []
            }
          ]
        }
        """
    thread.adoptFocusedExchange(try ThreadRead.parsed(focusedJSON), calendar: calendar)
    #expect(thread.hasPendingExchangeReveal == false)
    #expect(thread.opening.isShown(entryAt) == true, "targeted exchange is revealed past Show earlier")
    let revealed = try #require(thread.entries.first { $0.entry == 99 })
    #expect(thread.scroll.target == .row(revealed.id))
    #expect(revealed.handed?.first?.matterStatus == "open")

    // Warm open on an already-cached entry reveals & scrolls immediately without waiting for network.
    let secondAt = coldOpenAt.addingTimeInterval(3600)
    let warmThread = LifeThread(api: life, now: { secondAt })
    let cachedJSON = """
        {
          "items": [
            {
              "kind": "entry",
              "id": 101,
              "at": "\(entryAt.ISO8601Format())",
              "words": "Cached ask",
              "answer": "Cached answer.",
              "answeredAt": "\(entryAt.addingTimeInterval(2).ISO8601Format())",
              "error": null,
              "follows": null,
              "handed": [],
              "reactions": [],
              "refs": []
            }
          ]
        }
        """
    warmThread.adopt(try ThreadRead.parsed(cachedJSON).entries)
    #expect(warmThread.came() == true)
    #expect(warmThread.opening.isShown(entryAt) == false)
    warmThread.focusExchange(entryId: 101, calendar: calendar)
    #expect(warmThread.opening.isShown(entryAt) == true)
    let cachedRow = try #require(warmThread.entries.first { $0.entry == 101 })
    #expect(warmThread.scroll.target == .row(cachedRow.id))
}
