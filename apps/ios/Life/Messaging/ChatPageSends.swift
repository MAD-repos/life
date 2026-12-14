import LifeMessaging
import LifeWire
import LifeUI
import SwiftUI

/// A chat page's foot (§10.5): his Sends standing in for their messages until the page shows them, and Life's open
/// draft for the chat, dashed. A Send held behind the one going is drawn at 60%; the one going turns solid bubble by
/// bubble as each goes (its `notifications/progress`, never a timer); one that did not go stays in place, Not sent with
/// its reason and Try again, or May have gone with its app. The draft draws every option of its card and "See card";
/// a tap on its bubbles opens them in the field to change.
struct ChatPageSends: View {
    let target: ChatPageTarget
    let chat: ChatPageChat
    @Environment(LifeStore.self) private var life
    @Environment(OutsideThreadDoor.self) private var door

    private var page: ChatPageStore { life.messaging.page(target) }
    private var sends: ChatSends { life.messaging.sends(target) }

    var body: some View {
        VStack(spacing: Metrics.Spacing.xs) {
            ForEach(sends.outgoing) { one in outgoing(one).transition(.opacity) }
            if let draft = page.read.value?.draft, life.cards.draftEdit(in: target)?.ref != draft.requestForOwner {
                agentDraft(draft).id(draft.requestForOwner).transition(.identity)
            }
        }
        .padding(.top, Metrics.Spacing.s)
        .motion(Motion.rise, value: sends.outgoing)
        // A sent one's message landed: it stands in for it no more.
        .onChange(of: page.messages.compactMap(\.sentByCard), initial: true) { _, cards in
            sends.shown(byCards: Set(cards))
        }
        // An edited message's words landed: his edit stands in for them no more.
        .onChange(of: editedTexts, initial: true) { _, texts in sends.shown(texts: texts) }
    }

    /// The words the page shows on each message he is editing.
    private var editedTexts: [MessageRef: String] {
        Dictionary(
            page.messages.filter { sends.edits[$0.id] != nil }.map { ($0.id, $0.text) }, uniquingKeysWith: { a, _ in a }
        )
    }

    // MARK: His Sends

    @ViewBuilder private func outgoing(_ one: ChatSends.Outgoing) -> some View {
        let words = one.card.words
        let look = ChatLook.of(one.card.draft.channel)
        switch one.phase {
        case .held:
            bubbles(words, look: look, landing: one, pending: words.map { _ in true })
        case .going, .sent:
            let confirmed =
                one.phase == .sent
                ? words.count
                : Self.confirmedCount(of: life.state(of: .answer(ref: one.ref ?? "")), total: words.count)
            bubbles(words, look: look, landing: one, pending: words.indices.map { $0 >= confirmed })
        case .ended(let failure):
            ended(one, words: words, look: look, failure: failure)
        }
    }

    /// Each bubble on his side: pending at 60% with a small clock; once it went, his sent bubble with its time and tick,
    /// as the page will show its message. The last lands the flight of a Send from the field.
    private func bubbles(
        _ words: [String], look: ChatLook, landing one: ChatSends.Outgoing?, pending: [Bool],
        mentions: [RequestForOwner.Draft.Mention] = []
    ) -> some View {
        let time = chatTimeOf(life.now(), calendar: .autoupdatingCurrent)
        return VStack(alignment: .trailing, spacing: Metrics.Spacing.xs / 2) {
            ForEach(0..<words.count, id: \.self) { i in
                let isPending = pending[i]
                let isLast = i == words.count - 1
                let bubbleMentions: [RequestForOwner.Draft.Mention] = i == 0 ? mentions : []
                TextBubble(
                    text: words[i], look: look, isMine: true, isLastOfRun: isLast, time: time,
                    delivery: isPending ? nil : .sent, isPending: isPending, mentions: bubbleMentions
                ) { EmptyView() }
                .modifier(Landing(one: isLast ? one : nil, words: words[i]))
                .accessibilityLabel(isPending ? "Sending: \(words[i])" : "Sent: \(words[i])")
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    /// The last bubble of a Send is where its flight from the field lands.
    private struct Landing: ViewModifier {
        /// The Send whose flight lands here; nil: none does (a draft, or not its last bubble).
        let one: ChatSends.Outgoing?
        let words: String

        func body(content: Content) -> some View {
            if let one {
                content.sendFlightLanding(id: one.id, words: words, files: [], network: one.card.draft.channel)
            } else {
                content
            }
        }
    }

    /// A Send that did not go: the bubbles that went solid, the first that did not with its reason and Try again (the
    /// rest of a run marked "Not sent"), or May have gone with no retry.
    @ViewBuilder private func ended(
        _ one: ChatSends.Outgoing, words: [String], look: ChatLook, failure: ActionFailure
    ) -> some View {
        let delivery = DraftDelivery(.failed(failure, steps: []))
        let went: Int = if case .partlySent(let sent, _) = delivery { sent } else { 0 }
        let time = chatTimeOf(life.now(), calendar: .autoupdatingCurrent)
        VStack(alignment: .trailing, spacing: Metrics.Spacing.xs / 2) {
            ForEach(words.indices, id: \.self) { i in
                if i < went {
                    TextBubble(
                        text: words[i], look: look, isMine: true, isLastOfRun: false, time: time, delivery: .sent
                    ) { EmptyView() }
                } else if delivery == .mayHaveGone {
                    NotSentBubble(
                        text: words[i],
                        outcome: i == words.count - 1
                            ? .mayHaveGone(
                                app: chat.open?.appName ?? NetworkName.name(one.card.draft.channel),
                                open: chat.open?.url)
                            : .restOfRun,
                        look: look)
                } else {
                    NotSentBubble(
                        text: words[i], outcome: i == went ? .notSent(line: failure.reason) : .restOfRun, look: look,
                        canRetry: failure.canTryAgain
                            && life.messaging.canSend(in: target, through: one.card.draft.channel)
                    ) { Task { await sends.tryAgain(one.id) } }
                }
            }
        }
    }

    // MARK: Life's draft

    /// The open agent card for this chat, dashed in the draft look: a tap on it opens its bubbles in the field to change;
    /// every option of the card under it, then "See card". Shimmering while Life redrafts after the thread moved. Once
    /// he sends it here: his sent bubbles, each with its clock until it went, "Sending 1 of 3…" in the options' place,
    /// then "✓ Sent" a moment; refused, Life's reason stays under it with the options back.
    private func agentDraft(_ draft: LifeWire.ChatPage.Draft) -> some View {
        let look = ChatLook.of(target.chatRef?.source ?? chat.sendVia?.first?.source)
        let active: ChatSends.ActiveDraftSend? =
            sends.activeDraft?.originalRef == draft.requestForOwner ? sends.activeDraft : nil
        let shownWords: [String] = active?.words ?? draft.bubbles
        let trackedRef: String = active?.activeRef ?? draft.requestForOwner
        let answer: ActionState<ActionProof> = life.state(of: .answer(ref: trackedRef))
        let isRedrafting: Bool = sends.redrafting == draft.requestForOwner || Self.isWroteSince(answer)
        let delivery = DraftDelivery(answer)
        let confirmed: Int = Self.confirmedCount(of: answer, total: shownWords.count)
        let isGoing: Bool = active != nil || Self.isActive(answer)
        // Pick P6: a network down mutes only Send; Life out of reach mutes every answer.
        let canSend =
            (target.chatRef ?? chat.sendVia?.first).map { life.messaging.canSend(in: target, through: $0.source) }
            == true
        // One "Not sent:" line: an answer's failure already says it; a remainder's stop (`notSent`) is its reason alone.
        let failure: String? =
            if case .failed(let failure, _) = answer { failure.reason } else { draft.notSent.map { "Not sent: \($0)" } }
        return VStack(alignment: .trailing, spacing: Metrics.Spacing.s) {
            if isGoing {
                VStack(alignment: .trailing, spacing: Metrics.Spacing.s) {
                    bubbles(
                        shownWords, look: look, landing: nil,
                        pending: shownWords.indices.map { $0 >= confirmed },
                        mentions: active == nil ? draft.mentions : [])
                    if delivery == .sent {
                        SentMark().transition(.opacity)
                    } else if answer.isRunning || active != nil {
                        Text(Self.sending(delivery, of: shownWords.count)).font(.meta).foregroundStyle(Palette.muted)
                            .contentTransition(.numericText())
                    }
                }
            } else {
                // The card as one block: answered or replaced, it swaps cleanly without overlapping text.
                VStack(alignment: .trailing, spacing: Metrics.Spacing.s) {
                    Text(isRedrafting ? "Life is redrafting…" : "Life drafted this").font(.meta)
                        .foregroundStyle(Palette.muted)
                    Button {
                        guard draft.canHandEdit else { return }
                        life.cards.beginDraftEdit(
                            .init(
                                ref: draft.requestForOwner, title: chat.name, matter: draft.matter,
                                kind: .byHand(original: draft.bubbles), cardVersion: draft.cardVersion),
                            in: target)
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
                                            Text(his[i]).font(.meta).foregroundStyle(
                                                Palette.fg.opacity(Metrics.Opacity.notSent))
                                        }
                                    }
                                }
                                .font(.line)
                            }
                        }
                    }
                    .buttonStyle(.plain)
                    .disabled(isRedrafting)
                    .accessibilityHint("Change it before it goes")
                    if let failure { Text(failure).font(.meta).foregroundStyle(Palette.flag) }
                    if !isRedrafting {
                        options(of: draft, canSend: canSend, isMuted: false)
                            .padding(.top, Metrics.Spacing.xs)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    private static func isActive(_ answer: ActionState<ActionProof>) -> Bool {
        switch answer {
        case .running, .succeeded: true
        default: false
        }
    }

    private static func isWroteSince(_ answer: ActionState<ActionProof>) -> Bool {
        if case .failed(let failure, _) = answer { return failure.wrote != nil && failure.stopped == nil }
        return false
    }

    /// How many bubbles of `state` are actually confirmed sent (never merely `handed`, which must not draw a tick).
    private static func confirmedCount(of state: ActionState<ActionProof>, total: Int) -> Int {
        switch state {
        case .succeeded(let proof, _):
            return proof.isSent ? total : 0
        case .failed(let failure, _):
            if let stopped = failure.stopped { return stopped.sent }
            let isAllConfirmed: Bool = state.steps.contains { step in
                step.kind == .confirmed && step.passedAt != nil && step.detail["part"] == step.detail["of"]
            }
            return isAllConfirmed ? total : 0
        case .idle, .running:
            guard let step = state.steps.first(where: { $0.kind == .confirmed && $0.passedAt != nil }) else {
                return 0
            }
            if step.detail["part"] == step.detail["of"] { return total }
            return step.detail["part"].flatMap(Int.init) ?? 1
        }
    }

    /// Its progress in words while it goes: "Sending 2 of 3…", on Life's progress, never a timer.
    private static func sending(_ delivery: DraftDelivery, of count: Int) -> String {
        guard count > 1 else { return UICopy.sending }
        let handed = if case .handed(let bubbles) = delivery { bubbles } else { 0 }
        return "Sending \(min(handed + 1, count)) of \(count)…"
    }

    /// Every option of its card, from the page's own draft (no `read_life_conversation` needed), the one that sends filled, then
    /// "See card". Only the one that sends waits on the chat's network (`canSend`); the others on Life alone.
    private func options(of draft: LifeWire.ChatPage.Draft, canSend: Bool, isMuted: Bool) -> some View {
        EditChips(edits: []) {
            ForEach(draft.options ?? [], id: \.id) { option in
                let isOutgoing = option.outgoing == true
                let request = AnswerRequest(
                    ref: draft.requestForOwner, options: [option.id], cardVersion: draft.cardVersion)
                QuietChip(option.label, isMuted: !isOutgoing, isPrimary: isOutgoing) {
                    Task {
                        _ = await sends.answerDraft(
                            isOutgoing ? .card(request) : .sendsNothing(request), ref: draft.requestForOwner)
                    }
                }
                .fixedSize()
                .disabled(
                    isMuted || (isOutgoing ? !canSend : life.isOutOfReach)
                        || life.state(of: .answer(ref: draft.requestForOwner)).isRunning)
            }
            QuietChip("See card", isMuted: true) {
                door.open(.ask(.ref(draft.requestForOwner, origin: nil, client: nil)))
            }
            .fixedSize()
        }
    }
}

/// "✓ Sent" under a draft that went from here, in Life's calm `ok`, fading after a moment (Sending… → ✓ Sent → settled).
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
