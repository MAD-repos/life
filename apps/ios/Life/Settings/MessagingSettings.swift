import LifeMessaging
import LifeNavigation
import LifeWire
import LifeUI
import SwiftUI

/// Settings → Messaging's networks (§8.3), under the section's own rows from `read_settings` ("Show chats by",
/// `phone.messagingRows`, carried out by `PhoneSettings`): first "Archive automatically", a switch per kind of chat Life
/// archives in Life on its own (`change_local_chat_state {archiveKinds}`, the list's `archiveKinds`); then each network Life reads (the chat list's `networkReach`):
/// its draft notifications (On, Quiet, Off: `change_local_chat_state {source, notify}`) and his two signals, "Send read
/// receipts" and "Show when you’re typing" (`change_setting` of `messaging.<signal>`, rule `phone`), each drawn only
/// where the network carries it. Every network row acts at once, its tick only once Life saved the value shown, and goes back
/// with "Not saved" under it if Life refuses; out of reach Messaging's out-of-reach notice heads the screen and the
/// last read network cards show off, each faded as one.
struct MessagingSettings: View {
    /// The `read_settings` section it draws under.
    static let section = "messaging"

    @Environment(LifeStore.self) private var life

    private var list: ChatListStore { life.messaging.list }

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.xl) { networks }
            .motion(Motion.standard, value: list.read.value?.networkReach.map(\.source))
            // Settings may open before Messaging: its networks are the list's, read here once if none is held.
            .task {
                async let chats: Void = list.read.value == nil ? list.refresh() : ()
                async let integrations: Void = life.refreshIntegrations()
                _ = await (chats, integrations)
            }
    }

    @ViewBuilder private var networks: some View {
        if let held = list.read.value?.networkReach {
            if held.isEmpty {
                SettingsNote(text: "Connect your chats on your computer to choose how each one notifies.").padding(
                    .horizontal, Metrics.Spacing.l)
            }
            if !held.isEmpty { archiveAutomatically }
            ForEach(held, id: \.source) { network($0) }
        } else if life.isOutOfReach {
            // Nothing read yet: the notice above says why, this what waits on it.
            SettingsNote(
                text:
                    life.isOffline
                    ? "Each network’s choices show when you’re online"
                    : "Each network’s choices show when your computer answers"
            )
            .padding(.horizontal, Metrics.Spacing.l)
        } else if case .failed(let why) = list.read.phase {
            SettingsNote(text: "Life couldn’t read your networks: \(why)")
                .padding(.horizontal, Metrics.Spacing.l)
        } else {
            Spinner().frame(maxWidth: .infinity).padding(.vertical, Metrics.Spacing.l)
        }
    }

    /// "Archive automatically": a switch per kind of chat, its tick once Life saved it and, under it, why Life refused
    /// it. Out of reach the last read shows, off, the card faded as one.
    private var archiveAutomatically: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
            Caps("Archive automatically")
                .padding(.horizontal, Metrics.Spacing.l)
                .accessibilityAddTraits(.isHeader)
            SettingsBlock {
                ForEach(ChatKind.shown, id: \.self) { kind in
                    let key = ChatMarkKey.archiveKind(kind)
                    SettingSwitchRow(
                        title: kind.title, isOn: list.isArchivedAutomatically(kind), isTicked: list.isSaved(key),
                        refusal: refusal(key)
                    ) { isOn in
                        Task { await list.archiveAutomatically(kind, isOn: isOn) }
                    }
                }
                SettingsNote(text: "They move to Archived in Life only, and any chat you unarchive stays in your list.")
                    .padding(.bottom, Metrics.Spacing.m)
            }
            .disabled(life.isOutOfReach)
            .accessibilityHint(life.isOutOfReach ? OutOfReachNotice.of(isOffline: life.isOffline).messagingWords : "")
        }
    }

    /// A network's card: its reconnect row (when signed out and phone-reconnectable), draft notifications and the
    /// signals it takes, each with its tick once Life saved it and, under it, why Life refused it. Out of reach the
    /// last read shows, off, the card faded as one.
    private func network(_ network: ListedReach) -> some View {
        let notify: ChatNotify = list.notify(of: .source(network.source), read: network.notify) ?? .on
        let notifyKey = ChatMarkKey.notify(.source(network.source))
        let signals: [ChatSignal] = ChatSignal.allCases.filter { network.takes[$0] }
        let canReconnect: Bool =
            life.integrations.value?.integration("network:\(network.source)")?.canReconnectFromPhone == true
        return VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
            networkHeader(network, isFlagged: network.reach.state == .signedOut || canReconnect)
            SettingsBlock {
                if canReconnect { reconnectRow(for: network) }
                SettingValueRow(
                    title: "Draft notifications", choices: ChatNotify.levels.map(\.title), selection: notify.title,
                    isTicked: list.isSaved(notifyKey), note: notify.note, refusal: refusal(notifyKey)
                ) { title in
                    guard let picked = ChatNotify.levels.first(where: { $0.title == title }), picked != notify else {
                        return
                    }
                    Task { await list.notify(picked, for: .source(network.source)) }
                }
                signalRows(for: network, signals: signals)
            }
            .disabled(life.isOutOfReach)
            .accessibilityHint(life.isOutOfReach ? OutOfReachNotice.of(isOffline: life.isOffline).messagingWords : "")
        }
    }

    private func networkHeader(_ network: ListedReach, isFlagged: Bool) -> some View {
        HStack(spacing: Metrics.Spacing.xs) {
            NetworkMark(network: network.source)
            Caps(network.label)
            Text(network.reach.availability).font(.line).foregroundStyle(isFlagged ? Palette.flag : Palette.muted)
        }
        .padding(.horizontal, Metrics.Spacing.l)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private func reconnectRow(for network: ListedReach) -> some View {
        NavigationLink(value: SettingsPath.reconnectNetwork(source: network.source, label: network.label)) {
            Row(title: "Reconnect \(network.label)", detail: "Sign back in from this phone", isInList: true) {
                RowValue(text: PhoneCopy.reconnect)
            }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(AID.reconnectNetwork(network.source))
    }

    @ViewBuilder private func signalRows(for network: ListedReach, signals: [ChatSignal]) -> some View {
        ForEach(signals, id: \.self) { signal in
            let key = ChatMarkKey.signal(network.source, signal)
            SettingSwitchRow(
                title: signal.title, isOn: list.isOn(signal, in: network), isTicked: list.isSaved(key),
                refusal: refusal(key)
            ) { isOn in
                Task { await list.changeSignal(signal, on: isOn, source: network.source) }
            }
        }
        if signals.isEmpty {
            SettingsNote(text: "\(network.label) has no read receipt or typing settings for Life").padding(
                .bottom, Metrics.Spacing.m
            )
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// Why Life refused his newest write under `key`, while it shows.
    private func refusal(_ key: ChatMarkKey) -> String? {
        if case .failed(let failure, _) = list.markRuns[key] { return ChatListStore.notSaved(failure) }
        return nil
    }
}

extension ChatNotify {
    /// The levels he picks from, in order.
    static let levels: [ChatNotify] = [.on, .quiet, .off]

    /// Its name in a choice.
    var title: String {
        switch self {
        case .on, .unknown: GlanceCopy.on
        case .quiet: GlanceCopy.quiet
        case .off: GlanceCopy.off
        }
    }

    /// What it does, under the choice.
    var note: String {
        switch self {
        case .on, .unknown: "A notification when a draft is ready"
        case .quiet: "Delivered quietly, with no sound"
        case .off: "No notification. Drafts still wait in your inbox"
        }
    }
}

extension ChatKind {
    /// The kinds he switches, in order.
    static let shown: [ChatKind] = [.business]

    /// Its switch's words.
    var title: String {
        switch self {
        case .business, .unknown: "Business chats"
        }
    }
}

extension ChatSignal {
    /// Its switch's words.
    var title: String {
        switch self {
        case .readReceipts: "Send read receipts"
        case .typing: "Show when you’re typing"
        }
    }
}
