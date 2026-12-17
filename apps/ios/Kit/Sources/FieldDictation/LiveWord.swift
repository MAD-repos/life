import Foundation

/// One word of live streaming dictation as the composer shows it, and when it began to appear: its left-to-right
/// glyph fade starts at `at`.
public struct LiveWord: Equatable, Sendable {
    public let text: String
    public let at: Date

    public init(text: String, at: Date) {
        (self.text, self.at) = (text, at)
    }

    /// Delay between consecutive new words arriving together, so a batch sweeps in left to right.
    public static let stagger: TimeInterval = 0.025
    /// One glyph's fade duration, and the per-glyph sweep delay across a word.
    public static let fade: TimeInterval = 0.125
    public static let perGlyph: TimeInterval = 0.015625

    /// Merges an accumulated transcript `text` onto `shown`: words at indices already shown keep their original
    /// timestamp (so partial revisions never flicker or re-fade), and new trailing words stagger in from `now`.
    public static func merged(_ shown: [Self], with text: String, at now: Date) -> [Self] {
        let next: [String] = text.split(whereSeparator: \.isWhitespace).map(String.init)
        return next.indices.map { i in
            Self(
                text: next[i],
                at: i < shown.count ? shown[i].at : now.addingTimeInterval(Double(i - shown.count) * stagger))
        }
    }

    /// Appends a non-overlapping incremental chunk `chunk` onto `shown`, staggering only the newly arrived words.
    public static func appended(_ shown: [Self], chunk text: String, at now: Date) -> [Self] {
        let incoming: [String] = text.split(whereSeparator: \.isWhitespace).map(String.init)
        guard !incoming.isEmpty else { return shown }
        let added: [Self] = incoming.indices.map { i in
            Self(text: incoming[i], at: now.addingTimeInterval(Double(i) * stagger))
        }
        return shown + added
    }

    /// A glyph's opacity (0...1) at `now`, sweeping left to right across the word.
    public static func opacity(of word: Self, glyph: Int, at now: Date) -> Double {
        min(max((now.timeIntervalSince(word.at) - Double(glyph) * perGlyph) / fade, 0), 1)
    }

    /// Instant at which every glyph of `words` has reached full opacity.
    public static func settledAt(_ words: [Self]) -> Date {
        words.map { $0.at.addingTimeInterval(fade + Double($0.text.count) * perGlyph) }.max() ?? .distantPast
    }
}
