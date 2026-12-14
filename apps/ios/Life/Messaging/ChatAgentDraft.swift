import LifeActions
import LifeMessaging
import LifeWire
import LifeUI
import SwiftUI

internal struct ChatAgentDraft<Sent: View>: View {
    internal let target: ChatPageTarget
    internal let chat: ChatPageChat
    internal let draft: LifeWire.ChatPage.Draft
    internal let sent: () -> Sent
    @Environment(LifeStore.self) private var life
    @Environment(OutsideThreadDoor.self) private var door
    /// The last option tapped per draft ref (`AnswerPills.later` for Later), for busy/failure state.
    @State private var tapped: [String: String] = [:]
    /// "Pick a time…" on Later: the draft ref whose inline date picker is open, and the time he is picking.
    @State private var pickingLaterFor: String?
    @State private var laterPick: Date = .init()

    private var sends: ChatSends { life.messaging.sends(target) }

    /// The open agent card for this chat, dashed in the draft look: a tap on its bubbles or Edit opens them in the
    /// field to change; its card options, Edit, Later and "See card" sit beneath. Shimmering while Life redrafts after
    /// the thread moved. Only an outgoing send replaces the draft with sent bubbles ("Sending…", then "✓ Sent");
    /// non-sending answers (Skip, Don't send, Later) keep the draft dashed with a busy chip and hide once settled.
    internal var body: some View {
        let source: String? = target.chatRef?.source ?? chat.sendVia?.first?.source
        let look: ChatLook = .of(source)
        let answer: ActionState<ActionProof> = life.state(of: .answer(ref: draft.requestForOwner))
        let isRedrafting: Bool = sends.redrafting == draft.requestForOwner || Self.isWroteSince(answer)
        let running: AnswerRequest? = life.runs.runningAnswer(on: draft.requestForOwner)
        let draftState: ChatDraftState = .of(
            draft: draft, action: answer, running: running, lastTappedOption: tapped[draft.requestForOwner],
            networkName: source.map(NetworkName.name))
        let isBusy: Bool = answer.isRunning || sends.answeringDraft == draft.requestForOwner
        return VStack(alignment: .trailing, spacing: Metrics.Spacing.s) {
            draftContent(draft, state: draftState, look: look, isRedrafting: isRedrafting, isBusy: isBusy)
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

    @ViewBuilder private func draftContent(
        _ draft: LifeWire.ChatPage.Draft, state: ChatDraftState, look: ChatLook, isRedrafting: Bool, isBusy: Bool
    ) -> some View {
        switch state {
        case .settled:
            EmptyView()
        case .sending:
            sent()
        case let .open(busyOption, blockedOption, failureLine):
            // The card as one block: sent, it leaves at once as his bubbles fade in, never crossfading over them.
            VStack(alignment: .trailing, spacing: Metrics.Spacing.s) {
                Text(isRedrafting ? "Life is redrafting…" : "Life drafted this").font(.meta)
                    .foregroundStyle(Palette.muted)
                editableBubbles(draft, look: look, isRedrafting: isRedrafting, isBusy: isBusy)
                if let failureLine {
                    Text(failureLine).font(.meta).foregroundStyle(Palette.flag)
                }
                if !isRedrafting {
                    options(
                        of: draft, isMuted: isRedrafting || isBusy, busyOption: busyOption,
                        blockedOption: blockedOption
                    )
                    .padding(.top, Metrics.Spacing.xs)
                }
                if !isRedrafting, pickingLaterFor == draft.requestForOwner {
                    laterPicker(for: draft)
                }
            }
            .transition(.identity)
        }
    }

    private func editableBubbles(
        _ draft: LifeWire.ChatPage.Draft, look: ChatLook, isRedrafting: Bool, isBusy: Bool
    ) -> some View {
        Button {
            beginEdit(draft)
        } label: {
            VStack(alignment: .trailing, spacing: Metrics.Spacing.compact) {
                ForEach(draft.bubbles.indices, id: \.self) { i in
                    let bubbleText: Text =
                        i == 0
                        ? look.mentionText(
                            RequestForOwner.Draft.TextRun.runs(
                                in: draft.bubbles[i], mentions: draft.mentions),
                            tone: .washed)
                        : Text(draft.bubbles[i])
                    MessageBubble(
                        tone: .washed, look: look, isLastOfRun: i == draft.bubbles.count - 1, isDashed: true
                    ) {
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
            }
        }
        .buttonStyle(.plain)
        .disabled(isRedrafting || isBusy || life.isOutOfReach || !draft.canHandEdit)
        .accessibilityHint("Change it before it goes")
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
                option.outgoing == true ? .card(request) : .sendsNothing(request), ref: draft.requestForOwner)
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
