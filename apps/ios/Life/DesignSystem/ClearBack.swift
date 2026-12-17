import LifeUI
import SwiftUI

/// A pushed page's Back as a `BarButton`, in the system's place; the system's swipe back stays (NP1's flow). The iPhone
/// Duo's rail keeps the system's own button, which it sizes itself.
internal struct ClearBack: ViewModifier {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.hasTrailingSideBar) private var hasTrailingSideBar

    internal func body(content: Content) -> some View {
        content
            .navigationBarBackButtonHidden(!hasTrailingSideBar)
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
