import LifeWire
import LifeUI
import SwiftUI

/// A draft's answers, the same on every surface (plan 2026-12-18-unified-draft, decision 8): "Send to Jonas" filled and
/// full width, then Later ("Back tomorrow 9:00" under it) beside "I'll handle it" ("Nothing is sent. Life stops
/// drafting."), then the quick edits, "Change something…" and ••• ("No reply needed", the card's other answers, "Open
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
    /// "When something changes" is a Later only a draft on a matter can wait for.
    var canWaitForChange = false
    let now: Date
    let pick: (RequestForOwner.Option) -> Void
    let later: (Date?) -> Void
    var change: (() -> Void)?
    var quickEdit: ((String) -> Void)?
    var openChat: (() -> Void)?
    /// "See card" from the chat page: the whole card, its context and every answer.
    var openCard: (() -> Void)?

    @Environment(\.calendar) private var calendar
    /// "Pick a time…" on Later: the date picker in place, and the time he is picking.
    @State private var isPickingLater = false
    @State private var laterPick = Date()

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
                if isPickingLater { laterPicker }
                if context != .matter { changes }
            case .later(let until):
                if let until {
                    Text(PhoneCopy.backAt(LaterWords.back(until, now: now, calendar: calendar)))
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
                    .disabled(whyNotSend != nil || isBusy)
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
        return HStack(alignment: .top, spacing: Metrics.Spacing.s) {
            laterControl
            if let handle {
                answerColumn(
                    handle, effect: handle.id == answers.takeOver?.id ? PhoneCopy.takeOverEffect : nil)
            }
        }
    }

    private var tomorrowMorning: LaterChoice? {
        LaterChoice.choices(now: now, calendar: calendar, canWaitForChange: false)
            .first { $0.label == "Tomorrow morning" }
    }

    /// A tap is Tomorrow morning; a hold opens every `LaterChoice` and "Pick a time…".
    private var laterControl: some View {
        let isLaterBusy = busyOption == OwnerRequestNotification.later
        return VStack(spacing: Metrics.Spacing.xs) {
            Menu {
                ForEach(
                    LaterChoice.choices(now: now, calendar: calendar, canWaitForChange: canWaitForChange), id: \.label
                ) { choice in
                    Button(choice.label) { pickLater(choice) }
                }
                Button(UICopy.pickTime) { pickLater(nil) }
            } label: {
                HStack(spacing: Metrics.Spacing.s) {
                    if isLaterBusy { Spinner(size: .small) }
                    Text(UICopy.later)
                }
                .font(.heading).foregroundStyle(Palette.fg)
                .frame(maxWidth: .infinity, minHeight: PillStyle.Size.compact.rawValue)
                .pillFill(Palette.tint)
                .contentShape(.rect)
            } primaryAction: {
                pickLater(tomorrowMorning)
            }
            .disabled(isHeld || isBusy)
            .accessibilityIdentifier(AID.askAnswer(ref, OwnerRequestNotification.later))
            if let until = tomorrowMorning?.until {
                Text(PhoneCopy.backAt(LaterWords.back(until, now: now, calendar: calendar)))
                    .font(.meta).foregroundStyle(Palette.muted)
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

    private func pickLater(_ choice: LaterChoice?) {
        if let current = choice?.atTap(now: now, calendar: calendar) {
            isPickingLater = false
            later(current.until)
        } else {
            laterPick = now.addingTimeInterval(3600)
            isPickingLater = true
        }
    }

    private var laterPicker: some View {
        HStack(spacing: Metrics.Spacing.s) {
            DatePicker(UICopy.pickTime, selection: $laterPick, in: now...).labelsHidden()
            Button(UICopy.later) {
                isPickingLater = false
                later(laterPick > now ? laterPick : nil)
            }
            .buttonStyle(.pill(.filled, size: .compact))
        }
        .appears(Motion.fade)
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

    /// What ••• holds: "No reply needed" (the option that closes it), then the card's other answers that send nothing.
    private var moreAnswers: [RequestForOwner.Option] {
        let shownSecond = answers.takeOver == nil ? answers.others.first?.id : nil
        return [answers.closes].compactMap(\.self) + answers.others.filter { $0.id != shownSecond }
    }

    private func moreMenu(_ more: [RequestForOwner.Option]) -> some View {
        Menu {
            ForEach(more, id: \.id) { option in
                Button {
                    pick(option)
                } label: {
                    if option.id == answers.closes?.id {
                        Text(option.label)
                        Text(PhoneCopy.noReplyNeededEffect)
                    } else {
                        Text(option.label)
                    }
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
