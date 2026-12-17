import LifeUI
import SwiftUI

/// A sheet's top: its name, and its Close.
struct SheetHeader: View {
    /// `nil` for a sheet whose first line names itself (the pendant's big word is the state).
    var title: String?
    var color: Color = Palette.fg
    /// A sheet's heading; a screen shown in a sheet ("Settings") passes `.profileName`.
    var font: TypeStep = .profileName
    let close: () -> Void

    /// One head row inside the sheet: the title at the left, Close at the right. The stack's bar (`sheetStack()`) is
    /// hidden, so nothing sits above it.
    var body: some View {
        HStack {
            if let title { Text(title).font(font).foregroundStyle(color) }
            Spacer(minLength: 0)
            BarButton(glyph: .close, label: GlanceCopy.close, action: close)
        }
        .toolbar(.hidden, for: .navigationBar)
    }
}

extension View {
    /// A sheet on the one-scroll rule (decision 97): this view is the one scroll's content, at the gutter; `head` (its
    /// `SheetHeader`) sits in the top bar and `buttons` in the bottom bar (`sheetBars`), so nothing scrolls inside and
    /// the content's end scrolls clear of the buttons.
    func sheetScroll<Head: View, Buttons: View>(
        @ViewBuilder head: () -> Head, @ViewBuilder buttons: () -> Buttons
    ) -> some View {
        sheetScrolled.sheetBars(head: head, buttons: buttons)
    }

    /// `sheetScroll` with no buttons.
    func sheetScroll<Head: View>(@ViewBuilder head: () -> Head) -> some View {
        sheetScrolled.sheetBars(head: head)
    }

    /// A small sheet sized to what it shows, its scroll's content and bars, never a half-empty detent (UI review, 9 Dec);
    /// the system stops it at full height when it holds more. `.medium` until its first measure.
    func fittedSheet() -> some View { modifier(FittedSheet()) }

    private var sheetScrolled: some View {
        ScrollView {
            padding(.horizontal, Metrics.gutter).padding(.bottom, Metrics.Spacing.l)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollBounceBehavior(.basedOnSize)
    }

    /// Every sheet's shell, the screens' own (decision 96): its head in the top bar and its buttons in the bottom bar,
    /// the scroll under both (this view holds it) softened at both edges by iOS's soft
    /// scroll edge, set on the sheet itself.
    func sheetBars<Head: View, Buttons: View>(
        @ViewBuilder head: () -> Head, @ViewBuilder buttons: () -> Buttons
    ) -> some View {
        let bottom = buttons().padding(.horizontal, Metrics.gutter).padding(.vertical, Metrics.Spacing.l)
        return sheetBars(head: head).safeAreaBar(edge: .bottom, spacing: 0) { bottom }
    }

    /// `sheetBars` with no buttons.
    func sheetBars<Head: View>(@ViewBuilder head: () -> Head) -> some View {
        // On the sheet's own fill, so what scrolls under the title never shows through it.
        let top = head().padding(.horizontal, Metrics.gutter).padding(.vertical, Metrics.Spacing.l)
            .background(Palette.sheet)
        return safeAreaBar(edge: .top, spacing: 0) { top }
            .scrollEdgeEffectStyle(.soft, for: .vertical)
    }
}

/// A bar's Close: a `BarButton` top-trailing on regular iPhones; on iPhone Duo's right-side vertical rail the system's
/// own (`Button(role: .close)`), which the rail sizes itself.
struct CloseItem: ToolbarContent {
    let close: () -> Void
    @Environment(\.hasTrailingSideBar) private var hasTrailingSideBar

    var body: some ToolbarContent {
        if hasTrailingSideBar {
            ToolbarItem(placement: .topBarTrailing) { Button(role: .close, action: close) }.prefersVerticalRail()
        } else {
            ToolbarItem(placement: .topBarTrailing) {
                BarButton(glyph: .close, label: GlanceCopy.close, action: close)
            }
            .sharedBackgroundVisibility(.hidden)
        }
    }
}

extension ToolbarContent {
    /// On iPhone Duo's right-side vertical rail (`axisBehavior(.verticalPreferred)`, iOS 27.1); elsewhere as it is.
    @ToolbarContentBuilder func prefersVerticalRail() -> some ToolbarContent {
        if #available(iOS 27.1, *) { axisBehavior(.verticalPreferred) } else { self }
    }
}

private struct FittedSheet: ViewModifier {
    @State private var height: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .onScrollGeometryChange(for: CGFloat.self) { geometry in
                geometry.contentSize.height + geometry.contentInsets.top + geometry.contentInsets.bottom
            } action: { _, height in
                self.height = height
            }
            .presentationDetents(height > 0 ? [.height(height)] : [.medium])
            .presentationDragIndicator(.visible)
            .presentationBackground(Palette.sheet)
    }
}

/// A sheet's round Close in the bars' clear glass (`Glass.bar`): the system draws its own frosted, with no way to change it
/// (owner, 17 Dec 2026).
private struct BarButton: View {
    private static let mark: CGFloat = 24

    fileprivate let glyph: Glyph.Mark
    fileprivate let label: String
    fileprivate let action: () -> Void

    fileprivate var body: some View {
        Button(action: action) {
            Glyph(glyph, size: Self.mark)
                .foregroundStyle(Palette.fg)
                .frame(width: Metrics.tapTarget, height: Metrics.tapTarget)
                .glassEffect(.bar.interactive(), in: .circle)
                .contentShape(.circle)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityShowsLargeContentViewer {
            Label {
                Text(label)
            } icon: {
                Glyph(glyph)
            }
        }
    }
}
