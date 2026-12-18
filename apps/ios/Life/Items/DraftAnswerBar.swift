import LifeWire
import LifeUI
import SwiftUI

/// A draft's answers, the same on every surface (plan 2026-12-18-unified-draft, decision 8): "Send to Jonas" filled and
/// full width, then one-tap Later (Life's "Back <when>" under it, only when Life names that time) beside "I'll handle
/// it" (its effect from the wire), then the quick edits, "Change something…" and ••• ("No reply needed", the card's other answers, "Open
/// the chat ↗"). Which answer is which is the option's role, never its words (`DraftAnswers`); where the bar stands is
/// one state machine (`DraftBarState`). `context` trims it: the matter page keeps Send, Later and I'll handle it (its
/// Edit is in the draft's header); the chat page and the card keep everything. Value inputs and closures only: the
/// store and the send are `DraftCard`'s.
struct DraftAnswerBar: View {
    let ref: String
    let context: DraftView.Context
    let answers: DraftAnswers
    let destination: DraftDestination
    let state: DraftBarState
    /// Why Send can't go now (Life or the draft's own network out of reach), shown under it; nil: it can.
    let whyNotSend: String?
    /// The answers that send nothing can't go now: Life is out of reach and they can't wait for it (the chat page's
    /// never wait). Elsewhere they wait for Life, said on the card ("Waiting for your computer…").
    let isHeld: Bool
    /// The card's quick edits ("Shorter", "Warmer"), and the one Life is working on.
    var quickEdits: [String] = []
    var busyQuickEdit: String?
    let now: Date
    let pick: (RequestForOwner.Option) -> Void
    let later: () -> Void
    var change: (() -> Void)?
    var quickEdit: ((String) -> Void)?
    var openChat: (() -> Void)?
    /// "See card" from the chat page: the whole card, its context and every answer.
    var openCard: (() -> Void)?
    /// He is editing its words in the field: the field's send is the one primary, so this Send dims and waits (it would
    /// send the words as stored, not his edit).
    var isEditing = false

    @Environment(\.calendar) private var calendar
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.m) {
            switch state {
            case .open, .redrafting, .busy:
                if case .open(let failure?) = state {
                    Text(failure).font(.line).foregroundStyle(Palette.flag)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier(AID.askFailure(ref))
                }
                send
                secondRow
                if context != .matter { changes }
            case .later(let until):
                if let until {
                    Text(LaterWords.backLine(until, now: now, calendar: calendar))
                        .font(.line).foregroundStyle(Palette.muted)
                }
            case .sending, .done, .mayHaveGone:
                // The draft's own line says where the send stands; nothing here to tap.
                EmptyView()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .motion(Motion.standard, value: state)
    }

    private var busyOption: String? { if case .busy(let option) = state { option } else { nil } }
    private var isBusy: Bool { busyOption != nil }

    // MARK: Send, or "Updating reply…" while Life redrafts

    @ViewBuilder private var send: some View {
        if state == .redrafting {
            HStack(spacing: Metrics.Spacing.s) {
                Spinner(size: .small)
                Text(PhoneCopy.updatingReply)
            }
            .font(.heading).foregroundStyle(Palette.muted)
            .frame(maxWidth: .infinity, minHeight: PillStyle.Size.large.rawValue)
            .pillFill(Palette.tint)
            .accessibilityElement(children: .combine)
        } else if let option = answers.send {
            VStack(spacing: Metrics.Spacing.xs) {
                Button(destination.sendLabel) { pick(option) }
                    .buttonStyle(.pill(.filled, size: .large))
                    .frame(maxWidth: .infinity)
                    .disabled(whyNotSend != nil || isBusy || isEditing)
                    .accessibilityIdentifier(AID.askAnswer(ref, option.id))
                if let whyNotSend {
                    Text(whyNotSend).font(.meta).foregroundStyle(Palette.muted)
                        .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    // MARK: Later beside "I'll handle it"

    private var secondRow: some View {
        let handle: RequestForOwner.Option? = answers.takeOver ?? (context == .matter ? nil : answers.others.first)
        // At accessibility sizes stack both answers full-width so neither pill wraps tall nor cramps its caption (SHARED-RULES §9).
        let layout =
            dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: Metrics.Spacing.m))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Metrics.Spacing.s))
        return layout {
            if answers.hasLater { laterControl }
            if let handle {
                answerColumn(handle, effect: answers.effect(of: handle, now: now))
            }
        }
    }

    /// One tap, no menu and no time of his: Life brings it back at the time it names under the pill.
    private var laterControl: some View {
        VStack(spacing: Metrics.Spacing.xs) {
            Button(action: later) {
                HStack(spacing: Metrics.Spacing.s) {
                    if busyOption == OwnerRequestNotification.later { Spinner(size: .small) }
                    Text(UICopy.later)
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.pill(.quiet, size: .compact))
            .disabled(isHeld || isBusy)
            .accessibilityIdentifier(AID.askAnswer(ref, OwnerRequestNotification.later))
            if let back = answers.laterEffect(now: now) {
                Text(back).font(.meta).foregroundStyle(Palette.muted)
                    .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity)
    }

    private func answerColumn(_ option: RequestForOwner.Option, effect: String?) -> some View {
        VStack(spacing: Metrics.Spacing.xs) {
            Button {
                pick(option)
            } label: {
                HStack(spacing: Metrics.Spacing.s) {
                    if busyOption == option.id { Spinner(size: .small) }
                    Text(option.label)
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.pill(.quiet, size: .compact))
            .disabled(isHeld || isBusy)
            .accessibilityIdentifier(AID.askAnswer(ref, option.id))
            if let effect {
                Text(effect).font(.meta).foregroundStyle(Palette.muted)
                    .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity)
    }

    // MARK: Quick edits, "Change something…" and •••

    @ViewBuilder private var changes: some View {
        let more = moreAnswers
        let hasMenu = !more.isEmpty || (openChat != nil && context != .chat) || openCard != nil
        if !quickEdits.isEmpty || change != nil || hasMenu {
            EditChips(edits: state == .redrafting ? [] : quickEdits, busy: busyQuickEdit) { label in
                quickEdit?(label)
            } more: {
                if let change, state != .redrafting {
                    QuietChip(PhoneCopy.changeSomething, isMuted: true) { change() }
                        .fixedSize()
                        .accessibilityIdentifier(AID.askChange(ref))
                }
                if hasMenu {
                    moreMenu(more)
                }
            }
            .disabled(isHeld || isBusy)
        }
    }

    /// What ••• holds, as the card's ••• does: "No reply needed" (or, without it, the asker's plain no), the card's
    /// other answers that send nothing, then the asker's Drop, last and destructive.
    private var moreAnswers: [RequestForOwner.Option] {
        let shownSecond = answers.takeOver == nil ? answers.others.first?.id : nil
        let menu = answers.menu
        return menu.filter { !answers.isDrop($0) } + answers.others.filter { $0.id != shownSecond }
            + menu.filter { answers.isDrop($0) }
    }

    private func moreMenu(_ more: [RequestForOwner.Option]) -> some View {
        Menu {
            ForEach(more, id: \.id) { option in
                Button(role: answers.isDrop(option) ? .destructive : nil) {
                    pick(option)
                } label: {
                    Text(option.label)
                    if let effect = answers.effect(of: option, now: now) { Text(effect) }
                }
            }
            if let openChat, context != .chat {
                Button(PhoneCopy.openTheChat, action: openChat)
            }
            if let openCard {
                Button(PhoneCopy.seeCard, action: openCard)
            }
        } label: {
            Text("•••").font(.heading).foregroundStyle(Palette.muted)
                .padding(.horizontal, Metrics.Spacing.m).frame(minHeight: Metrics.chip)
                .pillFill(Palette.tint)
                .frame(minHeight: Metrics.tapTarget).contentShape(.rect)
        }
        .fixedSize()
        .accessibilityLabel(PhoneCopy.moreAnswers)
        .accessibilityIdentifier(AID.draftMore(ref))
    }
}
