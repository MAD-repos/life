import LifeActions
import LifeMessaging
import LifeWire
import LifeUI
import SwiftUI

internal struct ChatAgentDraft: View {
    internal let target: ChatPageTarget
    internal let chat: ChatPageChat
    internal let draft: LifeWire.ChatPage.Draft
    /// His send of this draft from this page (`ChatSends.activeDraft`): the draft stands in for its messages, each
    /// bubble leaving as its message lands above; nil while it is open (or sent from another tab).
    internal let active: ChatSends.ActiveDraftSend?
    @Environment(LifeStore.self) private var life
    @Environment(OutsideThreadDoor.self) private var door
    /// The last option tapped per draft ref (`AnswerPills.later` for Later), for busy/failure state.
    @State private var tapped: [String: String] = [:]
    /// "Pick a time…" on Later: the draft ref whose inline date picker is open, and the time he is picking.
    @State private var pickingLaterFor: String?
    @State private var laterPick: Date = .init()
    /// The chips' height while open, kept by the sending line so nothing below moves until the last bubble hands off.
    @State private var chipsHeight: CGFloat = 0

    private var sends: ChatSends { life.messaging.sends(target) }

    /// The open agent card for this chat, dashed in the draft look: a tap on its bubbles or Edit opens them in the
    /// field to change; its card options, Edit, Later and "See card" sit beneath. Shimmering while Life redrafts after
    /// the thread moved. An outgoing send changes each bubble in place, dashed, then pending, then his sent bubble as
    /// its part is confirmed, with "Sending 2 of 3…" then "✓ Sent" where the chips were; each leaves as its message
    /// lands above. Non-sending answers (Skip, Don't send, Later) keep the draft dashed with a busy chip and hide once
    /// settled.
    internal var body: some View {
        let source: String? = target.chatRef?.source ?? chat.sendVia?.first?.source
        let look: ChatLook = .of(source)
        let answer: ActionState<ActionProof> = life.state(of: .answer(ref: active?.activeRef ?? draft.requestForOwner))
        let isRedrafting: Bool =
            active == nil && (sends.redrafting == draft.requestForOwner || Self.isWroteSince(answer))
        let running: AnswerRequest? = life.runs.runningAnswer(on: draft.requestForOwner)
        let draftState: ChatDraftState =
            active == nil
            ? .of(
                draft: draft, action: answer, running: running, lastTappedOption: tapped[draft.requestForOwner],
                networkName: source.map(NetworkName.name))
            : .sending(DraftDelivery(answer), isRunning: answer.isRunning)
        let isBusy: Bool = answer.isRunning || sends.answeringDraft == draft.requestForOwner
        return VStack(alignment: .trailing, spacing: Metrics.Spacing.s) {
            draftContent(
                draft, state: draftState, answer: answer, look: look, isRedrafting: isRedrafting, isBusy: isBusy)
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .motion(Motion.standard, value: isRedrafting)
        .motion(Motion.standard, value: draftState)
        .onChange(of: draft.requestForOwner) {
            if pickingLaterFor != draft.requestForOwner { pickingLaterFor = nil }
        }
        .onChange(of: draft.cardVersion) {
            pickingLaterFor = nil
            tapped[draft.requestForOwner] = nil
            if case .failed = life.state(of: .answer(ref: draft.requestForOwner)) {
                life.forget(.answer(ref: draft.requestForOwner))
            }
        }
    }

    private static func isWroteSince(_ answer: ActionState<ActionProof>) -> Bool {
        if case .failed(let failure, _) = answer { return failure.wrote != nil && failure.stopped == nil }
        return false
    }

    /// One column for the open draft and its send, so each bubble keeps its place (and its identity) from dashed to
    /// sent, and the header and the chips' room stay until the last bubble hands off to its message.
    @ViewBuilder private func draftContent(
        _ draft: LifeWire.ChatPage.Draft, state: ChatDraftState, answer: ActionState<ActionProof>, look: ChatLook,
        isRedrafting: Bool, isBusy: Bool
    ) -> some View {
        if state != .settled {
            let words: [String] = active?.words ?? draft.bubbles
            let sending: DraftDelivery? = if case .sending(let delivery, _) = state { delivery } else { nil }
            let confirmed: Int? = sending.map { _ in ChatPageSends.confirmedCount(of: answer, total: words.count) }
            VStack(alignment: .trailing, spacing: Metrics.Spacing.s) {
                Text(isRedrafting ? "Life is redrafting…" : "Life drafted this").font(.meta)
                    .foregroundStyle(Palette.muted)
                bubbles(
                    draft, words: words, confirmed: confirmed, look: look, isRedrafting: isRedrafting, isBusy: isBusy)
                if let sending {
                    sendingLine(sending, of: words.count)
                        .frame(minHeight: chipsHeight, alignment: .top)
                } else if case let .open(busyOption, blockedOption, failureLine) = state {
                    if let failureLine {
                        Text(failureLine).font(.meta).foregroundStyle(Palette.flag)
                    }
                    if !isRedrafting {
                        options(
                            of: draft, isMuted: isRedrafting || isBusy, busyOption: busyOption,
                            blockedOption: blockedOption
                        )
                        .padding(.top, Metrics.Spacing.xs)
                        .onGeometryChange(for: CGFloat.self) {
                            $0.size.height
                        } action: {
                            chipsHeight = $0
                        }
                    }
                    if !isRedrafting, pickingLaterFor == draft.requestForOwner {
                        laterPicker(for: draft)
                    }
                }
            }
            .transition(.identity)
        }
    }

    /// Its progress where the chips were: "Sending 2 of 3…" on Life's progress, never a timer, then "✓ Sent".
    @ViewBuilder private func sendingLine(_ delivery: DraftDelivery, of count: Int) -> some View {
        if delivery == .sent {
            SentMark().transition(.opacity)
        } else {
            let handed: Int = if case .handed(let bubbles) = delivery { bubbles } else { 0 }
            Text(count > 1 ? "Sending \(min(handed + 1, count)) of \(count)…" : UICopy.sending)
                .font(.meta).foregroundStyle(Palette.muted)
                .contentTransition(.numericText())
        }
    }

    /// Its bubbles from the first whose message the page does not show yet: dashed while open (a tap opens them in the
    /// field), then, sending (`confirmed` set), pending at 60% until its part is confirmed, then his sent bubble with
    /// its time and tick, as the page will show its message. A bubble's id is its place in the draft, so it changes in
    /// place and leaves the foot at once when its message lands.
    private func bubbles(
        _ draft: LifeWire.ChatPage.Draft, words: [String], confirmed: Int?, look: ChatLook, isRedrafting: Bool,
        isBusy: Bool
    ) -> some View {
        let landed: Int = min(sends.landed(active?.activeRef), words.count)
        let mentions: [RequestForOwner.Draft.Mention] = words == draft.bubbles ? draft.mentions : []
        let time: String = chatTimeOf(life.now(), calendar: .autoupdatingCurrent)
        let isEditable: Bool =
            confirmed == nil && !isRedrafting && !isBusy && !life.isOutOfReach && draft.canHandEdit
        // A tap, never a Button: a Button would merge the sending bubbles into one element, each its own while it goes.
        return VStack(alignment: .trailing, spacing: Metrics.Spacing.compact) {
            ForEach(landed..<words.count, id: \.self) { i in
                let isLast: Bool = i == words.count - 1
                if let confirmed {
                    let isPending: Bool = i >= confirmed
                    TextBubble(
                        text: words[i], look: look, isMine: true, isLastOfRun: isLast, time: time,
                        delivery: isPending ? nil : .sent, isPending: isPending, mentions: i == 0 ? mentions : []
                    ) { EmptyView() }
                    .accessibilityLabel(isPending ? "Sending: \(words[i])" : "Sent: \(words[i])")
                    .transition(.asymmetric(insertion: .opacity, removal: .identity))
                } else {
                    draftBubble(draft, i, look: look, isLast: isLast, mentions: mentions, isRedrafting: isRedrafting)
                        .transition(.asymmetric(insertion: .opacity, removal: .identity))
                }
            }
        }
        .contentShape(.rect)
        .onTapGesture { if isEditable { beginEdit(draft) } }
        .accessibilityElement(children: confirmed == nil ? .combine : .contain)
        .accessibilityAddTraits(confirmed == nil ? .isButton : [])
        .accessibilityHint(confirmed == nil ? "Change it before it goes" : "")
        .accessibilityAction { if isEditable { beginEdit(draft) } }
    }

    /// One bubble of the open draft, dashed, with its translation under it.
    private func draftBubble(
        _ draft: LifeWire.ChatPage.Draft, _ i: Int, look: ChatLook, isLast: Bool,
        mentions: [RequestForOwner.Draft.Mention], isRedrafting: Bool
    ) -> some View {
        let bubbleText: Text =
            i == 0
            ? look.mentionText(
                RequestForOwner.Draft.TextRun.runs(in: draft.bubbles[i], mentions: mentions), tone: .washed)
            : Text(draft.bubbles[i])
        return MessageBubble(tone: .washed, look: look, isLastOfRun: isLast, isDashed: true) {
            VStack(alignment: .leading, spacing: Metrics.Spacing.xs / 2) {
                if isRedrafting {
                    ShimmerText(text: bubbleText)
                } else {
                    bubbleText
                }
                if let his = draft.translations, his.indices.contains(i) {
                    Text(his[i]).font(.meta).foregroundStyle(Palette.muted)
                }
            }
        }
        .font(.line)
    }

    private func beginEdit(_ draft: LifeWire.ChatPage.Draft) {
        guard draft.canHandEdit else { return }
        pickingLaterFor = nil
        life.cards.beginDraftEdit(
            .init(
                ref: draft.requestForOwner, title: chat.name, matter: draft.matter,
                kind: .byHand(original: draft.bubbles), cardVersion: draft.cardVersion),
            in: target)
    }

    private func pickLater(_ choice: LaterChoice?, for draft: LifeWire.ChatPage.Draft) {
        let now: Date = life.now()
        if let current = choice?.atTap(now: now, calendar: .current) {
            answerLater(draft, until: current.until)
        } else {
            laterPick = Calendar.current.date(byAdding: .hour, value: 1, to: now) ?? now
            pickingLaterFor = draft.requestForOwner
        }
    }

    private func answerLater(_ draft: LifeWire.ChatPage.Draft, until: Date?) {
        pickingLaterFor = nil
        tapped[draft.requestForOwner] = AnswerPills.later
        let request: AnswerRequest = draft.laterAnswer(until: until)
        Task { _ = await sends.answerDraft(.sendsNothing(request), ref: draft.requestForOwner) }
    }

    private func pick(_ option: RequestForOwner.Option, for draft: LifeWire.ChatPage.Draft) {
        pickingLaterFor = nil
        guard let request = draft.answer(for: option) else {
            door.open(.ask(.ref(draft.requestForOwner, origin: nil, client: nil)))
            return
        }
        tapped[draft.requestForOwner] = option.id
        Task {
            _ = await sends.answerDraft(
                option.outgoing == true ? .card(request) : .sendsNothing(request), ref: draft.requestForOwner,
                shown: draft)
        }
    }

    /// Every non-put-off option of its card (Send filled, Skip/other options muted), Edit, Later (with the shared
    /// `LaterChoice` menu and date picker), and "See card". Only outgoing sends wait on the chat's network (`canSend`);
    /// non-sending answers wait on Life alone.
    private func options(
        of draft: LifeWire.ChatPage.Draft, isMuted: Bool, busyOption: String?,
        blockedOption: String?
    ) -> some View {
        // Pick P6: a network down mutes only outgoing sends; Life out of reach mutes every answer.
        let canSend: Bool =
            (target.chatRef ?? chat.sendVia?.first).map { life.messaging.canSend(in: target, through: $0.source) }
            == true
        return EditChips(edits: []) {
            ForEach(draft.actionOptions, id: \.id) { option in
                let isOutgoing: Bool = option.outgoing == true
                let isBlocked: Bool = blockedOption == option.id
                QuietChip(option.label, isMuted: !isOutgoing, isBusy: busyOption == option.id, isPrimary: isOutgoing) {
                    pick(option, for: draft)
                }
                .fixedSize()
                .disabled(isMuted || isBlocked || (isOutgoing ? !canSend : life.isOutOfReach))
            }
            if draft.canHandEdit {
                QuietChip(GlanceCopy.edit, symbol: "pencil", isMuted: true) {
                    beginEdit(draft)
                }
                .fixedSize()
                .disabled(isMuted || life.isOutOfReach)
            }
            laterChip(
                for: draft, isBusy: busyOption == AnswerPills.later, isDisabled: isMuted || life.isOutOfReach)
            QuietChip("See card", isMuted: true) {
                door.open(.ask(.ref(draft.requestForOwner, origin: nil, client: nil)))
            }
            .fixedSize()
        }
    }

    private func laterChip(for draft: LifeWire.ChatPage.Draft, isBusy: Bool, isDisabled: Bool) -> some View {
        let choices: [LaterChoice] = LaterChoice.choices(
            now: life.now(), calendar: .current, canWaitForChange: draft.matter != nil)
        return Menu {
            ForEach(choices, id: \.label) { choice in
                Button(choice.label) { pickLater(choice, for: draft) }
            }
            Button(UICopy.pickTime) { pickLater(nil, for: draft) }
        } label: {
            HStack(spacing: Metrics.Spacing.s) {
                if isBusy { Spinner(size: .small) }
                Text(UICopy.later).font(.heading)
            }
            .foregroundStyle(Palette.muted)
            .padding(.horizontal, Metrics.Spacing.m).frame(minHeight: Metrics.chip)
            .pillFill(Palette.tint)
            .frame(minHeight: Metrics.tapTarget).contentShape(.rect)
        }
        .fixedSize()
        .disabled(isDisabled)
    }

    private func laterPicker(for draft: LifeWire.ChatPage.Draft) -> some View {
        HStack(spacing: Metrics.Spacing.s) {
            DatePicker(UICopy.pickTime, selection: $laterPick, in: life.now()...)
                .labelsHidden()
            Button(UICopy.later) {
                guard laterPick > life.now() else { return pickLater(nil, for: draft) }
                answerLater(draft, until: laterPick)
            }
            .buttonStyle(.pill(.filled, size: .compact))
        }
        .appears(Motion.fade)
    }
}

/// "✓ Sent" under a draft that went from here, in Life's calm `ok`, fading after a moment (Sending… → ✓ Sent → settled);
/// it fades in place, keeping its room until the draft's last bubble hands off.
private struct SentMark: View {
    @State private var isShown = true

    var body: some View {
        HStack(spacing: Metrics.Spacing.xs) {
            Glyph(.tick, size: Metrics.Chat.badge * 0.75)
            Text(GlanceCopy.sent)
        }
        .font(.meta).foregroundStyle(Palette.ok)
        .opacity(isShown ? 1 : 0)
        .accessibilityElement(children: .combine)
        .task { await hideSentNotice() }
    }

    private func hideSentNotice() async {
        try? await Task.sleep(for: .seconds(2))
        Motion.animate(Motion.standard) { isShown = false }
    }
}
