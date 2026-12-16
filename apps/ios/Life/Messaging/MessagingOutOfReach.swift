import LifeUI
import SwiftUI

/// Messaging's out-of-reach mark inline at the top of a sheet (forward, chat info, edited versions, Messaging's settings,
/// the draft's landing page): a sheet covers the app's `ConnectionToast`, so it says it in place.
struct MessagingOutOfReach: View {
    @Environment(LifeStore.self) private var life

    var body: some View {
        if life.isOutOfReach {
            let notice = OutOfReachNotice.of(isOffline: life.isOffline)
            NoticeBlock(
                title: notice.title, message: notice.messagingLine(since: life.outOfReachSince), mark: notice.mark
            )
            .transition(Motion.appears)
        }
    }
}
