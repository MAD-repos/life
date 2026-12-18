import LifeUI
import SwiftUI

/// Where every toast shows: floating at the top of the app, just under the top bars (never over Back or a bar's
/// buttons), newest first, each its own glass capsule. It takes no room from the screen, and a touch beside a toast
/// reaches the page. `RootView` places it, alone; a sheet covers it.
struct ToastHost: View {
    @Environment(Toasts.self) private var toasts

    var body: some View {
        // One container, so the capsules bend the same light; its spacing is their gap, so at rest none pulls another.
        GlassEffectContainer(spacing: Metrics.Spacing.s) {
            VStack(spacing: Metrics.Spacing.s) {
                ForEach(toasts.stack.shown) { entry in
                    ToastView(entry: entry).appears(AnyTransition(ToastTravel()))
                }
            }
            .frame(maxWidth: .infinity)
            .onGeometryChange(for: CGRect.self) {
                $0.frame(in: .global)
            } action: { frame in
                Motion.animate(Motion.toast) {
                    toasts.shownHeight = frame.height
                    toasts.shownBottom = frame.height > 0 ? frame.maxY : 0
                }
            }
        }
        .padding(.top, Metrics.tapTarget + Metrics.Spacing.m)
        // Each toast is felt and, with VoiceOver, heard as it lands.
        .sensoryFeedback(trigger: toasts.arrival) { _, arrival in
            arrival?.toast.isDone == true ? .success : .impact(weight: .light)
        }
        .onChange(of: toasts.arrival) { _, arrival in
            if let arrival { AccessibilityNotification.Announcement(arrival.toast.spoken).post() }
        }
    }
}

/// How a toast comes and goes: its glass forms and dissolves by itself (`glassEffectTransition`), never a faded pane, as
/// it settles the last few points down into place, or lifts off them.
private struct ToastTravel: Transition {
    func body(content: Content, phase: TransitionPhase) -> some View {
        content.offset(y: phase.isIdentity ? 0 : -Metrics.Spacing.l).opacity(phase.isIdentity ? 1 : 0)
    }
}
