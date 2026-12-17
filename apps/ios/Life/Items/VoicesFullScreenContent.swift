import LifeThreadState
import LifeWire
import LifeUI
import SwiftUI

struct VoicesFullScreenContent: View {
    private static let pillMinimumScale: CGFloat = 0.7

    let presentationID: UUID
    var initialRef: String?
    @State private var selectedRef: String?
    @State private var clip = 0
    /// The answer he tapped last: its pill spins while Life takes it.
    @State private var tapped: String?
    @Environment(LifeStore.self) private var life
    @Environment(\.calendar) private var calendar
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var size

    private var asks: [RequestThreadItem] { life.cards.voiceAsks }
    private var current: RequestForOwner? {
        asks.first { $0.ref == (selectedRef ?? initialRef) }?.requestForOwner ?? asks.first?.requestForOwner
    }
    private var action: ActionState<ActionProof> { current.map { life.state(of: .answer(ref: $0.ref)) } ?? .idle }
    private var isRunning: Bool { action.isRunning }

    var body: some View {
        Group {
            if let ownerRequest = current {
                VStack(alignment: .leading, spacing: Metrics.Spacing.l) {
                    VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
                        // Its own question: "Yes" answers the name in it.
                        Text(ownerRequest.question.isEmpty ? "Who is this?" : ownerRequest.question)
                            .font(.header)
                            .foregroundStyle(Palette.fg)
                        Text(heard(ownerRequest))
                            .font(.line)
                            .foregroundStyle(Palette.muted)
                    }

                    if let last = life.cards.namedVoice, last.ref != ownerRequest.ref { lastLine(last) }
                    if hasHeld { heldLine }
                    if !ownerRequest.clips.isEmpty { moment(ownerRequest) }

                    let isNaming = life.cards.naming == ownerRequest.ref
                    if !isNaming,
                        let why = suggestion(ownerRequest).flatMap({ guess in
                            ownerRequest.voiceGuesses?.first { $0.person.ref == guess.ref }?.why
                        })
                    {
                        Text(why)
                            .font(.line)
                            .foregroundStyle(Palette.muted)
                    }

                    if !isNaming, suggestion(ownerRequest) == nil, ownerRequest.namingOption != nil {
                        let guesses = Array(ownerRequest.likelyPeople.filter { !$0.isOwner }.prefix(6))
                        if !guesses.isEmpty {
                            PersonChips(people: guesses + [.owner]) { party in
                                pickVoiceCandidate(party, on: ownerRequest, life: life)
                            }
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
                .allowsHitTesting(!isRunning)
                .motion(Motion.standard, value: life.cards.naming)
                .motion(Motion.standard, value: ownerRequest.ref)
                .onChange(of: ownerRequest.ref) { previous, _ in
                    clip = 0
                    if life.cards.naming == previous { life.cards.naming = nil }
                    tapped = nil
                }
                // A name picked or typed (the list, or Ask Life's Send) leaves the people: the pill that opened them spins.
                .onChange(of: life.cards.naming) { previous, current in
                    if previous == ownerRequest.ref, current == nil { tapped = voiceNamingPill(ownerRequest) }
                }
                .onDisappear {
                    if life.cards.naming == ownerRequest.ref { life.cards.naming = nil }
                }
            } else {
                VStack(alignment: .leading, spacing: Metrics.Spacing.l) {
                    if hasHeld { heldLine }
                    NoticeBlock(
                        title: "All voices named",
                        message: "Nothing left to name right now.",
                        isSettled: true,
                        mark: .tick
                    )
                    Button(PhoneCopy.backToChat) { dismiss() }
                        .buttonStyle(.pill(.quiet))
                }
                .padding(.top, Metrics.Spacing.l)
            }
        }
        .onAppear {
            life.cards.registerOpenedAsk(id: presentationID)
            if let ref = current?.ref {
                life.cards.changeOpenedAsk(id: presentationID, .open(ref))
            } else {
                life.cards.changeOpenedAsk(id: presentationID, .clear)
            }
        }
        .onChange(of: current?.ref) { _, ref in
            if let ref {
                life.cards.changeOpenedAsk(id: presentationID, .open(ref))
            } else {
                life.cards.changeOpenedAsk(id: presentationID, .clear)
            }
        }
        .onDisappear { life.cards.closeOpenedAsk(id: presentationID) }
    }

    private func heard(_ requestForOwner: RequestForOwner) -> String {
        guard let latest = requestForOwner.clips.max(by: { ($0.at ?? .distantPast) < ($1.at ?? .distantPast) }),
            let at = latest.at
        else { return "Heard" }
        let zone = calendar.atZone(latest.timeZone).timeZone
        let day =
            calendar.dayOf(at, zone: latest.timeZone) == calendar.dayOf(life.now(), zone: nil)
            ? "today" : at.formatted(Date.FormatStyle(timeZone: zone).weekday(.abbreviated))
        return "Heard " + day + " at " + at.clock(in: zone)
    }

    private var hasHeld: Bool { (life.cards.read.value?.voices ?? []).contains { life.cards.isQueued($0.ref) } }

    /// His answers taken while Life is out of reach, said so he knows they were kept.
    private var heldLine: some View {
        let count = (life.cards.read.value?.voices ?? []).count { life.cards.isQueued($0.ref) }
        return Text("\(count == 1 ? "1 answer" : "\(count) answers"): \(UICopy.queued.lowercased())")
            .font(.line).foregroundStyle(Palette.muted)
    }

    private func lastLine(_ last: ThreadRequests.NamedVoice) -> some View {
        HStack(spacing: Metrics.Spacing.zero) {
            Text("\(last.who): named").foregroundStyle(Palette.muted)
            if life.cards.ask(last.ref)?.undoLine != nil {
                Text(" · ").foregroundStyle(Palette.muted)
                // Undo says it is working until Life has taken it back.
                let isUndoing = life.state(of: .answer(ref: last.ref)).isRunning
                Button(isUndoing ? UICopy.undoing : GlanceCopy.undo) {
                    let target = life.pairedLife
                    Task { await life.undo(last.ref, for: target) }
                }
                .foregroundStyle(isUndoing ? Palette.muted : Palette.fg)
                .disabled(isUndoing)
                .accessibilityIdentifier(AID.voicesUndo)
            }
        }
        .font(.line)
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
        let guess = suggestion(requestForOwner)
        return VStack(spacing: Metrics.Spacing.s) {
            if let guess, let option = requestForOwner.filled {
                pill(option.label, .filled, id: option.id) {
                    tapped = option.id
                    let target = life.pairedLife
                    Task {
                        await life.answerNaming(
                            requestForOwner, requestForOwner.answer(option), who: guess.name, for: target)
                    }
                }
            } else {
                pill("Say who it is", .filled, id: "else") { life.startNaming(requestForOwner) }
            }
            // Life's own options, its labels as written, then Skip: two to a line, an odd last one the full width.
            let rest = requestForOwner.options.filter {
                (guess == nil || $0 != requestForOwner.filled) && (guess != nil || $0 != requestForOwner.namingOption)
            }
            let hasSkipOption: Bool = rest.contains { option in
                option.id == AppPillID.skip || option.label.caseInsensitiveCompare(UICopy.skip) == .orderedSame
            }
            let quiet = rest.map { ($0.label, $0.id) } + (hasSkipOption ? [] : [(UICopy.skip, AppPillID.skip)])
            PairsOrStack(spacing: Metrics.Spacing.s, isStacked: size.isAccessibilitySize) {
                ForEach(quiet, id: \.1) { label, id in
                    pill(label, .quiet, id: id) { answer(requestForOwner, id) }
                }
            }
        }
    }

    private func answer(_ requestForOwner: RequestForOwner, _ id: String) {
        if id != requestForOwner.namingOption?.id, id != AppPillID.skip { tapped = id }
        if id == requestForOwner.namingOption?.id {
            life.startNaming(requestForOwner)
        } else if id == AppPillID.skip {
            // The next voice without answering this one: it stays until he says who it is.
            let refs = asks.map(\.ref)
            if let i = refs.firstIndex(of: requestForOwner.ref), i + 1 < refs.count {
                clip = 0
                selectedRef = refs[i + 1]
            } else {
                dismiss()
            }
        } else {
            let option = requestForOwner.options.first { $0.id == id }
            let target = life.pairedLife
            Task {
                await life.answerNaming(requestForOwner, option.flatMap(requestForOwner.answer), who: nil, for: target)
            }
        }
    }

    private func suggestion(_ requestForOwner: RequestForOwner) -> Party? {
        requestForOwner.filled?.takes == nil ? requestForOwner.suggestedParty : nil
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

private func voiceNamingPill(_ requestForOwner: RequestForOwner) -> String {
    (requestForOwner.filled?.takes == nil ? requestForOwner.suggestedParty : nil) == nil ? "else" : "this-is"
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
