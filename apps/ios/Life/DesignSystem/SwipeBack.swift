import SwiftUI
import UIKit

/// Keeps the swipe back, from the edge and from anywhere on the page, where Life draws its own Back: with its button
/// hidden the system refuses both on a page that doesn't zoom out of a row (NP1's flow).
internal struct SwipeBack: UIViewControllerRepresentable {
    internal func makeUIViewController(context _: Context) -> SwipeBackFinder { SwipeBackFinder() }

    internal func updateUIViewController(_: SwipeBackFinder, context _: Context) {
        // It acts as its page appears.
    }
}
