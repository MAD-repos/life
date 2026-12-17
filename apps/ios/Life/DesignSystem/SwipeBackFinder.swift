import UIKit

/// An empty controller in a page (`SwipeBack`), there to reach the navigation controller around it.
internal final class SwipeBackFinder: UIViewController {
    override internal func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        guard let stack = navigationController else { return }
        for swipe in [stack.interactivePopGestureRecognizer, stack.interactiveContentPopGestureRecognizer] {
            if let swipe { SwipeBackGate.stand(before: swipe, of: stack) }
        }
    }

    deinit { _ = () }
}
