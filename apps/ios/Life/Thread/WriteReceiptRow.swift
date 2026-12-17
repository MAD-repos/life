import LifeUI
import LifeWire
import SwiftUI

/// A receipt for this reply's confirmed writes: each writer-generated change line inline above the answer (folding past
/// `inlineChangesCap`), followed by the collapsible "Saved to memory" row when words were kept. All text is literal.
struct WriteReceiptRow: View {
    static let inlineChangesCap = 3
    private static let iconWidth: CGFloat = 20
    private static let detailSize: CGFloat = 14
    private static let closedAngle = 90.0
    private static let openAngle = 180.0

    let receipt: MemoryReceipt
    @State private var isChangesExpanded = false
    @State private var isWordsExpanded = false
    @ScaledMetric(relativeTo: .footnote) private var tickDrop: CGFloat = 1.5

    private var hiddenChangeCount: Int { max(0, receipt.changes.count - Self.inlineChangesCap) }
    private var visibleChanges: ArraySlice<String> {
        isChangesExpanded ? receipt.changes[...] : receipt.changes.prefix(Self.inlineChangesCap)
    }

    var body: some View {
        if !receipt.isEmpty {
            VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
                if !receipt.changes.isEmpty {
                    changesStack
                }
                if !receipt.words.isEmpty {
                    savedMemoryDisclosure
                }
            }
        }
    }

    private var changesStack: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
            ForEach(Array(visibleChanges.enumerated()), id: \.offset) { _, line in
                changeLine(line)
            }
            if hiddenChangeCount > 0 {
                changesToggle
            }
        }
    }

    private func changeLine(_ line: String) -> some View {
        let drop = tickDrop
        return HStack(alignment: .firstTextBaseline, spacing: Metrics.Spacing.s) {
            Glyph(.tick, size: Self.detailSize)
                .foregroundStyle(Palette.ok)
                .alignmentGuide(.firstTextBaseline) { $0[.bottom] - drop }
                .frame(width: Self.iconWidth)
                .accessibilityHidden(true)
            Text(verbatim: line)
                .font(.lineStrong)
                .foregroundStyle(Palette.muted)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        }
    }

    private var changesToggle: some View {
        Button {
            Motion.animate { isChangesExpanded.toggle() }
        } label: {
            HStack(spacing: Metrics.Spacing.s) {
                Text(isChangesExpanded ? "Show less" : "Show \(hiddenChangeCount) more").font(.lineStrong)
                Glyph(.fold, size: Self.detailSize)
                    .rotationEffect(.degrees(isChangesExpanded ? Self.openAngle : Self.closedAngle))
                    .accessibilityHidden(true)
            }
            .foregroundStyle(Palette.muted)
            .padding(.leading, Self.iconWidth + Metrics.Spacing.s)
            .frame(minHeight: Metrics.tapTarget).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityValue(isChangesExpanded ? UICopy.expanded : UICopy.collapsed)
        .accessibilityHint(isChangesExpanded ? "Hide extra changes" : "Show \(hiddenChangeCount) more changes")
    }

    private var savedMemoryDisclosure: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
            Button {
                Motion.animate { isWordsExpanded.toggle() }
            } label: {
                HStack(spacing: Metrics.Spacing.s) {
                    Glyph(.bookmark, size: Self.iconWidth)
                        .overlay(alignment: .trailing) {
                            Glyph(.tick, size: Self.detailSize).foregroundStyle(Palette.ok).offset(
                                x: Metrics.Spacing.xs)
                        }
                        .accessibilityHidden(true)
                    Text("Saved to memory").font(.lineStrong)
                    Glyph(.fold, size: Self.detailSize)
                        .rotationEffect(.degrees(isWordsExpanded ? Self.openAngle : Self.closedAngle))
                        .accessibilityHidden(true)
                }
                .foregroundStyle(Palette.muted)
                .frame(minHeight: Metrics.tapTarget).contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityValue(isWordsExpanded ? UICopy.expanded : UICopy.collapsed)
            .accessibilityHint(isWordsExpanded ? "Hide saved words" : "Show saved words")
            if isWordsExpanded {
                savedLines.transition(.opacity)
            }
        }
    }

    private var savedLines: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
            ForEach(receipt.words.indices, id: \.self) { index in
                Text(verbatim: receipt.words[index]).font(.body15).foregroundStyle(Palette.fg)
                    .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            }
        }
        .padding(.leading, Self.iconWidth + Metrics.Spacing.s)
    }
}
