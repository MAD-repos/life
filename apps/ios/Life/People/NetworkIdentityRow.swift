import LifeWire
import LifeUI
import SwiftUI

struct NetworkIdentityRow: View {
    let identity: RequestForOwner.NetworkIdentity

    @Environment(\.openURL) private var openURL
    /// The system took no app for the chat's link: said under the row.
    @State private var isUnopened = false

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
            HStack(spacing: Metrics.Spacing.m) {
                avatar
                VStack(alignment: .leading, spacing: Metrics.Spacing.xs / 2) {
                    Text(primaryTitle).font(.rowTitle).foregroundStyle(Palette.fg).textSelection(.enabled)
                    if let line { Text(line).font(.line).foregroundStyle(Palette.muted).textSelection(.enabled) }
                }
                Spacer(minLength: 0)
            }
            if let url = identity.openUrl {
                QuietChip(UICopy.openChat(identity.network.map(NetworkName.app) ?? "chat"), symbol: "arrow.up.right") {
                    isUnopened = false
                    openURL(url) { isUnopened = !$0 }
                }
            }
            if isUnopened { Text(GlanceCopy.couldnTOpenTheChat).font(.line).foregroundStyle(Palette.flag) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .motion(Motion.standard, value: isUnopened)
    }

    @ViewBuilder private var avatar: some View {
        if let party = identity.party {
            Face(party: party, size: Metrics.disc)
        } else if displayName == nil, let network = identity.network {
            NetworkMark(network: network, size: 22).frame(
                width: Metrics.disc, height: Metrics.disc
            )
            .background(Palette.tint, in: .circle)
        } else if let displayName {
            let initials: String = SaidWords.initials(displayName)
            Group {
                if initials.isEmpty { LifeIcon("person") } else { Text(initials) }
            }
            .font(.rowTitle).foregroundStyle(Palette.muted)
            .frame(width: Metrics.disc, height: Metrics.disc).background(Palette.tint, in: .circle)
        } else {
            LifeIcon("person")
                .font(.rowTitle).foregroundStyle(Palette.muted)
                .frame(width: Metrics.disc, height: Metrics.disc).background(Palette.tint, in: .circle)
        }
    }

    /// Real display name from the network or matched person, ignoring blank strings.
    private var displayName: String? {
        identity.shownName?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
            ?? identity.party?.name.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
    }

    /// Leads with the real display name, falling back to the handle/email before a generic label.
    private var primaryTitle: String {
        displayName ?? identity.handle?.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty ?? "Unknown sender"
    }

    /// The network, then the handle when not already leading as the primary title.
    private var line: String? {
        let subHandle: String? = displayName == nil ? nil : identity.handle
        return [identity.network, subHandle].compactMap(\.self).joined(separator: " · ").nilIfEmpty
    }
}
