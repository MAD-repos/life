import XCTest

/// Taps that wait for the screen to hold still first.
extension FlowTest {
    /// Waits until `element` holds still (the same frame twice in a row): a tap aimed while the screen still moves lands
    /// on what is there by then.
    internal func comesToRest(_ element: XCUIElement) {
        var last: CGRect = .null
        poll("\(element) at rest") {
            let frame: CGRect = element.exists ? element.frame : .null
            defer { last = frame }
            return !frame.isEmpty && !frame.isInfinite && frame == last
        }
    }

    internal func tapAtRest(_ element: XCUIElement) {
        comesToRest(element)
        element.tap()
    }

    /// A link in a SwiftUI text has no activation point XCTest trusts; its frame's middle is on its words (one line).
    internal func tapMiddle(of link: XCUIElement) {
        comesToRest(link)
        let half: Double = 0.5
        link.coordinate(withNormalizedOffset: CGVector(dx: half, dy: half)).tap()
    }
}
