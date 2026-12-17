import UIKit

/// Asks the system whether a swipe back may begin as if its Back were showing, and passes it every other question.
nonisolated internal final class SwipeBackGate: NSObject, UIGestureRecognizerDelegate {
    @MainActor private static var key: UInt8 = 0

    private weak var stack: UINavigationController?
    private weak var system: (any UIGestureRecognizerDelegate)?

    private init(stack: UINavigationController, system: (any UIGestureRecognizerDelegate)?) {
        self.stack = stack
        self.system = system
    }

    /// Once per recognizer, which holds its delegate weakly: the gate lives as long as it does.
    @MainActor
    internal static func stand(before swipe: UIGestureRecognizer, of stack: UINavigationController) {
        guard !(swipe.delegate is Self) else { return }
        let gate = Self(stack: stack, system: swipe.delegate)
        objc_setAssociatedObject(swipe, &key, gate, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        swipe.delegate = gate
    }

    @MainActor
    internal func gestureRecognizerShouldBegin(_ swipe: UIGestureRecognizer) -> Bool {
        asIfBackShows { system?.gestureRecognizerShouldBegin?(swipe) ?? false }
    }

    @MainActor
    internal func gestureRecognizer(_ swipe: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        asIfBackShows { system?.gestureRecognizer?(swipe, shouldReceive: touch) ?? true }
    }

    override internal func responds(to selector: Selector?) -> Bool {
        super.responds(to: selector) || system?.responds(to: selector) == true
    }

    override internal func forwardingTarget(for _: Selector?) -> Any? { system }

    @MainActor
    private func asIfBackShows(_ answer: () -> Bool) -> Bool {
        guard let page = stack?.topViewController?.navigationItem, page.hidesBackButton else { return answer() }
        page.hidesBackButton = false
        defer { page.hidesBackButton = true }
        return answer()
    }

    deinit { _ = () }
}
