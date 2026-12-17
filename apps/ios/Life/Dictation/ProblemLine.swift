import AVFAudio
import Accessibility
import FieldDictation
import LifeUI
import SwiftUI

struct ProblemLine: View {
    let problem: Dictation.Problem
    let fix: () -> Void
    var discard: (() -> Void)?

    var body: some View {
        HStack(spacing: Metrics.Spacing.s) {
            Text(problem.line).font(.line).foregroundStyle(Palette.flag)
            if let link = problem.fix { QuietChip(link.title, symbol: link.symbol, action: fix) }
            if problem.hasSavedAudio, let discard {
                Button(action: discard) {
                    Glyph(.close, size: 14).foregroundStyle(Palette.muted)
                        .frame(minWidth: Metrics.tapTarget, minHeight: Metrics.tapTarget).contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(GlanceCopy.cancelDictation)
            }
        }
    }
}
