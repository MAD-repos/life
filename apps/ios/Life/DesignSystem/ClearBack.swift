import LifeUI
import SwiftUI

/// A pushed page's Back as a `BarButton`, in the system's place, its swipe back kept (`SwipeBack`). The iPhone
/// Duo's rail keeps the system's own button, which it sizes itself.
internal struct ClearBack: ViewModifier {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.hasTrailingSideBar) private var hasTrailingSideBar

    internal func body(content: Content) -> some View {
        content
            .navigationBarBackButtonHidden(!hasTrailingSideBar)
            .background { SwipeBack().accessibilityHidden(true) }
            .toolbar {
                if !hasTrailingSideBar {
                    ToolbarItem(placement: .topBarLeading) {
                        BarButton(glyph: .back, label: GlanceCopy.back) { dismiss() }
                    }
                    .sharedBackgroundVisibility(.hidden)
                }
            }
    }
}
