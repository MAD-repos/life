import LifeUI
import SwiftUI

extension View {
    /// A scroll's content fades out cleanly just above its bottom bar (the field, the compact tabs) and is gone under
    /// it, never blurred through the bar's glass (owner, 18 Dec 2026: "a blurry band under the composer instead of a
    /// clean fade"). The top keeps the system's soft edge. Follows the bar as it grows and rides the keyboard.
    func fadesAboveBottomBar() -> some View { modifier(BottomBarFade()) }
}

private struct BottomBarFade: ViewModifier {
    /// The bottom bar's height over the scroll: its bottom content inset.
    @State private var barHeight: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .scrollEdgeEffectHidden(true, for: .bottom)
            .onScrollGeometryChange(for: CGFloat.self) {
                $0.contentInsets.bottom
            } action: { _, height in
                barHeight = height
            }
            .mask {
                VStack(spacing: Metrics.Spacing.zero) {
                    // A mask reads only alpha: any opaque fill.
                    Rectangle()
                    LinearGradient(colors: [Palette.fg, Palette.fg.opacity(0)], startPoint: .top, endPoint: .bottom)
                        .frame(height: Metrics.Spacing.xl)
                    Spacer(minLength: Metrics.Spacing.zero).frame(height: barHeight)
                }
                .ignoresSafeArea()
            }
    }
}
