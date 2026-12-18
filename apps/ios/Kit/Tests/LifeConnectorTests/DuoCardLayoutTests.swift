import LifeNavigation
import Testing

/// SHARED-RULES §9: iPhone Duo split detection and reading-anchor preservation across portrait ↔ landscape rotation.
@Test func duoCardLayoutSplitThresholdsMatchFoldedAndOpenSizes() {
    let minWidth = 700.0
    let minHeight = 550.0
    // iPhone 18 Pro portrait & landscape: single column.
    #expect(!DuoCardLayout.isSplit(width: 402, height: 874, minWidth: minWidth, minHeight: minHeight))
    #expect(!DuoCardLayout.isSplit(width: 874, height: 402, minWidth: minWidth, minHeight: minHeight))
    // iPhone Duo folded portrait & landscape: single column.
    #expect(!DuoCardLayout.isSplit(width: 393, height: 852, minWidth: minWidth, minHeight: minHeight))
    #expect(!DuoCardLayout.isSplit(width: 852, height: 393, minWidth: minWidth, minHeight: minHeight))
    // iPhone Duo open portrait: single column (width <= height).
    #expect(!DuoCardLayout.isSplit(width: 786, height: 852, minWidth: minWidth, minHeight: minHeight))
    // iPhone Duo open landscape: two-pane split.
    #expect(DuoCardLayout.isSplit(width: 852, height: 786, minWidth: minWidth, minHeight: minHeight))
}

@Test func duoScrollAnchorPreservesReadingPositionAcrossRotation() {
    let contextHeight = 420.0
    let spacing = 20.0

    // Reading mid-context in portrait -> lands at the same offset in the left pane, actions at top.
    let midContext = DuoCardLayout.splitOffsets(
        fromSingleOffset: 180, contextHeight: contextHeight, spacing: spacing)
    #expect(midContext == DuoCardLayout.SplitOffsets(context: 180, actions: 0))
    #expect(
        DuoCardLayout.singleOffset(
            contextOffset: midContext.context, actionsOffset: midContext.actions, lastPane: .context,
            contextHeight: contextHeight, spacing: spacing) == 180)

    // Scrolled into the actions area in portrait -> lands in the right pane at the corresponding offset.
    let inActions = DuoCardLayout.splitOffsets(
        fromSingleOffset: 540, contextHeight: contextHeight, spacing: spacing)
    #expect(inActions == DuoCardLayout.SplitOffsets(context: 420, actions: 100))
    #expect(
        DuoCardLayout.singleOffset(
            contextOffset: inActions.context, actionsOffset: inActions.actions, lastPane: .actions,
            contextHeight: contextHeight, spacing: spacing) == 540)

    // Negative bounce offsets clamp cleanly to zero.
    #expect(
        DuoCardLayout.splitOffsets(fromSingleOffset: -24, contextHeight: contextHeight, spacing: spacing)
            == DuoCardLayout.SplitOffsets(context: 0, actions: 0))
    #expect(
        DuoCardLayout.singleOffset(
            contextOffset: -12, actionsOffset: 0, lastPane: .context, contextHeight: contextHeight, spacing: spacing)
            == 0)
}
