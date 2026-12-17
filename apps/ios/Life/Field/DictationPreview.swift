import LifeUI
import SwiftUI

/// The full preview lays out once. Only the ink of newly heard words changes from frame to frame.
struct DictationPreview: View {
    private static let maximumLines: Int = 8

    internal let draft: String
    let words: String
    let isWriting: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var reveal: Reveal?

    private var prefix: Text { Text(verbatim: draft.isEmpty ? "" : draft + "\n") }

    private var placeholder: Text {
        let prompt = Text(isWriting ? PhoneCopy.writing : "Listening…").foregroundStyle(Palette.muted)
        return Text("\(prefix)\(prompt)")
    }

    var body: some View {
        // Reserve two real lines (including their leading), then grow like the editable field.
        // Only the hidden measuring text has a line cap. The scroll view keeps every word.
        ZStack(alignment: .topLeading) {
            Text(verbatim: "M\nM")
            (reveal?.text ?? placeholder).lineLimit(Self.maximumLines)
        }
        .hidden()
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay {
            ScrollView(.vertical) {
                preview
                    .contentTransition(.identity)
                    .lineLimit(nil)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .defaultScrollAnchor(.bottom)
            .defaultScrollAnchor(.top, for: .alignment)
            .scrollBounceBehavior(.basedOnSize)
            .scrollIndicators(.hidden)
        }
        .onChange(of: words, initial: true) { _, current in
            // Stop clears the partial just before the editor returns. Keep the last reading until then.
            guard !current.isEmpty else { return }
            let next = Reveal(previous: reveal, prefix: prefix, current: current)
            Motion.animate { reveal = next }
        }
    }

    @ViewBuilder private var preview: some View {
        if let reveal {
            if reduceMotion || isWriting || words.isEmpty || !reveal.hasNewWords {
                reveal.text.transition(.identity)
            } else {
                TimelineView(PreviewFrames(start: reveal.start)) { frame in
                    reveal.text.textRenderer(PreviewInk(elapsed: frame.date.timeIntervalSince(reveal.start)))
                }
                .id(reveal.start)
                .transition(.identity)
            }
        } else {
            placeholder
        }
    }
}

private struct NewSpeech: TextAttribute {}

private struct Reveal {
    let start = Date.now
    let text: Text
    let shownCount: Int
    let lastWord: String?
    let hasNewWords: Bool

    // A recognizer can change punctuation or retract a few words and restore them on the next
    // update. Correct those positions in place. Only words beyond the furthest read position fade in.
    init(previous: Self?, prefix: Text, current: String) {
        let tokens: [Substring] = current.split(whereSeparator: \.isWhitespace)
        let shown: Int = previous?.shownCount ?? 0
        shownCount = max(shown, tokens.count)
        lastWord = tokens.last.map(Self.spelling)

        // An insertion before the previous last word can move it to the right. Leave it lit too.
        var firstNew: Int = shown
        if let prior = previous?.lastWord, tokens.count > shown,
            let match = tokens.dropFirst(max(0, shown - 1)).firstIndex(where: { Self.spelling($0) == prior })
        {
            firstNew = match + 1
        }
        hasNewWords = tokens.count > firstNew
        let split: String.Index = hasNewWords ? tokens[firstNew].startIndex : current.endIndex
        let steady = Text(verbatim: String(current[..<split]))
        let fresh = Text(verbatim: String(current[split...])).customAttribute(NewSpeech())
        text = Text("\(prefix)\(steady)\(fresh)")
    }

    private static func spelling(_ word: Substring) -> String {
        word.trimmingCharacters(in: .punctuationCharacters).lowercased()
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
