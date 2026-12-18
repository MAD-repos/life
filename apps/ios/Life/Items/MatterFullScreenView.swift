import LifeReadState
import LifeThreadState
import LifeWire
import LifeUI
import SwiftUI

/// What opens inside the full-screen Matter view (`OutsideThread.matter`).
struct MatterPresentation: Identifiable {
    let id = UUID()
    let matterId: String
    let title: String?
    let origin: String?
    let client: String?
    let pairing: Int
}

/// Full-screen Matter view (Group 9 Matter): answers who moves next and why.
/// Embeds `DraftCard(..., context: .matter)` unchanged when a draft waits, `AskActionsSection` when a non-draft
/// decision waits, quiet `MatterControlBar` when the owner holds it, `MatterWaitStrip` when waiting on someone,
/// closed proof when done, and the newest-first story below the fold. Whole-matter acts live in top-right `•••`
/// (`CardMoreMenu`), each stating what it ends. On iPhone Duo open landscape (`isDuoSplitPane`), question, proof, and
/// story stay on the left while the outgoing draft or decision stays on the right (`PageShell`).
struct MatterFullScreenView: View {
    let presentation: MatterPresentation
    @Environment(LifeStore.self) private var life
    @Environment(OutsideThreadDoor.self) private var door: OutsideThreadDoor?
    @Environment(\.openURL) private var openURL
    @Environment(\.calendar) private var calendar
    @State private var stepLimit = MatterPageModel.initialStepLimit
    @State private var tapped: String?
    @State private var words = ""
    @State private var isConfirmingUndo = false
    // periphery:ignore - read through `$`, which Periphery misses on `@State`
    @State private var inProgress = AskInProgressState()

    private var read: ReadState<Matter> { life.matters[presentation.matterId] ?? ReadState() }

    var body: some View {
        Group {
            if let matter = read.value {
                matterShell(MatterPageModel(matter: matter))
            } else {
                PageShell(trailingLabel: presentation.title ?? GlanceCopy.matter) {
                    VStack(alignment: .leading, spacing: Metrics.Spacing.xl) {
                        if read.phase == .unreachable {
                            PageLoadNotice.unreachable { refreshMatter() }
                        } else if case .failed(let message) = read.phase {
                            PageLoadNotice.failed(message) { refreshMatter() }
                        } else {
                            PageLoadingSkeleton(kind: .matter(title: presentation.title))
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .task(id: presentation.matterId) {
            await reread()
        }
        .onChange(of: life.cards.read.value?.version) {
            refreshMatter()
        }
        .onChange(of: life.isOutOfReach) { _, isOutOfReach in
            if !isOutOfReach, read.value == nil { refreshMatter() }
        }
    }

    @ViewBuilder private func matterShell(_ model: MatterPageModel) -> some View {
        let moreItems = overflowMenuItems(for: model)
        if model.hasActionsPane {
            PageShell(
                trailingLabel: model.topBreadcrumb,
                hasTrailing: !moreItems.isEmpty,
                trailing: { CardMoreMenu(items: moreItems) },
                content: {
                    MatterSplitPane(side: .content) {
                        heroSection(model)
                    } story: {
                        storySections(model)
                    }
                },
                actions: {
                    MatterSplitPane(side: .actions) {
                        actionsSection(model)
                    } story: {
                        storySections(model)
                    }
                }
            )
        } else {
            PageShell(
                trailingLabel: model.topBreadcrumb,
                hasTrailing: !moreItems.isEmpty,
                trailing: { CardMoreMenu(items: moreItems) }
            ) {
                VStack(alignment: .leading, spacing: Metrics.Spacing.xl) {
                    heroSection(model)
                    storySections(model)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    // MARK: Hero (who moves next and why)

    @ViewBuilder private func heroSection(_ model: MatterPageModel) -> some View {
        let matter = model.matter
        let due = model.deadlineLine(now: life.now(), calendar: calendar)
        VStack(alignment: .leading, spacing: Metrics.Spacing.l) {
            switch model.hero {
            case .closed(let closed):
                closedHero(model, closed: closed)
            case .closedWithoutRecord(let isDropped):
                closedFallbackHero(model, isDropped: isDropped)
            case .draft(let draft):
                let look = AskLook(requestForOwner: draft)
                let title = look.title(fallback: draft.title)
                heroTitleBlock(title: title, subtitle: heroMeta(for: matter, at: draft.at), due: due)
                if let source = model.heroSource {
                    MatterEvidenceRow(source: source, formatTime: formatted)
                } else if let why = draft.leadContext(beside: title) {
                    MarkdownView(text: why, paragraph: .body15, tone: Palette.fg)
                }
            case .request(let request):
                let look = AskLook(requestForOwner: request)
                let title = look.title(fallback: request.title)
                heroTitleBlock(title: title, subtitle: heroMeta(for: matter, at: matter.row.lastStepAt), due: due)
                if let source = model.heroSource {
                    MatterEvidenceRow(source: source, formatTime: formatted)
                }
                if let why = request.leadContext(beside: title) {
                    MarkdownView(text: why, paragraph: .body15, tone: Palette.fg)
                }
            case .ownerHolding:
                heroTitleBlock(
                    title: PhoneCopy.youreHandlingThis,
                    subtitle: sinceMeta(for: matter),
                    due: due)
                if let obligation = model.ownerHoldingObligation {
                    Text(obligation)
                        .font(.body15)
                        .foregroundStyle(Palette.fg)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let source = model.heroSource {
                    MatterEvidenceRow(source: source, formatTime: formatted)
                }
                Text(PhoneCopy.matterOwnerHoldingNote)
                    .font(.line)
                    .foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
            case .waitingOnSomeone(let who, let watch):
                heroTitleBlock(
                    title: who.map { "Waiting on \($0)" } ?? "Waiting on someone",
                    subtitle: sinceMeta(for: matter),
                    due: due)
                if let source = model.heroSource {
                    MatterEvidenceRow(source: source, formatTime: formatted)
                }
                if let watch {
                    MatterWaitStrip(
                        expects: watch.expects,
                        detail: model.waitingNudgeLine(now: life.now())
                            ?? [watch.who.map { "From \($0)" }, watch.until.map { formatted($0) }]
                            .compactMap(\.self).joined(separator: " · ")
                    )
                }
            case .lifeMoving:
                heroTitleBlock(title: matter.row.name, subtitle: nil, due: due)
                if let goal = matter.row.goal?.text.trimmingCharacters(in: .whitespacesAndNewlines), !goal.isEmpty {
                    Text(goal)
                        .font(.threadBody)
                        .foregroundStyle(Palette.fg)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
                controlBar(matter, detail: matterDetail(of: matter), isQuietAction: false)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func heroTitleBlock(title: String, subtitle: String?, due: MatterPageModel.DeadlineLine?) -> some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
            Text(title)
                .font(.profileName)
                .foregroundStyle(Palette.fg)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
                .accessibilityAddTraits(.isHeader)
            if let subtitle, !subtitle.isEmpty {
                Text(subtitle)
                    .font(.line)
                    .foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let due {
                Text(due.text)
                    .font(.line)
                    .foregroundStyle(due.isOverdue ? Palette.flag : Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder private func closedHero(_ model: MatterPageModel, closed: Matter.Closed) -> some View {
        let isDropped = closed.ending == .dropped
        VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
            HStack(spacing: Metrics.Spacing.m) {
                if !isDropped {
                    Glyph(.tick, size: 16)
                        .foregroundStyle(Palette.on)
                        .frame(width: Metrics.cancelDisc, height: Metrics.cancelDisc)
                        .background(Palette.ok, in: .circle)
                        .accessibilityHidden(true)
                }
                Text(isDropped ? "Dropped" : GlanceCopy.done)
                    .font(.profileName)
                    .foregroundStyle(isDropped ? Palette.muted : Palette.fg)
                    .accessibilityAddTraits(.isHeader)
            }
            if let subtitle = model.closedSubtitle(formatTime: formatted) {
                Text(subtitle)
                    .font(.line)
                    .foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        if let source = model.heroSource {
            MatterEvidenceRow(source: source, formatTime: formatted)
        }
        if let goal = model.matter.row.goal?.text.trimmingCharacters(in: .whitespacesAndNewlines), !goal.isEmpty {
            Text(goal)
                .font(.body15)
                .foregroundStyle(Palette.muted)
                .fixedSize(horizontal: false, vertical: true)
        } else {
            Text(model.matter.row.name)
                .font(.body15)
                .foregroundStyle(Palette.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
        MatterProof(closed: closed)
    }

    @ViewBuilder private func closedFallbackHero(_ model: MatterPageModel, isDropped: Bool) -> some View {
        Text(isDropped ? "Dropped" : GlanceCopy.done)
            .font(.profileName)
            .foregroundStyle(isDropped ? Palette.muted : Palette.fg)
            .accessibilityAddTraits(.isHeader)
        Text(model.matter.row.name)
            .font(.body15)
            .foregroundStyle(Palette.muted)
    }

    // MARK: Actions Pane (right pane on Duo split, inline above story on portrait/folded)

    @ViewBuilder private func actionsSection(_ model: MatterPageModel) -> some View {
        switch model.hero {
        case .draft(let draft):
            // Shared send block embedded unchanged (`DraftCard` with `.matter` context).
            DraftCard(requestForOwner: draft, context: .matter)
                .id(draft.ref)
        case .request(let request):
            primaryRequestActions(request)
        case .ownerHolding:
            controlBar(model.matter, detail: model.handBackEffect, isQuietAction: true)
        case .closed, .closedWithoutRecord, .waitingOnSomeone, .lifeMoving:
            EmptyView()
        }
    }

    @ViewBuilder private func primaryRequestActions(_ request: RequestForOwner) -> some View {
        let ask = life.cards.askOnAMatter(request.ref) ?? RequestThreadItem(requestForOwner: request)
        let action = life.state(of: .answer(ref: request.ref))
        let isQueued = life.cards.isQueued(request.ref)
        VStack(alignment: .leading, spacing: Metrics.Spacing.m) {
            if let noteOption = AskLook(requestForOwner: request).answers.first(where: { $0.takes == .note }),
                ask.isAnswerable, !isQueued
            {
                Field(prompt: GlanceCopy.yourWords, text: $words) {
                    if !words.trimmingCharacters(in: .whitespaces).isEmpty {
                        answer(noteOption.id, request: request)
                    }
                }
            }
            AskActionsSection(
                ask: ask,
                requestForOwner: request,
                action: action,
                tapped: tapped,
                words: words,
                isRedoing: false,
                isEditingThisDraft: false,
                drawsAnswers: true,
                isConfirmingUndo: $isConfirmingUndo,
                inProgress: $inProgress,
                answer: { id in answer(id, request: request) },
                answerPicks: { ids in answerPicks(ids, request: request) },
                later: { later(request) },
                skip: {},
                cancelQueued: { cancelQueued(request) },
                undo: { undoTapped(ask) }
            )
            .id(request.ref)
        }
    }

    // MARK: Story Below the Fold (Fig 2)

    @ViewBuilder private func storySections(_ model: MatterPageModel) -> some View {
        let matter = model.matter

        if !model.remainingRequests.isEmpty {
            VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
                MatterSectionHeading("Waiting on you")
                CardList(
                    rows: CardRow.rows(of: model.remainingRequests.map(\.ref), ask: life.cards.askOnAMatter),
                    isOnTheirMatter: true)
            }
        }

        if let agent = matter.worker {
            VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
                MatterSectionHeading(PhoneCopy.agentProgress)
                MatterCodingStrip(
                    agent: agent,
                    work: matter.work,
                    isOwnerHolding: matter.control == .owner,
                    openLink: { openURL($0) }
                )
            }
        }

        if !model.sortedSteps.isEmpty {
            let visible = model.visibleSteps(limit: stepLimit)
            let remaining = model.remainingStepCount(limit: stepLimit)
            VStack(alignment: .leading, spacing: Metrics.Spacing.m) {
                MatterSectionHeading(PhoneCopy.whatHappened)
                VStack(alignment: .leading, spacing: Metrics.Spacing.m) {
                    ForEach(visible) { step in
                        MatterStepRow(step: step, now: life.now())
                    }
                }
                if remaining > 0 {
                    Button {
                        stepLimit += MatterPageModel.stepPageSize
                    } label: {
                        TintPill(title: "Show \(remaining) more")
                    }
                    .buttonStyle(.plain)
                    .frame(minHeight: Metrics.tapTarget)
                }
            }
        }

        if !matter.unknowns.isEmpty {
            VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
                MatterSectionHeading(PhoneCopy.lifeDoesntKnow)
                VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
                    ForEach(matter.unknowns, id: \.self) { unknown in
                        Text(unknown)
                            .font(.body15)
                            .foregroundStyle(Palette.muted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }

        if !matter.situation.isEmpty {
            VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
                MatterSectionHeading("Overview")
                SituationView(parts: matter.situation)
            }
        }

        HowLifeHandles(
            title: PhoneCopy.howLifeHandlesThisMatter, subject: matter.instructionSubject, name: matter.row.name)

        if !matter.told.isEmpty {
            VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
                MatterSectionHeading("Conversation")
                MatterConversationList(entries: matter.told, formatTime: formatted)
            }
        }

        if !model.remainingSources.isEmpty {
            VStack(alignment: .leading, spacing: Metrics.Spacing.m) {
                MatterSectionHeading("Evidence")
                VStack(alignment: .leading, spacing: Metrics.Spacing.m) {
                    ForEach(model.remainingSources.indices, id: \.self) { i in
                        MatterEvidenceRow(source: model.remainingSources[i], formatTime: formatted)
                    }
                }
            }
        }
    }

    // MARK: Top-right ••• Menu (Fig 3: whole-matter acts + draft overflow, each saying what it ends)

    private func overflowMenuItems(for model: MatterPageModel) -> [CardMoreMenu.Item] {
        let matter = model.matter
        let now = life.now()
        var items: [CardMoreMenu.Item] = []

        if let draft = model.draftRequest, !life.cards.isQueued(draft.ref) {
            let isDebt = draft.needs?.contains { [.amount, .account].contains($0.kind) } == true
            let answers = DraftAnswers(options: draft.options, askAgainAt: draft.askAgainAt, isDebt: isDebt)
            let nonDropMenu = answers.menu.filter { !answers.isDrop($0) }
            for option in nonDropMenu {
                let isOutwardBlocked = life.isOutOfReach && SendTap.isOutwardAction(option, on: draft)
                items.append(
                    CardMoreMenu.Item(
                        id: "draft:\(option.id)",
                        label: option.label,
                        effect: answers.effect(of: option, now: now),
                        isDisabled: life.state(of: .answer(ref: draft.ref)).isRunning || isOutwardBlocked,
                        accessibilityID: AID.askAnswer(draft.ref, option.id)
                    ) {
                        answer(option.id, request: draft)
                    }
                )
            }
        } else if let primary = model.primaryRequest, !life.cards.isQueued(primary.ref) {
            let look = AskLook(requestForOwner: primary)
            for option in look.overflowAnswers where !primary.isDrop(option) {
                let isOutwardBlocked = life.isOutOfReach && SendTap.isOutwardAction(option, on: primary)
                items.append(
                    CardMoreMenu.Item(
                        id: "ask:\(option.id)",
                        label: look.label(option),
                        effect: primary.effect(for: option, now: now),
                        isDisabled: life.state(of: .answer(ref: primary.ref)).isRunning || isOutwardBlocked,
                        accessibilityID: AID.askAnswer(primary.ref, option.id)
                    ) {
                        answer(option.id, request: primary)
                    }
                )
            }
        }

        let isBusy = life.state(of: .matter(matter.row.id)).isRunning
        if matter.canChangeResponsibility {
            let isHolding = matter.control == .owner
            items.append(
                CardMoreMenu.Item(
                    id: "matter:hold",
                    label: isHolding ? PhoneCopy.letLifeHandleIt : PhoneCopy.imHandlingThisMatter,
                    effect: isHolding ? model.handBackEffect : model.handlingEffect,
                    isDisabled: life.isOutOfReach || isBusy,
                    accessibilityID: AID.matterHold(matter.row.id)
                ) {
                    toggleHold(matter)
                }
            )
            items.append(
                CardMoreMenu.Item(
                    id: "matter:done",
                    label: PhoneCopy.markMatterDone,
                    effect: model.markDoneEffect,
                    isDisabled: life.isOutOfReach || isBusy
                ) {
                    confirmClose(matter, isDropped: false)
                }
            )
        }

        if let draft = model.draftRequest, let target = draft.chatPage {
            let chatName = draft.head?.name ?? draft.draft?.to
            items.append(
                CardMoreMenu.Item(
                    id: "matter:open-chat",
                    label: PhoneCopy.openTheChat,
                    effect: nil
                ) {
                    door?.open(.chatPage(ChatPagePresentation(target: target, name: chatName)))
                }
            )
        }

        if matter.canChangeResponsibility {
            items.append(
                CardMoreMenu.Item(
                    id: "matter:drop",
                    label: "Drop",
                    effect: model.dropEffect,
                    role: .destructive,
                    isDisabled: life.isOutOfReach || isBusy
                ) {
                    confirmClose(matter, isDropped: true)
                }
            )
        }

        return items
    }

    // MARK: Actions & Helpers

    private func controlBar(_ matter: Matter, detail: String?, isQuietAction: Bool) -> some View {
        let id = matter.row.id
        let state = life.state(of: .matter(id))
        let failure: String? = if case .failed(let err, _) = state { err.reason } else { nil }
        let isNeedsOwner: Bool =
            matter.lifecycle == .closing || matter.row.status == .stuck || !matter.requestsForOwner.isEmpty
        return MatterControlBar(
            matterId: id,
            mover: matter.whoMovesNext,
            isNeedsOwner: isNeedsOwner,
            detail: detail,
            canChangeResponsibility: matter.canChangeResponsibility,
            isBusy: state.isRunning,
            isDisabled: life.isOutOfReach,
            failureReason: failure,
            isQuietAction: isQuietAction
        ) {
            toggleHold(matter)
        }
    }

    private func toggleHold(_ matter: Matter) {
        let id = matter.row.id
        let (startPairing, target) = (life.cards.pairing, life.pairedLife)
        Task {
            await life.holdMatter(id, isHis: matter.control != .owner, for: target)
            guard startPairing == life.cards.pairing else { return }
            await reread()
        }
    }

    private func confirmClose(_ matter: Matter, isDropped: Bool) {
        let id = matter.row.id
        let what = isDropped ? "Drop" : GlanceCopy.close
        let target = life.pairedLife
        door?.open(
            .confirm(
                .init(
                    title: "\(what) “\(matter.row.name)”?",
                    message: isDropped
                        ? "Every open step ends as won’t be done, and its to-do items leave your list."
                        : "Every open step ends as done, and its to-do items are ticked.",
                    action: isDropped ? "Drop it" : "Mark done",
                    isDestructive: isDropped
                ) {
                    let startPairing = life.cards.pairing
                    Task {
                        await life.closeMatter(id, isDropped: isDropped, for: target)
                        guard startPairing == life.cards.pairing else { return }
                        await reread()
                    }
                }))
    }

    private func answer(_ id: String, request: RequestForOwner) {
        if id == AnswerPills.later { later(request); return }
        guard let option = request.options.first(where: { $0.id == id }) else { return }
        let isLater = option.role == .later || option.role == .putOff
        let answerReq = AnswerRequest(
            ref: request.ref,
            options: [option.id],
            note: option.takes == .note ? words : nil,
            cardVersion: isLater ? nil : request.cardVersion
        )
        tap(answerReq, on: request, showing: option.id)
    }

    private func answerPicks(_ ids: [String], request: RequestForOwner) {
        tap(
            AnswerRequest(ref: request.ref, options: ids, cardVersion: request.cardVersion),
            on: request,
            showing: AppPillID.donePicks)
    }

    private func tap(_ answerReq: AnswerRequest, on request: RequestForOwner, showing pill: String?) {
        tapped = pill
        let (startPairing, target) = (life.cards.pairing, life.pairedLife)
        Task {
            let ok = await life.answerTapped(answerReq, on: request, for: target)
            if !ok, tapped == pill { tapped = nil }
            guard ok, startPairing == life.cards.pairing else { return }
            await reread()
        }
    }

    private func later(_ request: RequestForOwner) {
        tapped = AnswerPills.later
        let (startPairing, target) = (life.cards.pairing, life.pairedLife)
        Task {
            await life.later(request.ref, for: target)
            guard startPairing == life.cards.pairing else { return }
            await reread()
        }
    }

    private func cancelQueued(_ request: RequestForOwner) {
        tapped = nil
        Motion.animate { life.cancelQueued(request.ref) }
    }

    private func undoTapped(_ ask: RequestThreadItem) {
        if ask.undoLine?.isEmpty == false, !isConfirmingUndo {
            isConfirmingUndo = true
        } else {
            isConfirmingUndo = false
            tapped = nil
            let (startPairing, target) = (life.cards.pairing, life.pairedLife)
            Task {
                await life.undo(ask.ref, for: target)
                guard startPairing == life.cards.pairing else { return }
                await reread()
            }
        }
    }

    private func heroMeta(for matter: Matter, at date: Date?) -> String {
        if life.isOutOfReach, let since = life.outOfReachSince {
            return "\(matter.row.name) · as of \(since.clock)"
        }
        guard let date else { return matter.row.name }
        return "\(matter.row.name) · last news \(formatted(date))"
    }

    private func sinceMeta(for matter: Matter) -> String {
        if let last = matter.row.lastStepAt {
            return "\(matter.row.name) · since \(formatted(last))"
        }
        return matter.row.name
    }

    private func matterDetail(of matter: Matter) -> String? {
        if matter.lifecycle == .closing {
            return "All steps look complete. Open ••• to mark done."
        }
        if matter.row.status == .stuck, !matter.requestsForOwner.isEmpty, matter.control == .life {
            return "Life can continue once you answer."
        }
        return nil
    }

    private func formatted(_ date: Date) -> String { date.relativeDay(now: life.now(), withTime: true) }

    private func reread() async {
        guard life.cards.pairing == presentation.pairing else { return }
        guard !PairingStamp(life: presentation.origin, client: presentation.client).isMismatched(life.pairedLife) else {
            return
        }
        let target = presentation.origin.flatMap(URL.init(string:)).map {
            PairingTarget(origin: $0, clientID: presentation.client)
        }
        await life.refreshMatter(presentation.matterId, for: target)
    }

    private func refreshMatter() { Task { await reread() } }
}

/// Orders the Matter page's story differently between single-column portrait/folded (Hero -> Actions -> Story)
/// and iPhone Duo open landscape (Hero + Story on the left, Actions alone on the right) without modifying `PageShell`.
private struct MatterSplitPane<Primary: View, Story: View>: View {
    enum Side { case content, actions }

    let side: Side
    @ViewBuilder var primary: () -> Primary
    @ViewBuilder var story: () -> Story
    @Environment(\.isDuoSplitPane) private var isDuoSplitPane

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.xl) {
            primary()
            if (side == .content && isDuoSplitPane) || (side == .actions && !isDuoSplitPane) {
                story()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
