import SwiftUI

/// Native Liquid Glass only. System bars keep the system's glass; these cover the glass the app draws itself, Back, Close
/// and Messaging's search field included (`BarButton`, `BarSearchField`). Group neighbouring glass in a `GlassEffectContainer` so the pieces sample each other, and use
/// `.buttonStyle(.glass)` with `.buttonBorderShape(.circle)` for round secondary controls.
extension Glass {
    /// The bars and the composer (the field, the tab pill, the top bar and what sits on them): clear Liquid Glass with
    /// no frost, so over the black page only the lens edge shows and content scrolling under it refracts (owner,
    /// 16 Dec 2026). The page tint dims what passes under it so the field's words stay legible; its opacity is the
    /// one knob.
    public static var bar: Glass { .clear.tint(Palette.bg.opacity(Metrics.Opacity.notSent)) }
}

extension View {
    /// `Glass.bar` in the given shape.
    public func barGlass(in shape: some Shape) -> some View {
        glassEffect(.bar, in: shape)
    }

    /// A card on an ask's page (the amount, the bank details, a link): clear Liquid Glass, the page showing through
    /// (owner, 6 Dec 2026), never a solid tile.
    public func cardGlass() -> some View {
        glassEffect(.clear, in: .rect(cornerRadius: Metrics.Radius.block))
    }
}
