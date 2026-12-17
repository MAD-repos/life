import LifeMessaging
import LifeWire
import LifeUI
import SwiftUI

/// A chat page's foot (§10.5): his Sends standing in for their messages until the page shows them, and Life's open
/// draft for the chat, dashed. A Send held behind the one going is drawn at 60%; the one going turns solid bubble by
/// bubble as each goes (its `notifications/progress`, never a timer), each bubble leaving as its message lands; one
/// that did not go stays in place, Not sent with its reason and Try again, or May have gone with its app. The draft
/// draws its normal options, Edit, Later and "See card"; a tap on its bubbles or Edit opens them in the field to change.
/// Sent from here, the draft stays where it is (`ChatSends.activeDraft`), whatever the page's next read says, its
/// bubbles changing in place until each message lands.
struct ChatPageSends: View {
    let target: ChatPageTarget
    let chat: ChatPageChat
    @Environment(LifeStore.self) private var life
    private var page: ChatPageStore { life.messaging.page(target) }
    private var sends: ChatSends { life.messaging.sends(target) }

    var body: some View {
        VStack(spacing: Metrics.Spacing.xs) {
            // Its last message landed: it leaves at once, never fading over the message that replaced it.
            ForEach(sends.outgoing) { one in
                outgoing(one).transition(.asymmetric(insertion: .opacity, removal: .identity))
            }
            // One draft view for the open draft and his send of it: the same identity, so it changes in place. A newer
            // draft Life writes for the chat meanwhile shows under it, open.
            ForEach(draftsShown, id: \.draft.requestForOwner) { shown in
                ChatAgentDraft(target: target, chat: chat, draft: shown.draft, active: shown.active)
                    .transition(.identity)
            }
        }
        .padding(.top, Metrics.Spacing.s)
        .motion(Motion.rise, value: sends.outgoing)
        // A sent one's messages landed, each as its part was confirmed: each stands in for its own no more.
        // Only messages with words count: a part's files arrive as messages of their own before its words.
        .onChange(of: page.messages.filter(\.hasWords).compactMap(\.sentByCard), initial: true) { _, cards in
            sends.shown(byCards: cards.reduce(into: [:]) { counts, card in counts[card, default: 0] += 1 })
        }
        // An edited message's words landed: his edit stands in for them no more.
        .onChange(of: editedTexts, initial: true) { _, texts in sends.shown(texts: texts) }
    }

    private typealias ShownDraft = (draft: LifeWire.ChatPage.Draft, active: ChatSends.ActiveDraftSend?)

    /// The draft he sent from here, standing in for its messages, and the page's open draft when it is another one;
    /// never one he is changing in the field.
    private var draftsShown: [ShownDraft] {
        let active = sends.activeDraft
        var shown: [ShownDraft] = active.map { [($0.draft, $0)] } ?? []
        if let open = page.read.value?.draft,
            ![active?.originalRef, active?.activeRef].contains(open.requestForOwner)
        {
            shown.append((open, nil))
        }
        let editing = life.cards.draftEdit(in: target)?.ref
        return shown.filter { $0.draft.requestForOwner != editing }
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
        let look: ChatLook = .of(one.card.draft.channel)
        switch one.phase {
        case .held:
            bubbles(words, look: look, landing: one, pending: words.map { _ in true }, landed: 0)
        case .going, .sent:
            let confirmed =
                one.phase == .sent
                ? words.count
                : Self.confirmedCount(of: life.state(of: .answer(ref: one.ref ?? "")), total: words.count)
            bubbles(
                words, look: look, landing: one, pending: words.indices.map { $0 >= confirmed },
                landed: sends.landed(one.ref))
        case .ended(let failure):
            ended(one, words: words, look: look, failure: failure)
        }
    }

    /// Each bubble on his side from the first whose message the page does not show yet (`landed`): pending at 60%
    /// with a small clock; once it went, his sent bubble with its time and tick, as the page will show its message.
    /// The last lands the flight of a Send from the field.
    private func bubbles(
        _ words: [String], look: ChatLook, landing one: ChatSends.Outgoing?, pending: [Bool], landed: Int
    ) -> some View {
        let time = chatTimeOf(life.now(), calendar: .autoupdatingCurrent)
        return VStack(alignment: .trailing, spacing: Metrics.Spacing.xs / 2) {
            ForEach(min(landed, words.count)..<words.count, id: \.self) { i in
                let isPending = pending[i]
                let isLast = i == words.count - 1
                TextBubble(
                    text: words[i], look: look, isMine: true, isLastOfRun: isLast, time: time,
                    delivery: isPending ? nil : .sent, isPending: isPending
                ) { EmptyView() }
                .modifier(Landing(one: isLast ? one : nil, words: words[i]))
                .sendingBubble(words[i], isPending: isPending)
                .transition(.identity)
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

    /// How many bubbles of `state` are actually confirmed sent (never merely `handed`, which must not draw a tick).
    static func confirmedCount(of state: ActionState<ActionProof>, total: Int) -> Int {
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
}

extension View {
    /// A bubble standing in for a part he sent, as one element: "Sending: …" until its part is confirmed, then
    /// "Sent: …". A label alone would stamp each of its parts (words, time, tick), read three times.
    internal func sendingBubble(_ words: String, isPending: Bool) -> some View {
        accessibilityElement(children: .ignore).accessibilityLabel(isPending ? "Sending: \(words)" : "Sent: \(words)")
    }
}
