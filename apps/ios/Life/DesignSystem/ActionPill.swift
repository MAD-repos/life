import LifeUI
import SwiftUI

/// One action control for setup rows and full-width steps, using the canonical pill's sizing and colors.
struct ActionPill: View {
    var isCompact = true
    let title: String
    var isFilled = true
    var isBusy = false
    var loadingTitle = "Working…"
    var approvedTitle = GlanceCopy.allowed
    var state: ActionPillState?
    var allowTapWhenApproved = false
    let action: () -> Void
    @State private var isShowingLoading = false

    private var requestedPhase: ActionPillState { state ?? (isBusy ? .loading : .idle) }
    private var phase: ActionPillState { requestedPhase == .loading && !isShowingLoading ? .idle : requestedPhase }

    var body: some View {
        Button(action: action) {
            HStack(spacing: Metrics.Spacing.s) {
                if phase == .loading { Spinner(size: .small) }
                if phase == .approved { Glyph(.tick, size: Metrics.Spacing.m) }
                if !isCompact || phase == .idle {
                    Text(phase == .idle ? title : phase == .loading ? loadingTitle : approvedTitle)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .buttonStyle(
            .pill(
                phase == .approved ? .done : isFilled ? .filled : .quiet,
                size: isCompact ? .compact : .large, isCompactWidth: isCompact)
        )
        .allowsHitTesting(requestedPhase == .idle || (allowTapWhenApproved && requestedPhase == .approved))
        .motion(
            phase == .approved ? Motion.pillApproved : phase == .loading ? Motion.pillLoading : Motion.pillIdle,
            value: phase
        )
        .sensoryFeedback(.impact(weight: .light), trigger: phase) { _, new in new == .loading }
        .sensoryFeedback(.success, trigger: phase) { _, new in new == .approved }
        .task(id: requestedPhase) {
            guard requestedPhase == .loading else { isShowingLoading = false; return }
            try? await Task.sleep(for: Motion.loadingGrace)
            guard !Task.isCancelled else { return }
            isShowingLoading = true
        }
    }
}

enum ActionPillState: Equatable { case idle, loading, approved }
