import LifeUI
import SwiftUI

/// Visible waiting state for an answer taken while his computer is out of reach (SHARED-RULES §5 & §12): shows what
/// he picked (when known), "Waiting for your computer…", and Cancel, plus the assurance that Life checks before closing.
struct QueuedAnswerView: View {
    /// The label of the option he tapped (e.g. "Done", "Later"); nil when no card option name is available.
    let chosenLabel: String?
    var cancelID: String?
    let cancel: () -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(spacing: Metrics.Spacing.s) {
            Group {
                if size.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: Metrics.Spacing.m) {
                        status
                        cancelButton
                    }
                } else {
                    HStack(spacing: Metrics.Spacing.m) {
                        status
                        Spacer(minLength: Metrics.Spacing.xs)
                        cancelButton
                    }
                }
            }
            .padding(.leading, Metrics.Spacing.l)
            .padding(.trailing, Metrics.Spacing.s)
            .padding(.vertical, Metrics.Spacing.s)
            .frame(maxWidth: .infinity, minHeight: PillStyle.Size.large.rawValue, alignment: .leading)
            .background(Palette.wash, in: .rect(cornerRadius: Metrics.Radius.pill))

            Text("If anything changed by then, Life shows you again before closing.")
                .font(.line)
                .foregroundStyle(Palette.muted)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity)
        }
    }

    private var status: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.optical) {
            if let chosenLabel, !chosenLabel.isEmpty {
                Text(chosenLabel)
                    .font(.bodyStrong)
                    .foregroundStyle(Palette.fg)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: Metrics.Spacing.xs) {
                Glyph(.clock, size: 13)
                    .foregroundStyle(Palette.muted)
                Text(UICopy.queued)
                    .font(.line)
                    .foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var cancelButton: some View {
        Button(PhoneCopy.cancel, action: cancel)
            .buttonStyle(.pill(.quiet, size: .compact, isCompactWidth: !size.isAccessibilitySize))
            .identified(cancelID)
    }
}
