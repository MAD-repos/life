import LifeNavigation
import LifeUI
import SwiftUI

/// Life out of reach, said once for the whole app (owner, 16 Dec 2026), as a toast: "You're offline" (no network on the
/// phone) or "Your computer isn't answering" (a network, but no answer from Life), with since when; a tap shows what
/// that means where he is (the thread: what waits; Messaging: chat changes wait for the computer). Once Life answers
/// again the same toast says "Back online" for a few seconds, with how many of his waiting answers went ("1 sent") or
/// that the waiting ones were dropped ("caught up").
///
/// `ToastHost` draws it. A sheet covers it, so a sheet keeps its own inline mark (`MessagingOutOfReach`).
private struct ConnectionToast: ViewModifier {
    private struct Posted: Equatable {
        let toast: Toast
        let stay: Toasts.Stack.Stay
    }

    @Environment(LifeStore.self) private var life
    @Environment(Toasts.self) private var toasts
    @Environment(OutsideThreadDoor.self) private var door: OutsideThreadDoor?
    /// The pairing the toast said was out of reach, until "Back" was said too. Kept through the moment Life answers
    /// again, so the same toast turns from one into the other.
    @State private var outOfReachPairing: Int?

    func body(content: Content) -> some View {
        content
            .onChange(of: life.isOutOfReach, initial: true) { _, isOut in
                guard isOut else { return }
                outOfReachPairing = life.cards.pairing
                // A count from an earlier time back never stands for this one.
                life.cards.caughtUp = nil
            }
            // Another Life, or none: nothing said of the last one stays, nor that he put it away.
            .onChange(of: life.cards.pairing) { _, pairing in
                outOfReachPairing = life.isOutOfReach ? pairing : nil
                toasts.withdraw(.connection)
                say(posted)
            }
            .onChange(of: posted, initial: true) { _, posted in say(posted) }
            // "Back" was said. Asked of the stack now: a "Back" just posted is still being said.
            .onChange(of: toasts.stack.holds(.connection)) {
                guard !toasts.stack.holds(.connection), isBackShown else { return }
                outOfReachPairing = nil
                life.cards.caughtUp = nil
            }
            .onDisappear { toasts.withdraw(.connection) }
    }

    private func say(_ posted: Posted?) {
        if let posted {
            toasts.post(posted.toast, about: .connection, stay: posted.stay)
        } else {
            toasts.withdraw(.connection)
        }
    }

    private var posted: Posted? {
        if life.isOutOfReach {
            let notice = OutOfReachNotice.of(isOffline: life.isOffline)
            let toast = Toast(
                mark: notice.mark, title: notice.title, detail: notice.since(life.outOfReachSince),
                more: more(notice), accessibilityID: AID.noticeOutOfReach)
            return Posted(toast: toast, stay: .untilWithdrawn)
        }
        return isBackShown ? Posted(toast: back, stay: .seconds(4)) : nil
    }

    /// Back in reach, said once his waiting answers have gone (their count, `caughtUp`, comes after the flush that
    /// follows reach), or at once when none waited.
    private var isBackShown: Bool {
        !life.isOutOfReach && outOfReachPairing == life.cards.pairing
            && (life.cards.caughtUp != nil || life.cards.queued.entries.isEmpty)
    }

    private var back: Toast {
        let caughtUp = life.cards.caughtUp
        let hasSent = caughtUp.map { $0.sent > 0 } ?? true
        return Toast(
            mark: .tick, isDone: true, title: hasSent ? "Back online" : "Back",
            detail: caughtUp.map { $0.sent > 0 ? "\($0.sent) sent" : "caught up" },
            accessibilityID: AID.noticeBack)
    }

    /// What being out of reach means where he is: on Messaging, chat changes wait for the computer; elsewhere that
    /// nothing goes out in his name, how many of his answers wait, and that nothing is lost (SHARED-RULES §5, 18 Dec).
    private func more(_ notice: OutOfReachNotice) -> String {
        if door?.selectedTab == .messaging { return notice.messagingWords }
        let waiting = life.cards.queued.entries.count
        let answers = waiting == 1 ? "1 answer waits" : "\(waiting) answers wait"
        let lines: [String?] = [
            UICopy.offlineNoSend,
            waiting > 0 ? "\(answers) for your computer. \(PhoneCopy.offlineChangedNote)" : nil,
            "Nothing is lost.",
        ]
        return lines.compactMap(\.self).joined(separator: "\n")
    }
}

extension View {
    /// Posts Life out of reach, and back, as a toast (`ConnectionToast`).
    func connectionToast() -> some View { modifier(ConnectionToast()) }
}
