import LifeReadState
import LifeThreadState
import LifeWire
import LifeUI
import SwiftUI

/// The voices page (his pick of 18 Dec 2026, `docs/design/2026-12-18-voice-naming/`): the list of voices waiting is the
/// way in (`VoicesList`); a row opens that one voice and comes back to the list, "One by one" goes through every voice
/// and comes back to the list. One voice at a time is the moment first, then Life's guess and its reason, then the
/// answers: one filled when Life guesses (a person, or TV or a stranger), else the people it may be, him first.
/// Nothing is named without his own tap on that voice.
struct VoicesFullScreenContent: View {
    private static let pillMinimumScale: CGFloat = 0.7
    /// How long a voice takes to arrive (`Motion.nextStep`): its answers take no tap until then, so a tap meant for the
    /// voice that left never lands on the next.
    private static let arriving: TimeInterval = 0.55

    /// What he chose to see: the list, one voice he tapped, or every voice one by one.
    enum Showing: Equatable {
        case list
        case one(String)
        case walk(CardWalk)
    }

    let presentationID: UUID
    /// A voice to open on (a link to one voice); nil: the list.
    var initialRef: String?
    @State private var chosen: Showing?
    @State private var clip = 0
    /// The answer he tapped last: its pill spins while Life takes it.
    @State private var tapped: String?
    /// When the voice shown arrived: taps wait for it to finish arriving.
    @State private var arrivedAt = Date.distantPast
    @Environment(LifeStore.self) private var life
    @Environment(\.calendar) private var calendar
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var size

    private var asks: [RequestThreadItem] { life.cards.voiceAsks }
    private var openRefs: [String] { asks.map(\.ref) }
    private var showing: Showing { chosen ?? initialRef.map(Showing.one) ?? .list }

    /// The voice to draw now: the one he chose while it waits; a walk's next waiting one once he answered it.
    private var current: RequestForOwner? {
        let isOpen = { (ref: String) in openRefs.contains(ref) }
        let ref: String? =
            switch showing {
            case .list: nil
            case .one(let ref): isOpen(ref) ? ref : nil
            case .walk(let walk): isOpen(walk.ref) ? walk.ref : walk.next(isOpen: isOpen)?.ref
            }
        return ref.flatMap { ref in asks.first { $0.ref == ref }?.requestForOwner }
    }

    private var action: ActionState<ActionProof> { current.map { life.state(of: .answer(ref: $0.ref)) } ?? .idle }
    private var isRunning: Bool { action.isRunning }
    /// His answer here went through and the voice is about to leave. An answer from before (an undo, Later, a reopened
    /// voice) or one that leaves the card open never holds the voice's taps.
    private var isAnswered: Bool { action.isConfirmed(isSend: false) }

    var body: some View {
        ZStack(alignment: .topLeading) {
            if let ownerRequest = current {
                voice(ownerRequest).id(ownerRequest.ref).appears(Motion.nextStep)
            } else {
                VoicesList(
                    named: life.cards.namedVoices.filter { !openRefs.contains($0.ref) },
                    heard: heard,
                    open: { ref in show(.one(ref)) },
                    oneByOne: { CardWalk(openRefs, isOpen: { _ in true }).map { show(.walk($0)) } }
                )
                .appears(Motion.replaces)
            }
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .motion(Motion.standard, value: current?.ref)
        // The waiting voices changed: a walk keeps what came since at its end and its place; a voice he tapped and
        // answered gives way to the list.
        .onChange(of: openRefs) { _, refs in
            switch showing {
            case .list: break
            case .one(let ref): if !refs.contains(ref) { chosen = .list }
            case .walk(let walk):
                let more = walk.adding(refs)
                chosen =
                    refs.contains(more.ref) ? .walk(more) : more.next(isOpen: refs.contains).map(Showing.walk) ?? .list
            }
        }
        .onAppear {
            if let ref = current?.ref { forgetEarlierAnswer(ref) }
            life.cards.registerOpenedAsk(id: presentationID)
            life.cards.changeOpenedAsk(id: presentationID, current.map { .open($0.ref) } ?? .clear)
        }
        .onChange(of: current?.ref) { previous, ref in
            if let previous, life.cards.naming == previous { life.cards.naming = nil }
            (clip, tapped, arrivedAt) = (0, nil, Date())
            if let ref { forgetEarlierAnswer(ref) }
            life.cards.changeOpenedAsk(id: presentationID, ref.map { .open($0) } ?? .clear)
        }
        .onDisappear { life.cards.closeOpenedAsk(id: presentationID) }
    }

    /// A voice back after an answer that went through (an undo, Later, Life asking again) arrives fresh: its old done
    /// would hold every tap, since a done answer holds the voice's taps until it leaves.
    private func forgetEarlierAnswer(_ ref: String) {
        if case .succeeded = life.state(of: .answer(ref: ref)) { life.forget(.answer(ref: ref)) }
    }

    private func show(_ next: Showing) {
        (clip, tapped) = (0, nil)
        chosen = next
    }

    /// Past the voice he is on without answering it: the next one of a walk, else the list. It stays until he says.
    private func skip(_ ref: String) {
        guard case .walk(let walk) = showing,
            let next = walk.next(isOpen: { $0 != ref && openRefs.contains($0) })
        else {
            show(.list)
            return
        }
        show(.walk(next))
    }

    // MARK: One voice

    private func voice(_ ownerRequest: RequestForOwner) -> some View {
        let isNaming = life.cards.naming == ownerRequest.ref
        return VStack(alignment: .leading, spacing: Metrics.Spacing.l) {
            VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
                // Its own question: "Yes" answers the name in it.
                Text(ownerRequest.question.isEmpty ? "Who is this?" : ownerRequest.question)
                    .font(.header)
                    .foregroundStyle(Palette.fg)
                Text(heardLine(ownerRequest))
                    .font(.line)
                    .foregroundStyle(Palette.muted)
            }

            if hasHeld { heldLine }
            if !ownerRequest.clips.isEmpty { moment(ownerRequest) }

            if !isNaming, let why = why(ownerRequest) {
                Text(why).font(.line).foregroundStyle(Palette.ai)
            }

            if !isNaming, ownerRequest.suggestedParty == nil, ownerRequest.namingOption != nil {
                // No guess, even when Life is sure it hears TV or a stranger: him first, then the people it may be.
                // One tap names the voice.
                let likely = ownerRequest.likelyPeople.filter { !$0.isOwner }.prefix(5)
                PersonChips(people: [.owner] + likely) { party in
                    guard hasArrived else { return }
                    pickVoiceCandidate(party, on: ownerRequest, life: life)
                }
            }

            if isNaming {
                naming(ownerRequest)
            } else {
                answers(ownerRequest)
            }
            // His last tap that did not go through, until he taps again.
            if case .failed(let failure, _) = action {
                Text(failure.line(sends: false))
                    .font(.line)
                    .foregroundStyle(Palette.flag)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier(AID.askFailure(ownerRequest.ref))
            }
        }
        // Nothing takes a tap while an answer goes, nor in the moment its done shows before the next voice.
        .allowsHitTesting(!isRunning && !isAnswered)
        .motion(Motion.standard, value: life.cards.naming)
        // A name picked or typed (the list, or Ask Life's Send) leaves the people: the pill that opened them spins.
        .onChange(of: life.cards.naming) { previous, current in
            if previous == ownerRequest.ref, current == nil {
                tapped = ownerRequest.namingOption?.id
            }
        }
        .onDisappear {
            if life.cards.naming == ownerRequest.ref { life.cards.naming = nil }
        }
    }

    private var hasArrived: Bool { Date().timeIntervalSince(arrivedAt) >= Self.arriving }

    /// Life has no guess to put first: the people it may be are the answer, him first.
    private func isWhoCard(_ ownerRequest: RequestForOwner) -> Bool {
        ownerRequest.filled?.takes != nil
    }

    /// Life's reason for its guess, in its own words; none without a guess.
    private func why(_ ownerRequest: RequestForOwner) -> String? {
        guard let guess = ownerRequest.suggestedParty else { return nil }
        return ownerRequest.voiceGuesses?.first { $0.person.ref == guess.ref }?.why
    }

    /// When it was heard last and in which conversation: "Heard Wed at 16:24 · Lunch with Sam".
    private func heardLine(_ ownerRequest: RequestForOwner) -> String {
        let latest = ownerRequest.clips.max { ($0.at ?? .distantPast) < ($1.at ?? .distantPast) }
        let when = latest.flatMap(heard).map { "Heard " + $0 } ?? "Heard"
        return [when, latest?.conversation].compactMap(\.self).joined(separator: " · ")
    }

    /// "today at 16:24" or "Wed at 16:24", in the zone it was heard in.
    private func heard(_ clip: RequestForOwner.Clip) -> String? {
        guard let at = clip.at else { return nil }
        let zone = calendar.atZone(clip.timeZone).timeZone
        let day =
            calendar.dayOf(at, zone: clip.timeZone) == calendar.dayOf(life.now(), zone: nil)
            ? "today" : at.formatted(Date.FormatStyle(timeZone: zone).weekday(.abbreviated))
        return day + " at " + at.clock(in: zone)
    }

    private var hasHeld: Bool { (life.cards.read.value?.voices ?? []).contains { life.cards.isQueued($0.ref) } }

    /// His answers taken while Life is out of reach, said so he knows they were kept.
    private var heldLine: some View {
        let count = (life.cards.read.value?.voices ?? []).count { life.cards.isQueued($0.ref) }
        return Text("\(count == 1 ? "1 answer" : "\(count) answers"): \(UICopy.queued.lowercased())")
            .font(.line).foregroundStyle(Palette.muted)
    }

    private func moment(_ requestForOwner: RequestForOwner) -> some View {
        let shown = requestForOwner.clips[clip % requestForOwner.clips.count].trimmed()
        return VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
            ReadAlong(source: .init(shown)).id("\(requestForOwner.ref)-\(clip)")
            if requestForOwner.clips.count > 1 {
                Button("Another moment") { clip += 1 }
                    .font(.line).fontWeight(.semibold).foregroundStyle(Palette.fg)
                    .identified(AID.voicesAnother)
                    .padding(.leading, Metrics.tapTarget + Metrics.Spacing.m)
            }
        }
        .padding(Metrics.Spacing.m)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(Palette.tint)
    }

    private func answers(_ requestForOwner: RequestForOwner) -> some View {
        // Life's guess, filled: "Yes" to the person it names, or what it hears (TV, a stranger).
        let guessed = isWhoCard(requestForOwner) ? nil : requestForOwner.filled
        return VStack(spacing: Metrics.Spacing.s) {
            if let guessed {
                pill(guessed.label, .filled, id: guessed.id) { answer(requestForOwner, guessed.id) }
            }
            // Life's other answers, its labels as written, then Skip: two to a line, an odd last one the full width.
            let rest = requestForOwner.options.filter { $0 != guessed }
            let quiet = rest.map { ($0.label, $0.id) } + [(UICopy.skip, AppPillID.skip)]
            PairsOrStack(spacing: Metrics.Spacing.s, isStacked: size.isAccessibilitySize) {
                ForEach(quiet, id: \.1) { label, id in
                    pill(label, .quiet, id: id) { answer(requestForOwner, id) }
                }
            }
        }
    }

    private func answer(_ requestForOwner: RequestForOwner, _ id: String) {
        guard hasArrived else { return }
        if id == AppPillID.skip {
            skip(requestForOwner.ref)
            return
        }
        if id == requestForOwner.namingOption?.id {
            life.startNaming(requestForOwner)
            return
        }
        tapped = id
        let option = requestForOwner.options.first { $0.id == id }
        // Who he said it is: the person of its Yes, else his answer's own words ("TV, video or music").
        let who =
            id == requestForOwner.filled?.id ? requestForOwner.suggestedParty?.name ?? option?.label : option?.label
        let target = life.pairedLife
        Task {
            await life.answerNaming(requestForOwner, option.flatMap(requestForOwner.answer), who: who, for: target)
        }
    }

    private func pill(
        _ title: String, _ kind: PillStyle.Kind, id: String, action: @escaping () -> Void
    ) -> some View {
        // The tapped pill spins while Life takes it, then turns done for the moment before the next voice; the others
        // fade and wait.
        let isMine = tapped == id
        let isDone: Bool = if case .succeeded = self.action { isMine } else { false }
        let isWaiting = (isRunning || isDone) && !isMine
        return Button(action: action) {
            HStack(spacing: Metrics.Spacing.s) {
                if isDone { Glyph(.tick, size: 14).accessibilityHidden(true) }
                Text(title).font(.heading).accessibleLineLimit().minimumScaleFactor(Self.pillMinimumScale)
            }
        }
        .answerPill(kind, isBusy: isRunning && isMine, isDone: isDone, isDimmed: isWaiting)
        .identified(AID.voicesAnswer(id))
    }

    /// The people to pick from; the Ask Life field below is where he types or says the name.
    private func naming(_ requestForOwner: RequestForOwner) -> some View {
        let (suggested, others, newName) = life.cards.namingPeople(for: requestForOwner, among: life.people.value)
        return VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
            pill(GlanceCopy.back, .quiet, id: "back") { life.cards.naming = nil }
            PersonPickList(
                suggested: suggested, others: others, newName: newName,
                pick: { party in pickVoiceCandidate(party, on: requestForOwner, life: life) },
                create: { name in createVoiceCandidate(name, on: requestForOwner, life: life) }
            )
        }
    }
}

@MainActor private func pickVoiceCandidate(_ party: Party, on ownerRequest: RequestForOwner, life: LifeStore) {
    let target = life.pairedLife
    Task {
        await life.answerNaming(
            ownerRequest, ownerRequest.answer(naming: .person(party.ref)), who: party.name, for: target)
    }
}

@MainActor private func createVoiceCandidate(_ name: String, on ownerRequest: RequestForOwner, life: LifeStore) {
    let target = life.pairedLife
    Task {
        await life.answerNaming(
            ownerRequest, ownerRequest.answer(naming: .name(name)), who: name, for: target)
    }
}
