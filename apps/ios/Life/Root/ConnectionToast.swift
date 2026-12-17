import LifeUI
import SwiftUI

/// Life out of reach, said once for the whole app (owner, 16 Dec 2026): one small glass capsule at the top of the
/// screen, over both tabs and every page pushed on them. "You're offline" (no network on the phone) or "Your computer
/// isn't answering" (a network, but no answer from Life), with since when; a tap shows what that means where he is
/// (the thread: what waits; Messaging: chat changes wait for the computer). Once Life answers again it settles in place
/// for a few seconds, "Back online", with how many of his waiting answers went ("Back online · 1 sent") or that the
/// waiting ones were dropped ("Back · caught up"), then goes.
///
/// Floating at the top over the tab view, just under the top bars (`RootView`; the owner's exception to nothing over the
/// thread, 17 Dec 2026).
/// A sheet covers it, so a sheet keeps its own inline mark (`MessagingOutOfReach`).
struct ConnectionToast: View {
    @Environment(LifeStore.self) private var life
    @Environment(OutsideThreadDoor.self) private var door: OutsideThreadDoor?
    /// Life answers again after the toast said it couldn't: "Back" stands for a few seconds.
    @State private var isBack = false
    @State private var isOpen = false
    @ScaledMetric private var mark: CGFloat = 15

    var body: some View {
        Group {
            if life.isOutOfReach {
                outOfReachToast(OutOfReachNotice.of(isOffline: life.isOffline))
            } else if isBackShown {
                backToast(backWords)
            }
        }
        .frame(maxWidth: .infinity)
        // Under the top bars (their 44 pt controls), so it never covers Back or a bar's buttons.
        .padding(.top, Metrics.tapTarget + Metrics.Spacing.s)
        .motion(Motion.standard, value: life.isOutOfReach)
        .motion(Motion.standard, value: isBackShown)
        .onChange(of: life.isOutOfReach) { wasOut, isOut in
            isOpen = false
            isBack = wasOut && !isOut
            // A count from an earlier time back never stands for this one.
            if isOut { life.cards.caughtUp = nil }
        }
    }

    /// Back in reach, said once his waiting answers have gone (their count, `caughtUp`, comes after the flush that
    /// follows reach), or at once when none waited.
    private var isBackShown: Bool {
        isBack && (life.cards.caughtUp != nil || life.cards.queued.entries.isEmpty)
    }

    private var backWords: String {
        guard let back = life.cards.caughtUp else { return "Back online" }
        return back.sent == 0 ? "Back · caught up" : "Back online · \(back.sent) sent"
    }

    /// Out of reach: what's wrong and since when, and on a tap what that means where he is.
    private func outOfReachToast(_ notice: OutOfReachNotice) -> some View {
        toast {
            VStack(spacing: Metrics.Spacing.xs / 2) {
                HStack(spacing: Metrics.Spacing.s) {
                    Glyph(notice.mark, size: mark).foregroundStyle(Palette.muted)
                    Text(notice.title).font(.lineStrong).foregroundStyle(Palette.fg)
                    if let since = notice.since(life.outOfReachSince) {
                        Text(since).font(.line).foregroundStyle(Palette.muted)
                    }
                }
                if isOpen {
                    Text(line(notice)).font(.line).foregroundStyle(Palette.muted)
                        .multilineTextAlignment(.center).transition(Motion.fade)
                }
            }
        }
        .contentShape(.rect)
        .onTapGesture { toggle() }
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { toggle() }
        .accessibilityLabel(notice.title(since: life.outOfReachSince))
        .accessibilityValue(line(notice))
        .accessibilityIdentifier(AID.noticeOutOfReach)
        .transition(Motion.appears)
    }

    /// Back in reach: the words say how his waiting answers went.
    private func backToast(_ words: String) -> some View {
        toast {
            HStack(spacing: Metrics.Spacing.s) {
                Glyph(.tick, size: mark).foregroundStyle(Palette.ok)
                Text(words).font(.lineStrong).foregroundStyle(Palette.fg)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(words)
        .accessibilityIdentifier(AID.noticeBack)
        .transition(Motion.appears)
        // Again from the start when the waiting answers' count lands after Life is back.
        .task(id: life.cards.caughtUp) { await settle() }
    }

    /// The glass, its corners a capsule's on one line and kept as it opens to two.
    private func toast(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .padding(.horizontal, Metrics.Spacing.l)
            .padding(.vertical, Metrics.Spacing.s)
            .frame(minHeight: Metrics.tapTarget)
            .glassEffect(.regular, in: .rect(cornerRadius: Metrics.tapTarget / 2))
            .padding(.horizontal, Metrics.gutter)
            .padding(.vertical, Metrics.Spacing.xs)
    }

    /// What being out of reach means where he is: on Messaging, chat changes wait for the computer; elsewhere what he
    /// does waits (and how many answers wait), or, with a network, that nothing is lost.
    private func line(_ notice: OutOfReachNotice) -> String {
        if door?.selectedTab == .messaging { return notice.messagingWords }
        let waiting = life.cards.queued.entries.count
        return life.isOffline ? (waiting > 0 ? "\(waiting) waiting to go" : "What you do waits") : "Nothing is lost"
    }

    private func toggle() { Motion.animate(Motion.standard) { isOpen.toggle() } }

    private func settle() async {
        try? await Task.sleep(for: .seconds(4))
        guard !Task.isCancelled else { return }
        isBack = false
        life.cards.caughtUp = nil
    }
}
