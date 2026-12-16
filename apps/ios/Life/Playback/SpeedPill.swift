import LifeUI
import SwiftUI

/// How fast a voice clip or a recorded conversation plays (1×, 1.5×, 2×): a small pill that steps to the next speed on
/// each tap. Its speed is remembered on the phone (`SpeedPill.key`), so naming voice after voice keeps the pace he
/// picked; a chat's voice note keeps its own (`VoiceNoteBubble`).
internal struct SpeedPill: View {
    /// The phone's remembered speed for clips and recordings (`@AppStorage`).
    internal static let key = "playback.clipSpeed"
    private static let faster = 1.5
    private static let fastest = 2.0
    internal static let speeds: [Double] = [1, faster, fastest]

    @Binding internal var speed: Double
    /// Told the new speed, so what plays changes at once.
    internal var changed: (Double) -> Void = { _ in }

    internal var body: some View {
        Button {
            let next = Self.speeds.first { $0 > speed } ?? Self.speeds[0]
            speed = next
            changed(next)
        } label: {
            Text(speed.formatted() + "×").font(.metaStrong).monospacedDigit().accessibleLineLimit().fixedSize()
                .foregroundStyle(Palette.fg)
                .padding(.horizontal, Metrics.Spacing.s).padding(.vertical, Metrics.Spacing.xs)
                .pillFill(Palette.wash)
                .frame(minWidth: Metrics.tapTarget, minHeight: Metrics.tapTarget)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Speed \(speed.formatted()) times")
    }
}
