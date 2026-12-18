import LifeUI
import SwiftUI

/// Visible waiting state for an answer taken while his computer is out of reach (SHARED-RULES §5 & §12): shows what
/// he picked (when known), "Waiting for your computer…", and Cancel, plus the assurance that Life checks before closing.
struct QueuedAnswerView: View {
    /// The label of the option he tapped (e.g. "Done", "Later"); nil when no card option name is available.
    let chosenLabel: String?
    /// True once reconnect flush has begun sending this exact queued entry; hides Cancel so it cannot race the send.
    var isSending = false
    var cancelID: String?
    let cancel: () -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(spacing: Metrics.Spacing.s) {
            Group {
                if size.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: Metrics.Spacing.m) {
                        status
                        trailingControl
                    }
                } else {
                    HStack(spacing: Metrics.Spacing.m) {
                        status
                        Spacer(minLength: Metrics.Spacing.xs)
                        trailingControl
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
                if isSending {
                    Spinner(size: .small)
                } else {
                    Glyph(.clock, size: 13)
                        .foregroundStyle(Palette.muted)
                }
                Text(isSending ? "Saving your answer…" : UICopy.queued)
                    .font(.line)
                    .foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder private var trailingControl: some View {
        if !isSending {
            Button(PhoneCopy.cancel, action: cancel)
                .buttonStyle(.pill(.quiet, size: .compact, isCompactWidth: !size.isAccessibilitySize))
                .identified(cancelID)
        }
    }
}
