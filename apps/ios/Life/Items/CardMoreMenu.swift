import LifeUI
import SwiftUI

/// Top-right ••• overflow menu on a card or page (SHARED-RULES §2): holds destructive and secondary closure actions
/// such as Drop and "No reply needed", each with its consequence line beneath its label.
struct CardMoreMenu: View {
    struct Item: Identifiable {
        let id: String
        let label: String
        let effect: String?
        var role: ButtonRole? = nil
        var isDisabled = false
        var accessibilityID: String? = nil
        let action: () -> Void
    }

    let items: [Item]

    var body: some View {
        Menu {
            ForEach(items) { item in
                Button(role: item.role, action: item.action) {
                    Text(item.label)
                    if let effect = item.effect, !effect.isEmpty {
                        Text(effect)
                    }
                }
                .disabled(item.isDisabled)
                .identified(item.accessibilityID)
            }
        } label: {
            Glyph(.more, size: 18)
                .foregroundStyle(Palette.fg)
        }
        .accessibilityLabel(PhoneCopy.more)
        .accessibilityIdentifier(AID.askMoreMenu)
    }
}
