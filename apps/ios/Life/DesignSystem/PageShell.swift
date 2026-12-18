import LifeWire
import LifeUI
import SwiftUI
import UIKit

extension EnvironmentValues {
    /// The system bar stands on the right (iPhone Duo): the thread and pages end near it, as the ask field does.
    @Entry var hasTrailingSideBar = false
    /// Whether `PageShell` is currently rendering its iPhone Duo open-landscape two-pane split (SHARED-RULES §9).
    @Entry var isDuoSplitPane = false
}

/// Pure geometry rule for the iPhone Duo card contract (SHARED-RULES §9):
/// - Folded and open portrait: one column, capped at `Metrics.cardReadingWidth` (560 pt).
/// - Open landscape (wide and tall enough not to be a folded phone held sideways): two panes side by side — left pane
///   for question, context and proof; right pane for outgoing words or decision and all answers together.
enum DuoCardLayout {
    static func isSplit(width: CGFloat, height: CGFloat) -> Bool {
        width >= Metrics.duoSplitMinWidth && height >= Metrics.duoSplitMinHeight && width > height
    }
}

/// The scroll of a page pushed over the thread (Asks, Matters, People): full-bleed, so its content glides behind the
/// system's top bar and the persistent `AskField` (`.scrollEdgeEffectStyle(.soft, for: .vertical)`).
///
/// Supports the shared iPhone Duo card contract (SHARED-RULES §9):
/// - Folded and open portrait: one column, capped around 560 pt wide and centred.
/// - Open landscape (when a `decision` pane is provided): left pane = question, context and proof; right pane =
///   outgoing words or decision with destination and all answers together. Scroll positions survive rotation.
struct PageShell<Content: View, Actions: View, Trailing: View>: View {
    var trailingLabel: String?
    private let hasActionsPane: Bool
    private let hasTrailing: Bool
    @ViewBuilder var content: () -> Content
    @ViewBuilder var actions: () -> Actions
    @ViewBuilder var trailing: () -> Trailing
    // periphery:ignore - read through `$`, which Periphery misses on `@State`
    @State private var contextPosition = ScrollPosition()
    // periphery:ignore - read through `$`, which Periphery misses on `@State`
    @State private var actionsPosition = ScrollPosition()
    @State private var containerSize: CGSize = .zero
    @Environment(\.hasTrailingSideBar) private var hasTrailingSideBar
    @Environment(Toasts.self) private var toasts: Toasts?

    /// Top inset below the navigation bar applied outside the scroll viewport so a floating toast (`ToastHost`) stays
    /// clear of a page’s title at rest and throughout scrolling (SHARED-RULES §5).
    private var toastClearance: CGFloat {
        guard let toasts, !toasts.stack.shown.isEmpty else { return Metrics.Spacing.zero }
        let toastHeight = toasts.shownHeight > 0 ? toasts.shownHeight : Metrics.tapTarget
        return toastHeight + Metrics.Spacing.m
    }

    /// Bottom padding tall enough that the last answer and its effect line scroll completely clear of `BottomBarFade`.
    private var bottomClearance: CGFloat { Metrics.tapTarget + Metrics.Spacing.s }

    init(
        trailingLabel: String? = nil,
        @ViewBuilder content: @escaping () -> Content
    ) where Actions == EmptyView, Trailing == EmptyView {
        self.trailingLabel = trailingLabel
        self.hasActionsPane = false
        self.hasTrailing = false
        self.content = content
        self.actions = { EmptyView() }
        self.trailing = { EmptyView() }
    }

    init(
        trailingLabel: String? = nil,
        hasTrailing: Bool = true,
        @ViewBuilder trailing: @escaping () -> Trailing,
        @ViewBuilder content: @escaping () -> Content
    ) where Actions == EmptyView {
        self.trailingLabel = trailingLabel
        self.hasActionsPane = false
        self.hasTrailing = hasTrailing
        self.content = content
        self.actions = { EmptyView() }
        self.trailing = trailing
    }

    init(
        trailingLabel: String? = nil,
        hasTrailing: Bool = true,
        @ViewBuilder trailing: @escaping () -> Trailing,
        @ViewBuilder content: @escaping () -> Content,
        @ViewBuilder actions: @escaping () -> Actions
    ) {
        self.trailingLabel = trailingLabel
        self.hasActionsPane = true
        self.hasTrailing = hasTrailing
        self.content = content
        self.actions = actions
        self.trailing = trailing
    }

    private var isSplit: Bool {
        hasActionsPane && DuoCardLayout.isSplit(width: containerSize.width, height: containerSize.height)
    }

    var body: some View {
        Group {
            if isSplit {
                HStack(alignment: .top, spacing: Metrics.Spacing.xl) {
                    paneScroll(position: $contextPosition, followsKeyboard: false) {
                        content()
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)

                    paneScroll(position: $actionsPosition, followsKeyboard: true) {
                        actions()
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                .padding(.leading, Metrics.Spacing.l)
                .padding(.trailing, hasTrailingSideBar ? Metrics.Spacing.xs : Metrics.Spacing.l)
                .environment(\.isDuoSplitPane, true)
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: Metrics.Spacing.l) {
                        content()
                        if hasActionsPane {
                            actions()
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .readingWidth(Metrics.cardReadingWidth)
                    .padding(.leading, Metrics.Spacing.l)
                    .padding(.trailing, hasTrailingSideBar ? Metrics.Spacing.xs : Metrics.Spacing.l)
                    .padding(.top, Metrics.Spacing.s)
                    .padding(.bottom, bottomClearance)
                }
                .environment(\.isDuoSplitPane, false)
                // Even a short page drags, so a drag down pulls the keyboard away, as on the thread.
                .scrollBounceBehavior(.always, axes: .vertical)
                .scrollContentBackground(.hidden)
                .scrollEdgeEffectStyle(.soft, for: .vertical)
                .fadesAboveBottomBar()
                .scrollDismissesKeyboard(.interactively)
                .scrollPosition($contextPosition)
                .scrollsToBottomWithKeyboard($contextPosition)
                .fadesBelowToast(isShown: toastClearance > 0)
                .padding(.top, toastClearance)
                .motion(Motion.toast, value: toastClearance)
            }
        }
        .onGeometryChange(for: CGSize.self) {
            $0.size
        } action: {
            containerSize = $0
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let trailingLabel, !trailingLabel.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    Text(trailingLabel)
                        .font(.metaStrong)
                        .foregroundStyle(Palette.fg.opacity(Metrics.Opacity.notSent))
                        .accessibleLineLimit()
                }
                .sharedBackgroundVisibility(.hidden)
            }
            if hasTrailing, Trailing.self != EmptyView.self {
                ToolbarItem(placement: .topBarTrailing) {
                    trailing()
                }
            }
        }
    }

    private func paneScroll<Pane: View>(
        position: Binding<ScrollPosition>, followsKeyboard: Bool, @ViewBuilder body: () -> Pane
    ) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Metrics.Spacing.l) {
                body()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, Metrics.Spacing.s)
            .padding(.bottom, bottomClearance)
        }
        .scrollBounceBehavior(.always, axes: .vertical)
        .scrollContentBackground(.hidden)
        .scrollEdgeEffectStyle(.soft, for: .vertical)
        .fadesAboveBottomBar()
        .scrollDismissesKeyboard(.interactively)
        .scrollPosition(position)
        .modifier(OptionalKeyboardScroll(position: position, isEnabled: followsKeyboard))
        .fadesBelowToast(isShown: toastClearance > 0)
        .padding(.top, toastClearance)
        .motion(Motion.toast, value: toastClearance)
    }
}

private struct OptionalKeyboardScroll: ViewModifier {
    @Binding var position: ScrollPosition
    let isEnabled: Bool

    func body(content: Content) -> some View {
        if isEnabled {
            content.scrollsToBottomWithKeyboard($position)
        } else {
            content
        }
    }
}

extension View {
    /// Softens scrolled content as it leaves the top of a page padded below a floating toast (`ToastHost`).
    @ViewBuilder fileprivate func fadesBelowToast(isShown: Bool) -> some View {
        if isShown {
            mask {
                VStack(spacing: Metrics.Spacing.zero) {
                    LinearGradient(colors: [Palette.fg.opacity(0), Palette.fg], startPoint: .top, endPoint: .bottom)
                        .frame(height: Metrics.Spacing.l)
                    Rectangle()
                }
                .ignoresSafeArea(edges: .bottom)
            }
        } else {
            self
        }
    }
}

/// The one loading skeleton: full-screen Ask, Evidence, Matter and Profile pages and the Messaging tab's chat list while
/// their first read runs. It shows any already-known title or party at once, with redacted placeholders under it.

/// Shared unreachable or failed notice with a quiet retry button, used across full-screen pages (`Ask`, `Matter`,
/// `Profile`) when a read could not finish.

extension EnvironmentValues {
    /// Whether this layer (the thread, or one pushed page) is the one on top: the thread and every page stay mounted
    /// together, so a screen-wide event acts only on the top one.
    @Entry var isTopLayer = true
    /// The id of the pushed page this view is drawn in (`OutsideThreadDoor.Shown`): its files live as long as it does
    /// (`PageTempFiles`). Nil in the thread.
    @Entry var pageID: UUID?
    /// Whether this view is drawn in the thread itself, not in a page pushed over it.
    @Entry var isInThread = false
    /// The thread's namespace for the system zoom: a page grows from the row tapped to open it.
    @Entry var pageZoom: Namespace.ID?
}

extension View {
    /// What a page grows from when it opens and shrinks back into (`OutsideThreadDoor.open`'s `zoomFrom`, the same
    /// id); the system draws both. The id is the view's own (`zoomID`), so a ref shown on two layers never clashes.
    func pageZoomSource(_ id: String) -> some View { modifier(PageZoomSource(id: id)) }
}

/// A zoom source's id: the view's own scope (a `@State` UUID) and what it opens.
func zoomID(_ scope: UUID, _ what: String = "") -> String {
    "\(scope)/\(what)"
}

private struct PageZoomSource: ViewModifier {
    let id: String
    @Environment(\.pageZoom) private var namespace

    func body(content: Content) -> some View {
        if let namespace { content.matchedTransitionSource(id: id, in: namespace) } else { content }
    }
}

extension View {
    /// When the keyboard opens while he reads the end, the top layer's end (the newest lines, a page's buttons) rides
    /// up with it; scrolled back to earlier lines, nothing moves.
    func scrollsToBottomWithKeyboard(_ position: Binding<ScrollPosition>) -> some View {
        modifier(ScrollsToBottomWithKeyboard(position: position))
    }

}

/// The scroll's bottom edge: its visible height, the offset that shows the end, and whether he reads it.
private struct ScrollBottom: Equatable {
    var height: CGFloat
    var end: CGFloat
    var isNear: Bool
}

private struct ScrollsToBottomWithKeyboard: ViewModifier {
    @Binding var position: ScrollPosition
    @Environment(\.isTopLayer) private var isTopLayer
    /// Whether he was reading the end before the keyboard came.
    @State private var isNear = true
    /// While the keyboard opens over the end he was reading: the end rides up with it.
    @State private var isFollowing = false
    /// The end the ride is headed to, once it has started.
    @State private var ride: CGFloat?

    func body(content: Content) -> some View {
        content
            .onScrollGeometryChange(for: ScrollBottom.self) { geometry in
                // `scrollTo(y:)` counts from the content's top; `contentOffset` from above the top inset.
                let end = max(0, geometry.contentSize.height - geometry.containerSize.height)
                return ScrollBottom(
                    height: geometry.containerSize.height, end: end,
                    isNear: geometry.contentOffset.y + geometry.contentInsets.top >= end - geometry.containerSize.height
                        / 4)
            } action: { old, new in
                // The keyboard's part of the inset lands in one step the system animates: one ride on its curve. The
                // composer's part comes frame by frame; retargeting each frame would stall it, so it joins at the end.
                if isFollowing {
                    if ride == nil { Motion.animate(Motion.keyboard) { position.scrollTo(y: new.end) } }
                    ride = new.end
                } else if new.height >= old.height {
                    // Not as the height shrinks: the keyboard shrinks it a frame before its notice and the inset come.
                    isNear = new.isNear
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
                isFollowing = isTopLayer && isNear
            }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                if let ride { Motion.animate(Motion.standard) { position.scrollTo(y: ride) } }
                (isFollowing, ride) = (false, nil)
            }
            // Gone before it finished showing: no ride left to finish.
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
                (isFollowing, ride) = (false, nil)
            }
    }
}

/// The chat list's first load: a plain disc and two bars a row, each row's bars their own length so they read as
/// loading, not as a list of the same chat. Every row the same quiet fill (`tint`, as the app's other quiet surfaces);
/// the whole list breathes slowly so a long load never looks frozen; under Reduce Motion it stays still.
