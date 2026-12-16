import LifeUI
import SwiftUI

/// A receipt for this reply's completed writes. The saved text is literal, even if it looks like Markdown.
struct SavedMemoryRow: View {
    let words: [String]
    @State private var isExpanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
            Button {
                Motion.animate { isExpanded.toggle() }
            } label: {
                HStack(spacing: Metrics.Spacing.s) {
                    Glyph(.bookmark, size: 20)
                        .overlay(alignment: .trailing) {
                            Glyph(.tick, size: 14).foregroundStyle(Palette.ok).offset(x: Metrics.Spacing.xs)
                        }
                        .accessibilityHidden(true)
                    Text("Saved to memory").font(.lineStrong)
                    Glyph(.fold, size: 14).rotationEffect(.degrees(isExpanded ? 180 : 90))
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Palette.muted)
                .frame(minHeight: Metrics.tapTarget).contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityValue(isExpanded ? UICopy.expanded : UICopy.collapsed)
            .accessibilityHint(isExpanded ? "Hide saved words" : "Show saved words")
            if isExpanded {
                VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
                    ForEach(words.indices, id: \.self) { index in
                        Text(verbatim: words[index]).font(.body15).foregroundStyle(Palette.fg)
                            .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                    }
                }
                .padding(.leading, Metrics.gutter + Metrics.Spacing.s)
                .transition(.opacity)
            }
        }
    }
}
