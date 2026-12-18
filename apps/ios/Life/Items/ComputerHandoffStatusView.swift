import LifeUI
import LifeWire
import SwiftUI

/// Live handoff status in the card’s action area for `show-on-computer` steps:
/// `.pending` shows a spinner with `UICopy.waitingForComputer`; `.shown` shows a sage check with `UICopy.shownOnComputer`.
/// Captions follow the server’s `desktopSurface` (`menu-bar`, `tray`, or neutral computer wording) and never hard-code `"menu bar"`.
struct ComputerHandoffStatusView: View {
    let state: RequestForOwner.ComputerHandoff.State
    let desktopSurface: RequestForOwner.DesktopSurface?
    let detailLine: String?

    var body: some View {
        VStack(spacing: Metrics.Spacing.s) {
            HStack(spacing: Metrics.Spacing.s) {
                if state == .shown {
                    Glyph(.tick, size: Metrics.Spacing.l)
                        .foregroundStyle(Palette.ok)
                        .accessibilityHidden(true)
                    Text(UICopy.shownOnComputer)
                        .font(.bodyStrong)
                        .foregroundStyle(Palette.ok)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    Spinner(size: .small)
                        .accessibilityHidden(true)
                    Text(UICopy.waitingForComputer)
                        .font(.bodyStrong)
                        .foregroundStyle(Palette.muted)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(.horizontal, Metrics.Spacing.l)
            .padding(.vertical, Metrics.Spacing.s)
            .frame(maxWidth: .infinity, minHeight: PillStyle.Size.large.rawValue)
            .background(Palette.wash, in: .rect(cornerRadius: Metrics.Radius.pill))

            Text(caption)
                .font(.line)
                .foregroundStyle(Palette.muted)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity)
        }
        .accessibilityElement(children: .combine)
    }

    private var caption: String {
        if state == .shown {
            if let detailLine, !detailLine.isEmpty { return detailLine }
            return switch desktopSurface {
            case .menuBar: PhoneCopy.handoffShownMenuBar
            case .tray: PhoneCopy.handoffShownTray
            case .unknown, .none: PhoneCopy.handoffShownComputer
            }
        }
        return switch desktopSurface {
        case .menuBar: PhoneCopy.handoffPendingMenuBar
        case .tray: PhoneCopy.handoffPendingTray
        case .unknown, .none: PhoneCopy.handoffPendingComputer
        }
    }
}
