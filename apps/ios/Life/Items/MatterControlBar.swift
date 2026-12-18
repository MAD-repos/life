import LifeWire
import LifeUI
import SwiftUI

struct MatterControlBar: View {
    let matterId: String
    let mover: Matter.NextMover
    /// Highlight the status dot in `flag` when the matter is stuck or looks done awaiting confirmation.
    internal var isNeedsOwner: Bool = false
    /// Its line under who moves next: how it closed, else what Life may do on it unasked while Life moves it.
    let detail: String?
    let canChangeResponsibility: Bool
    let isBusy: Bool
    let isDisabled: Bool
    let failureReason: String?
    /// When true (owner-holding hero, Fig 4), draws one quiet full-width hand-back pill with its effect line beneath
    /// instead of a boxed status strip.
    internal var isQuietAction: Bool = false
    let toggleHold: () -> Void

    private var isOwnerHolding: Bool { mover == .owner }

    private var dotColor: Color {
        if isNeedsOwner { return Palette.flag }
        return switch mover {
        case .life: Palette.ok
        case .owner: Palette.fg
        case .waitingOnSomeone, .closed: Palette.muted
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
            if isQuietAction {
                quietActionBody
            } else {
                compactBarBody
            }

            if let failureReason, !failureReason.isEmpty {
                Text(failureReason)
                    .font(.line)
                    .foregroundStyle(Palette.flag)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder private var quietActionBody: some View {
        if canChangeResponsibility {
            VStack(spacing: Metrics.Spacing.xs) {
                Button(action: toggleHold) {
                    Text(isOwnerHolding ? PhoneCopy.letLifeHandleIt : "I’m handling it")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.pill(.quiet, size: .large, isBusy: isBusy))
                .disabled(isDisabled || isBusy)
                .identified(AID.matterHold(matterId))

                if let detail, !detail.isEmpty {
                    Text(detail)
                        .font(.meta)
                        .foregroundStyle(Palette.muted)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity)
                }
            }
        }
    }

    private var compactBarBody: some View {
        HStack(spacing: Metrics.Spacing.m) {
            VStack(alignment: .leading, spacing: Metrics.Spacing.zero) {
                HStack(spacing: Metrics.Spacing.s) {
                    Circle()
                        .fill(dotColor)
                        .frame(width: Metrics.flagDot, height: Metrics.flagDot)
                        .accessibilityHidden(true)
                    Text(mover.label)
                        .font(.bodyStrong)
                        .foregroundStyle(Palette.fg)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let detail {
                    Text(detail)
                        .font(.line)
                        .foregroundStyle(Palette.muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.leading, Metrics.flagDot + Metrics.Spacing.s)
                }
            }
            Spacer(minLength: 0)
            if canChangeResponsibility {
                Button(isOwnerHolding ? PhoneCopy.letLifeHandleIt : "I’m handling it", action: toggleHold)
                    .buttonStyle(.pill(.quiet, size: .compact, isBusy: isBusy))
                    .disabled(isDisabled || isBusy)
                    .identified(AID.matterHold(matterId))
            }
        }
        .padding(.horizontal, Metrics.Spacing.m)
        .padding(.vertical, Metrics.Spacing.s)
        .card(Palette.paper)
    }
}
