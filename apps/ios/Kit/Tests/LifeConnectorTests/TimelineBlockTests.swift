@testable import LifeWire
import Foundation
import Testing
import Wire

@Test internal func aTimelineBlockReadsItsRowsInTimeOrderOrIsDropped() throws {
    let text: String = """
        So far:
        ```life:timeline
        {"items":[{"title":"Transfer","when":"2026-11-12","state":"waiting","stretch":"expected"},\
        {"title":"Agreed","when":"2026-11-05T14:30","ref":"life:msg:whatsapp|1","detail":"In full"},\
        {"title":"Asked","when":"2026-11-05T09:00","state":"failure","stretch":"unclear"},\
        {"title":"Lease","when":"2026-11-05"},{"title":"Odd","when":"2026-11-12","state":"late","stretch":"dashed"}]}
        ```
        """
    let parts: [AnswerPart] = AnswerPart.parts(of: text)
    #expect(parts.first == .markdown("So far:"))
    guard case .block(.timeline(let timeline)) = parts.last else {
        Issue.record("no timeline: \(parts)")
        return
    }
    // Time order, a row with no time first in its day; equal `when`s as written; the ref bare; an unknown state or stretch none.
    // A stretch stays with its own row through the sort.
    #expect(timeline.items.map(\.title) == ["Lease", "Asked", "Agreed", "Transfer", "Odd"])
    #expect(
        timeline.items[2]
            == .init(
                day: "2026-11-05", title: "Agreed", time: "14:30", detail: "In full", ref: "msg:whatsapp|1"))
    #expect(timeline.items.map(\.state) == [nil, .failure, nil, .waiting, nil])
    #expect(timeline.items.map(\.stretch) == [nil, .unclear, nil, .expected, nil])
    #expect(timeline.items.map(\.day) == ["2026-11-05", "2026-11-05", "2026-11-05", "2026-11-12", "2026-11-12"])
    // His wall time, as written: the same year, hour and minute in any zone, whatever his phone's calendar.
    let bangkok: TimeZone = try #require(TimeZone(identifier: "Asia/Bangkok"))
    var gregorian: Calendar = .init(identifier: .gregorian)
    gregorian.timeZone = bangkok
    let agreed: DateComponents? = Date(wallDay: timeline.items[2].day, in: bangkok, time: timeline.items[2].time).map {
        date in
        gregorian.dateComponents([.year, .hour, .minute], from: date)
    }
    #expect(agreed?.year == 2026 && agreed?.hour == 14 && agreed?.minute == 30)
    var buddhist: Calendar = .init(identifier: .buddhist)
    buddhist.timeZone = bangkok
    #expect(
        Date(wallDay: "2026-11-05", in: buddhist.timeZone, time: "14:30").map { buddhist.component(.year, from: $0) }
            == 2569)
    // A day or time that does not exist is no date, never rolled over to the next month.
    #expect(Date(wallDay: "2026-13-01", in: bangkok) == nil)
    #expect(Date(wallDay: "2026-02-30", in: bangkok) == nil)
    #expect(Date(wallDay: "2026-11-05", in: bangkok, time: "24:10") == nil)
    // One row alone, a row with no title, an instant for `when`: dropped whole, never drawn.
    for body in [
        #"{"items":[{"title":"Alone","when":"2026-11-12"}]}"#,
        #"{"items":[{"title":"A","when":"2026-11-12"},{"when":"2026-11-13"}]}"#,
        #"{"items":[{"title":"A","when":"2026-11-12"},{"title":"B","when":"2026-11-12T09:30:00Z"}]}"#,
        #"{"items":[{"title":"A","when":"2026-11-12"},{"title":"B","when":"2026-11-12T"}]}"#,
    ] {
        #expect(AnswerPart.parts(of: "```life:timeline\n\(body)\n```").isEmpty)
    }
}
