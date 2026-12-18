import Foundation

/// Pure geometry and reading-anchor rules for the iPhone Duo card contract (SHARED-RULES §9):
/// - Folded and open portrait: one column capped around 560 pt wide.
/// - Open landscape (wide and tall enough not to be a folded phone held sideways): two panes side by side — left pane
///   for question, context and proof; right pane for outgoing words or decision and all answers together.
/// - Rotation between single-column and split layout maps the active scroll position so the owner keeps their place.
public enum DuoCardLayout {
    public enum Pane: Equatable, Sendable {
        case context
        case actions
    }

    public struct SplitOffsets: Equatable, Sendable {
        public let context: Double
        public let actions: Double

        public init(context: Double, actions: Double) {
            self.context = context
            self.actions = actions
        }
    }

    /// True only when the container is wide and tall enough for side-by-side panes (iPhone Duo open landscape).
    public static func isSplit(width: Double, height: Double, minWidth: Double, minHeight: Double) -> Bool {
        width >= minWidth && height >= minHeight && width > height
    }

    /// Maps a single-column scroll offset into split-pane offsets when rotating from portrait/folded into open landscape.
    public static func splitOffsets(fromSingleOffset offset: Double, contextHeight: Double, spacing: Double)
        -> SplitOffsets
    {
        let clamped = max(0, offset)
        let threshold = contextHeight + spacing * 0.5
        if contextHeight > 0, clamped > threshold {
            return SplitOffsets(context: contextHeight, actions: max(0, clamped - contextHeight - spacing))
        }
        return SplitOffsets(context: clamped, actions: 0)
    }

    /// Maps the split-pane offsets back into a single-column offset when rotating from open landscape to portrait/folded.
    public static func singleOffset(
        contextOffset: Double, actionsOffset: Double, lastPane: Pane, contextHeight: Double, spacing: Double
    ) -> Double {
        if lastPane == .actions, actionsOffset > 0 {
            return max(0, contextHeight + spacing + actionsOffset)
        }
        return max(0, contextOffset)
    }
}
