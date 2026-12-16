import LifeWire
import LifeUI
import SwiftUI

struct PairOtherOptionsSheet: View {
    let onClose: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.l) {
            SheetHeader(title: PhoneCopy.pairOtherWaysTitle, font: .header, close: onClose)

            // No paste option: the Mac's setup shows a QR and a code, never a link to copy.
            OnboardingNoteCard(
                icon: .camera,
                title: PhoneCopy.pairCameraScanTitle,
                message: PhoneCopy.pairCameraScanMessage
            )

            Spacer(minLength: 0)
        }
        .padding(.horizontal, Metrics.gutter)
        .padding(.top, Metrics.Spacing.xl)
        .padding(.bottom, Metrics.Spacing.l)
    }
}
