import LifeUI
import SwiftUI

/// The notice at the end of the thread: while a tapped notification's read is under way, it says Life's words are on
/// their way. Life out of reach and back online are the app's `ConnectionToast`, never a turn.
struct Notices: View {
    @Environment(LifeStore.self) private var life

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
            if life.isReadingForTap {
                HStack(spacing: Metrics.Spacing.s) {
                    Spinner(size: .small)
                    Text("Reading what Life sent…").font(.line).foregroundStyle(Palette.muted)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }
}
