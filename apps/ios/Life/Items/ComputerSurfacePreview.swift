import LifeUI
import LifeWire
import SwiftUI

/// Compact desktop-surface illustration shown once the owner’s computer has acknowledged a handoff
/// (`computerHandoff.state == .shown`): draws a macOS menu bar when `surface == .menuBar` (top bar, dropdown below),
/// a Windows tray popup when `surface == .tray` (popup above, bottom taskbar strip), and nothing when unknown.
struct ComputerSurfacePreview: View {
    let title: String
    let surface: RequestForOwner.DesktopSurface
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        switch surface {
        case .menuBar:
            VStack(alignment: .trailing, spacing: Metrics.Spacing.s) {
                barStrip
                popupRow
            }
            .padding(Metrics.Spacing.s)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .cardGlass()
            .accessibilityElement(children: .combine)
            .accessibilityLabel(PhoneCopy.inMenuBarOnComputer(title))
        case .tray:
            VStack(alignment: .trailing, spacing: Metrics.Spacing.s) {
                popupRow
                barStrip
            }
            .padding(Metrics.Spacing.s)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .cardGlass()
            .accessibilityElement(children: .combine)
            .accessibilityLabel(PhoneCopy.inTrayOnComputer(title))
        case .unknown:
            EmptyView()
        }
    }

    private var barStrip: some View {
        HStack {
            Spacer(minLength: Metrics.Spacing.zero)
            ZStack {
                RoundedRectangle(cornerRadius: Metrics.Onboarding.menuBarChipRadius, style: .continuous)
                    .fill(Palette.glass)
                    .frame(width: Metrics.reactionMark, height: Metrics.reactionMark)
                Glyph(.life, size: Metrics.Onboarding.menuBarGlyph)
                    .foregroundStyle(Palette.fg)
            }
            .overlay(alignment: .topTrailing) {
                Circle()
                    .fill(Palette.flag)
                    .frame(width: Metrics.flagDot, height: Metrics.flagDot)
                    .padding(Metrics.Spacing.optical)
            }
        }
        .padding(.horizontal, Metrics.Spacing.s)
        .padding(.vertical, Metrics.Spacing.compact)
        .background(Palette.wash, in: .rect(cornerRadius: Metrics.Radius.control))
    }

    private var popupRow: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
            Text(title)
                .font(.lineStrong)
                .foregroundStyle(Palette.on)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Metrics.Spacing.row)
                .padding(.vertical, Metrics.Spacing.s)
                .background(Palette.fg, in: .rect(cornerRadius: Metrics.Spacing.s))
        }
        .padding(Metrics.Spacing.compact)
        .background(Palette.wash, in: .rect(cornerRadius: Metrics.Radius.control))
        .padding(.leading, size.isAccessibilitySize ? Metrics.Spacing.zero : Metrics.Spacing.xxl)
    }
}
