import LifeUI
import SwiftUI

/// A receipt for this reply's completed writes. The saved text is literal, even if it looks like Markdown.
struct SavedMemoryRow: View {
    private static let bookmarkSize: CGFloat = 20
    private static let detailSize: CGFloat = 14
    private static let closedAngle = 90.0
    private static let openAngle = 180.0
    let words: [String]
    @State private var isExpanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
            Button {
                Motion.animate { isExpanded.toggle() }
            } label: {
                HStack(spacing: Metrics.Spacing.s) {
                    Glyph(.bookmark, size: Self.bookmarkSize)
                        .overlay(alignment: .trailing) {
                            Glyph(.tick, size: Self.detailSize).foregroundStyle(Palette.ok).offset(
                                x: Metrics.Spacing.xs)
                        }
                        .accessibilityHidden(true)
                    Text("Saved to memory").font(.lineStrong)
                    Glyph(.fold, size: Self.detailSize).rotationEffect(
                        .degrees(isExpanded ? Self.openAngle : Self.closedAngle)
                    )
                    .accessibilityHidden(true)
                }
                .foregroundStyle(Palette.muted)
                .frame(minHeight: Metrics.tapTarget).contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityValue(isExpanded ? UICopy.expanded : UICopy.collapsed)
            .accessibilityHint(isExpanded ? "Hide saved words" : "Show saved words")
            if isExpanded {
                savedLines.transition(.opacity)
            }
        }
    }

    private var savedLines: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
            ForEach(words.indices, id: \.self) { index in
                Text(verbatim: words[index]).font(.body15).foregroundStyle(Palette.fg)
                    .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            }
        }
        .padding(.leading, Self.bookmarkSize + Metrics.Spacing.s)
    }
}
