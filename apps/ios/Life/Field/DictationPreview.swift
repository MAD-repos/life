import LifeUI
import SwiftUI

/// The full preview lays out once. Only the ink of newly heard words changes from frame to frame.
struct DictationPreview: View {
    let words: String
    let isWriting: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var reveal: Reveal?

    var body: some View {
        // A reserved empty line omits the font's interline spacing. Measure two real lines, including
        // their leading, so a wrap cannot move the glass or the thread above it.
        Text(verbatim: "M\nM")
            .hidden()
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .topLeading) {
                preview.lineLimit(2).truncationMode(.head)
            }
            .onChange(of: words, initial: true) { previous, current in
                // Stop clears the partial just before the editor returns. Never flash "Listening" on the way out.
                if !current.isEmpty { reveal = Reveal(previous: previous, current: current) }
            }
    }

    @ViewBuilder private var preview: some View {
        if let reveal {
            if reduceMotion || isWriting || words.isEmpty {
                reveal.text
            } else {
                TimelineView(PreviewFrames(start: reveal.start)) { frame in
                    reveal.text.textRenderer(PreviewInk(elapsed: frame.date.timeIntervalSince(reveal.start)))
                }
                .id(reveal.start)
                .transition(.identity)
            }
        } else {
            Text(isWriting ? PhoneCopy.writing : "Listening…").foregroundStyle(Palette.muted)
        }
    }
}

private struct NewSpeech: TextAttribute {}

private struct Reveal {
    let start = Date.now
    let text: Text

    // A rolling recording can lose words at the front. Keep its overlap lit, including across line wraps.
    init(previous: String, current: String) {
        let old = previous.split(whereSeparator: \.isWhitespace)
        let new = current.split(whereSeparator: \.isWhitespace)
        let kept =
            old.indices.lazy.filter { old[$0] == new.first }.map { offset in
                zip(old[offset...], new).prefix { $0 == $1 }.count
            }.max() ?? 0
        let split = kept < new.count ? new[kept].startIndex : current.endIndex
        let steady = Text(verbatim: String(current[..<split]))
        let fresh = Text(verbatim: String(current[split...])).customAttribute(NewSpeech())
        text = Text("\(steady)\(fresh)")
    }
}

private struct PreviewInk: TextRenderer {
    static let fade: TimeInterval = 0.125
    static let sweep: TimeInterval = 0.5
    private static let glyphDelay: TimeInterval = 0.015625
    let elapsed: TimeInterval

    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        let runs = layout.flatMap(\.self)
        let count = runs.reduce(0) { $0 + ($1[NewSpeech.self] == nil ? 0 : $1.count) }
        let delay = min(Self.glyphDelay, Self.sweep / Double(max(1, count - 1)))
        var glyph = 0
        for run in runs {
            guard run[NewSpeech.self] != nil else {
                context.draw(run)
                continue
            }
            for slice in run {
                var ink = context
                ink.opacity *= min(1, max(0, (elapsed - Double(glyph) * delay) / Self.fade))
                ink.draw(slice)
                glyph += 1
            }
        }
    }
}

/// Stop requesting frames once even the end of a long phrase has appeared.
private struct PreviewFrames: TimelineSchedule {
    private static let interval: TimeInterval = 1.0 / 60
    let start: Date

    func entries(from date: Date, mode _: TimelineScheduleMode) -> AnyIterator<Date> {
        let end = start.addingTimeInterval(PreviewInk.sweep + PreviewInk.fade)
        var next: Date? = date
        return AnyIterator {
            guard let frame = next else { return nil }
            next = frame < end ? min(frame.addingTimeInterval(Self.interval), end) : nil
            return frame
        }
    }
}
