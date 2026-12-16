import LifeWire
#if DEBUG
    import LifeUI
    import SwiftUI

    extension CatalogView {
        /// How many days back the made-up chronology starts.
        private static let timelineDaysBack: Int = 3

        /// A made-up chronology: today's and yesterday's rows by their relative day names, one opening a matter.
        internal static var timeline: LifeBlock.Timeline {
            let day: (Int) -> String = { back in
                (Calendar.current.date(byAdding: .day, value: -back, to: .now) ?? .now)
                    .formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day())
            }
            return .init(items: [
                .init(day: day(Self.timelineDaysBack), title: "Asked the landlord for the deposit back", state: .done),
                .init(
                    day: day(1), title: "Landlord agreed to return it", time: "14:30", detail: "In full, within a week",
                    ref: "matter_aaaaaaaaaaaa"),
                .init(day: day(0), title: "Deposit transfer", time: "09:05", state: .waiting),
            ])
        }

        /// The timeline block: a made-up chronology, then one with no times and a cancelled row.
        internal var timelineSample: Sample {
            Sample("TimelineBlock", model: .timeline) {
                TimelineBlock(timeline: Self.timeline)
                TimelineBlock(
                    timeline: .init(items: [
                        .init(day: "2026-10-01", title: "Lease signed"),
                        .init(day: "2026-10-20", title: "Viewing moved", state: .cancelled),
                    ]))
            }
        }
    }
#endif
