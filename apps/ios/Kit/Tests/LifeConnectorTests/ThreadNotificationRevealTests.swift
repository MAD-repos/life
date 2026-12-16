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

@MainActor @Test func tappingAnOlderNotificationTargetSurvivesAFull300EntryCache() async throws {
    let calendar = Calendar(identifier: .gregorian)
    let baseAt = Date(timeIntervalSince1970: 1_790_000_000)
    let life = FakeLife()
    let thread = LifeThread(api: life, now: { baseAt.addingTimeInterval(400_000) })

    // Pre-populate a full cache with 320 newer entries (IDs 1001...1320).
    let newerItems = (1001...1320).map { id in
        let ts = baseAt.addingTimeInterval(Double(id) * 60).ISO8601Format()
        return """
            {"kind":"entry","id":\(id),"at":"\(ts)","words":"Ask \(id)","answer":"Answer \(id)","answeredAt":"\(ts)","error":null,"follows":null,"handed":[],"reactions":[],"refs":[]}
            """
    }.joined(separator: ",")
    thread.adopt(try ThreadRead.parsed("{\"items\":[\(newerItems)]}").entries)
    #expect(thread.entries.count == 300)

    // Tap a notification for much older entry #12 -> targeted read arrives and must NOT be evicted by `save()`.
    let oldAt = baseAt.addingTimeInterval(12 * 60)
    let olderJSON = """
        {
          "matchedEntryId": 12,
          "items": [
            {
              "kind": "entry",
              "id": 12,
              "at": "\(oldAt.ISO8601Format())",
              "words": "Did the hotel confirm late checkout?",
              "answer": "Yes, reception confirmed 13:00.",
              "answeredAt": "\(oldAt.addingTimeInterval(5).ISO8601Format())",
              "error": null,
              "follows": null,
              "handed": [{"kind": "booking", "running": false, "matter": "mat_hotel", "matterStatus": "done"}],
              "reactions": [],
              "refs": []
            }
          ]
        }
        """
    thread.focusExchange(entryId: 12, calendar: calendar)
    thread.adoptFocusedExchange(try ThreadRead.parsed(olderJSON), calendar: calendar)
    #expect(thread.hasPendingExchangeReveal == false)
    #expect(thread.opening.isShown(oldAt) == true)
    let olderRow = try #require(thread.entries.first { $0.entry == 12 })
    #expect(thread.scroll.target == .row(olderRow.id))
    #expect(olderRow.answer == "Yes, reception confirmed 13:00.")
}

@Test func handedWorkPresentationCoversRunningWaitingAndCompletedMatterStates() throws {
    let json = """
        {
          "items": [
            {
              "kind": "entry",
              "id": 200,
              "at": "2026-12-16T10:00:00Z",
              "words": "Handle the hotel and dentist",
              "answer": "On it.",
              "answeredAt": "2026-12-16T10:00:03Z",
              "error": null,
              "follows": null,
              "handed": [
                {"kind": "booking", "running": true, "matter": "mat_1", "matterStatus": "moving"},
                {"kind": "reply", "running": false, "matter": "mat_2", "matterStatus": "waiting_on_someone"},
                {"kind": "lookup", "running": false, "matter": "mat_3", "matterStatus": "done"},
                {"kind": "research", "running": false, "matter": "mat_4", "matterStatus": "stuck"},
                {"kind": "other", "running": false, "matter": null}
              ],
              "reactions": [],
              "refs": []
            }
          ]
        }
        """
    let read = try ThreadRead.parsed(json)
    let handed = try #require(read.entries.first?.handed)
    #expect(
        handed.map(\.presentation) == [
            .underWay,
            .waitingOnSomeone("Waiting on someone"),
            .settled("Done"),
            .status("Needs attention"),
            nil,
        ])
}
