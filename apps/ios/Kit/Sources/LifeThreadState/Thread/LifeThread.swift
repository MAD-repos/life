import LifeCache
import Wire
import LifeReadState
import LifeTransport
import LifeWire
import Foundation
import Observation

/// One exchange. The phone holds pending asks until Life’s record adopts them.
public struct ThreadEntry: Identifiable, Equatable, Sendable, Codable {
    public enum Phase: String, Sendable, Codable {
        /// A disconnected ask stays sending during reattachment. Waiting means queued offline.
        case sending, waiting, answered, failed, stopped
    }

    public let id: UUID
    public let at: Date
    public var timeZone: String?
    public let words: String
    public var files: [ThreadFile]?
    /// The key that makes a retry ask once.
    public var key: String
    public var phase: Phase
    public var entry: Int?
    /// Life's answer: Markdown, with its blocks fenced (`AnswerPart.parts`), every one checked by Life before it is sent.
    public var answer: String?
    /// Saved lines confirmed by this phone’s reply.
    public var memoryReceipt: MemoryReceipt?
    public var refs: [String] = []
    public var lifeReaction, ownerReaction: String?
    /// His words were a tap on a quick edit (a draft's chip): `edit:tap`, not `edit:words`.
    public var tap: Bool?
    public var matter: String?
    public var why: String?
    public var code: MainSessionErrorCode?
    /// Screen at submission, preserved for retries and the setup tab.
    public var screen: MainSessionScreen?
    /// User-facing explanation of a failed ask.
    public var failure: String {
        switch code {
        case .agentServiceOff: return "Life’s agents are off, so nothing can answer yet."
        case .agentServiceUnreachable: return "Life’s agents did not answer. Try again in a moment."
        case .unknown, nil: return why.flatMap { $0.isEmpty ? nil : $0 } ?? "I couldn’t answer that."
        }
    }
    public var follows: Int?
    public var handed: [ThreadWireEntry.Handed]?
    public var reactions: [ThreadWireEntry.Reaction]?
    public var progress: ThreadWireEntry.Progress?
}

/// Streaming progress observed by one row.
@preconcurrency
@MainActor @Observable
public final class LiveAnswer {
    public struct Step: Equatable, Sendable {
        public let verb, what: String
    }
    /// Where his ask stands, as Life said it: never "thinking" before something thinks (his word of 4 Dec 2026).
    public enum Stage: Equatable, Sendable {
        case sending, received, reconnecting, offline, queued, thinking
    }
    public var stage: Stage { connection ?? progress }
    internal var progress: Stage = .sending
    internal var connection: Stage?
    @ObservationIgnored internal var lineCount: Int = 0
    @ObservationIgnored internal var attempt: Int = 0
    public var step: Step?
    /// Provisional answer runs. Blocks appear only once the answer settles.
    public var words: [String] = []
    /// The next words begin a separate run, leaving earlier public updates in place.
    public var isPastStep = false

    public init() {}
}

/// Life’s main conversation. Live and replayed replies apply settings once. Reactions start no turn.
@preconcurrency
@MainActor @Observable
public final class LifeThread {
    fileprivate struct Kept: Codable {
        var pending: [ThreadEntry]
        var wire: [ThreadWireEntry]
        var changes: [PhoneChange]?
        var known: [PhoneChange.Key: PhoneChange.Value]?
        var read: String?
        var readAt: Date?
        var opening: OpeningScreen?
        var rowIDs: [Int: UUID]?
    }

    private static let key = "thread"
    private static let kept = 300
    private static let retryLimitSeconds: Int = 30
    /// The days one read of the thread holds (`PAGE_DAYS`, `host/life-thread.ts`), as seconds: older entries are the cache's.
    private static let window: TimeInterval = 3 * 86_400

    public var scroll = ThreadScroll()
    /// Exchange id targeted by a tapped thread notification (`thread.heard`, `thread.answered`, `thread.failed`),
    /// kept until resolved so cold-launch `came()` never resets scroll to the top or hides the target behind Show earlier.
    public private(set) var pendingExchangeReveal: Int?
    public var hasPendingExchangeReveal: Bool { pendingExchangeReveal != nil || isAwaitingExchangeReveal }
    private var pinnedEntryID: Int?
    private var isAwaitingExchangeReveal = false
    /// The current sitting's opening screen, persisted across launches so a relaunch follows the 5-minute rule.
    public private(set) var opening: OpeningScreen { didSet { invalidateTimeline() } }

    /// The answer just received on this phone. Restoring history never sets it.
    public private(set) var latestLandedAnswer: UUID?
    /// Stream state per local row.
    public private(set) var live: [UUID: LiveAnswer] = [:]
    /// Every completed local ask, including one recovered by key. Unrelated history never triggers this.
    @ObservationIgnored public var completedReply: () -> Void = {}

    /// The app is active with a network path. Foreground and network changes resume paused asks.
    public var canReconnect: Bool = true
    /// Read the conversation through the store before opening another stream.
    @ObservationIgnored public var refreshConversation: (@MainActor () async -> Void)?

    private let api: any LifeAPI
    private let cache: ReadCache?
    private let generation: PairingGeneration
    private let now: @Sendable () -> Date
    /// Bumped on `startOver()` alongside `generation` so standalone thread resets fence in-flight replies too.
    private var epoch = 0
    private var currentPairing: (Int, Int) { (generation.current, epoch) }
    private var stopped: Set<UUID> = []
    /// Entries with a call under way: one call each, so a repeat never sends the same ask twice.
    private var flying: Set<UUID> = []
    /// Pairing running `sendWaiting`, so overlapping foreground and reconnect flushes stay strictly in order.
    private var sendingWaitingPairing: (Int, Int)?
    private var pending: [ThreadEntry] { didSet { invalidateTimeline() } }
    /// Life's record of the thread as last read, and what it held before that window (older entries stay as they were).
    private var wire: [ThreadWireEntry] { didSet { invalidateTimeline() } }
    /// His reactions given since the last read, by entry: shown until Life's record says them.
    private var reacted: [Int: String] = [:] { didSet { invalidateTimeline() } }
    /// Failed entries of Life's record asked again as new asks: the old one is no longer shown.
    private var retried: Set<Int> = [] { didSet { invalidateTimeline() } }
    /// Stable local row IDs preserve scroll and edits when the server adopts an answer.
    private var rowIDs: [Int: UUID] { didSet { invalidateTimeline() } }
    /// What changed on his phone since his last ask answered: one per key, the latest, sent with his next words.
    private var changes: [PhoneChange]
    /// The last state seen of each permission: a change is noted only when it differs; never shown.
    private var known: [PhoneChange.Key: PhoneChange.Value]
    /// Last raw conversation and request time, so offline launches retain the original asks.
    public private(set) var keptRead: (text: String, at: Date)?
    @ObservationIgnored private var restored = false

    @preconcurrency
    public init(
        api: any LifeAPI, cache: ReadCache? = nil, generation: PairingGeneration = PairingGeneration(),
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        (self.api, self.cache, self.generation, self.now) = (api, cache, generation, now)
        (pending, wire, changes, known, rowIDs, opening) = ([], [], [], [:], [:], OpeningScreen())
        restoreIfNeeded()
    }

    /// A failed read or conversion keeps the original file authoritative until unlock.
    public func restoreIfNeeded() {
        guard !restored, let cache else { return }
        switch cache.loadForMigration(Self.key) {
        case .missing: restored = true
        case .unavailable, .unreadable: return
        case let .loaded(text, _):
            guard var saved = try? JSONDecoder.json().decode(Kept.self, from: Data(text.utf8)) else {
                return
            }
            // Keep changes made during a locked launch. Only interrupted sends go back to waiting.
            for index in saved.pending.indices where saved.pending[index].phase == .sending {
                saved.pending[index].phase = .waiting
            }
            pending = saved.pending + pending
            if wire.isEmpty { wire = saved.wire }
            changes = (saved.changes ?? []).filter { prior in !changes.contains { $0.key == prior.key } } + changes
            known.merge(saved.known ?? [:]) { current, _ in current }
            rowIDs.merge(saved.rowIDs ?? [:]) { current, _ in current }
            if keptRead == nil, let read = saved.read, let at = saved.readAt { keptRead = (read, at) }
            opening = saved.opening?.acrossLaunch(at: now()) ?? opening
            restored = true
        }
    }

    /// Forget the previous pairing.
    public func startOver() {
        restored = true
        epoch += 1
        (pending, wire, reacted, live, stopped, retried, changes, known, rowIDs) = (
            [], [], [:], [:], [], [], [], [:], [:]
        )
        scroll = ThreadScroll()
        pendingExchangeReveal = nil
        pinnedEntryID = nil
        isAwaitingExchangeReveal = false
        opening = OpeningScreen()
        latestLandedAnswer = nil
        keptRead = nil
        cache?.clear()
    }

    private func updateOpening<T>(_ change: (inout OpeningScreen) -> T) -> T {
        let before = opening
        let result = change(&opening)
        if opening != before { save() }
        return result
    }

    /// The app left the foreground: keeps the first leave time across launches for the 5-minute rule.
    public func left() { updateOpening { $0.left(at: now()) } }

    /// Unfolds the rest of `part`'s asks and keeps it across a short relaunch.
    public func showMore(_ part: OpeningPart) { updateOpening { $0.showMore(part) } }

    /// The app is in front again: true when the screen opened clean (first launch, or after `cleanAfter` away).
    @discardableResult
    public func came() -> Bool { updateOpening { $0.came(at: now()) } }

    /// Apply a conversation read to the opening screen.
    public func takeOpening(_ read: ThreadRead, at now: Date) { updateOpening { $0.take(read, at: now) } }

    /// Show earlier: reveals one more local day and keeps it across a short relaunch.
    public func showEarlier(of dates: [(at: Date, zone: String?)], calendar: Calendar) {
        updateOpening { $0.showEarlier(of: dates, calendar: calendar) }
    }

    /// Reveals a quoted question's hidden day and keeps it across a short relaunch.
    public func reveal(_ date: Date, calendar: Calendar) { updateOpening { $0.reveal(date, calendar: calendar) } }

    /// Targets an exact thread exchange from a tapped notification (cold or warm open).
    /// Immediately reveals and scrolls to the entry if cached; otherwise holds focus until the read arrives.
    public func focusExchange(entryId: Int?, calendar: Calendar = .current) {
        pendingExchangeReveal = entryId
        pinnedEntryID = entryId
        isAwaitingExchangeReveal = true
        if let entryId, let found = entries.first(where: { $0.entry == entryId }) {
            reveal(found.at, calendar: calendar)
            scroll.go(.row(found.id))
        }
    }

    /// Merges a targeted single-exchange read (`read_life_conversation(pushId:)`) without discarding the rest of the
    /// thread cache, then reveals and scrolls directly to that exact exchange.
    public func adoptFocusedExchange(_ read: ThreadRead, calendar: Calendar = .current) {
        let targetId =
            read.matchedEntryId ?? pendingExchangeReveal ?? read.entries.first(where: { $0.follows == nil })?.id
        if let targetId {
            pinnedEntryID = targetId
        }
        if !read.entries.isEmpty {
            let incomingIDs = Set(read.entries.map(\.id))
            wire = (wire.filter { !incomingIDs.contains($0.id) } + read.entries).sorted { $0.at < $1.at }
            save()
        }
        if let targetId, let found = entries.first(where: { $0.entry == targetId }) {
            reveal(found.at, calendar: calendar)
            scroll.go(.row(found.id))
            pendingExchangeReveal = nil
            isAwaitingExchangeReveal = false
        } else if pendingExchangeReveal == nil {
            isAwaitingExchangeReveal = false
        }
    }

    /// Resolves any pending exchange reveal after a full conversation read lands.
    public func resolvePendingExchangeReveal(calendar: Calendar = .current) {
        defer {
            pendingExchangeReveal = nil
            isAwaitingExchangeReveal = false
        }
        if let targetId = pendingExchangeReveal, let found = entries.first(where: { $0.entry == targetId }) {
            reveal(found.at, calendar: calendar)
            scroll.go(.row(found.id))
        } else if isAwaitingExchangeReveal, let latest = entries.last {
            reveal(latest.at, calendar: calendar)
            scroll.go(.row(latest.id))
        }
    }

    private var threadRevision: UInt64 = 0
    @ObservationIgnored private var entriesCache: [ThreadEntry]?
    @ObservationIgnored private var timelineCache: (Calendar, ThreadTimeline)?
    @ObservationIgnored private var lateCache: [Int: [ThreadEntry]]?
    @ObservationIgnored private var answerParts: [UUID: (String, [AnswerPart])] = [:]

    private func invalidateTimeline() {
        threadRevision &+= 1
        (entriesCache, timelineCache, lateCache, answerParts) = (nil, nil, nil, [:])
    }

    public func timeline(calendar: Calendar) -> ThreadTimeline {
        _ = threadRevision
        if let (heldCalendar, timeline) = timelineCache, heldCalendar == calendar { return timeline }
        let timeline = ThreadTimeline(
            entries: entries, lateReplies: lateReplies(to:), opening: opening, calendar: calendar)
        timelineCache = (calendar, timeline)
        return timeline
    }

    public func parts(of entry: ThreadEntry) -> [AnswerPart] {
        guard let answer = entry.answer else { return [] }
        if let (text, parts) = answerParts[entry.id], text == answer { return parts }
        let parts = AnswerPart.parts(of: answer)
        answerParts[entry.id] = (answer, parts)
        return parts
    }

    /// Oldest first, then local pending asks. Late agent replies live separately.
    public var entries: [ThreadEntry] {
        _ = threadRevision
        if let cached = entriesCache { return cached }
        let held = Set(pending.compactMap(\.entry))
        let record = wire.filter { w in
            w.follows == nil && !held.contains(w.id) && !retried.contains(w.id) && !pending.contains { isTheAsk($0, w) }
        }
        let timelineEntries = (record.map(entry(of:)) + pending).enumerated()
            .sorted { ($0.element.at, $0.offset) < ($1.element.at, $1.offset) }.map(\.element)
        entriesCache = timelineEntries
        return timelineEntries
    }

    /// The late replies of an agent to his ask `entry` (Life's number), oldest first.
    public func lateReplies(to entry: Int) -> [ThreadEntry] {
        if lateCache == nil {
            lateCache = wire.reduce(into: [:]) { cache, item in
                if let follows = item.follows { cache[follows, default: []].append(self.entry(of: item)) }
            }
        }
        return lateCache?[entry] ?? []
    }

    /// Replace the read window, keep older entries and adopt any answered pending asks.
    public func adopt(_ read: [ThreadWireEntry], asked: Date? = nil) {
        let from = (asked ?? now()).addingTimeInterval(-Self.window)
        // A refresh replaces the answer. Carry its receipts only across the same phone ask.
        var receipts: [String: MemoryReceipt] = [:]
        for item in wire {
            if let key = item.askKey, let receipt = item.memoryReceipt { receipts[key] = receipt }
        }
        for item in pending where item.phase == .answered {
            if let receipt = item.memoryReceipt { receipts[item.key] = receipt }
        }
        let refreshed = read.map { record in
            var item = record
            item.memoryReceipt = item.askKey.flatMap { receipts[$0] }
            return item
        }
        wire = (wire.filter { w in w.at < from && !read.contains { r in r.id == w.id } } + refreshed)
            .sorted { $0.at < $1.at }
        // A completed record can win the race with a disconnected stream. Never settle by words or time.
        for ask in pending where !flying.contains(ask.id) && (ask.phase == .sending || ask.phase == .waiting) {
            guard let record = read.first(where: { $0.askKey == ask.key && ($0.answer != nil || $0.error != nil) })
            else { continue }
            rowIDs[record.id] = ask.id
            live[ask.id] = nil
            pending.removeAll { $0.id == ask.id }
            if record.answer != nil {
                latestLandedAnswer = ask.id
                completedReply()
            }
        }
        let numbers = Set(read.map(\.id))
        for e in pending where e.phase == .answered {
            if let number = e.entry, numbers.contains(number) { rowIDs[number] = e.id }
        }
        pending.removeAll { $0.phase == .answered && $0.entry.map(numbers.contains) == true }
        for (number, emoji) in reacted where read.first(where: { $0.id == number }).flatMap(Self.ownerReaction) == emoji
        {
            reacted[number] = nil
        }
        save()
    }

    /// Keeps `read_life_conversation`'s text as Life sent it, asked at `at`.
    public func keep(read text: String, at: Date) {
        keptRead = (text, at)
        save()
    }

    private func entry(of w: ThreadWireEntry) -> ThreadEntry {
        let tail = String(format: "%012d", w.id)
        return ThreadEntry(
            id: rowIDs[w.id] ?? UUID(uuidString: "00000000-0000-0000-0000-\(tail)") ?? UUID(), at: w.at,
            timeZone: w.timeZone, words: w.words ?? "", files: w.files, key: "",
            phase: w.error != nil ? .failed : w.answer == nil ? .sending : .answered,
            entry: w.id, answer: w.answer, memoryReceipt: w.memoryReceipt, refs: w.refs,
            lifeReaction: w.reactions.last { $0.by == "life" }?.with,
            ownerReaction: reacted[w.id] ?? Self.ownerReaction(w), why: w.error,
            follows: w.follows, handed: w.handed, reactions: w.reactions, progress: w.progress)
    }

    private static func ownerReaction(_ w: ThreadWireEntry) -> String? { w.reactions.last { $0.by == "owner" }?.with }

    private func isTheAsk(_ e: ThreadEntry, _ w: ThreadWireEntry) -> Bool {
        if let askKey = w.askKey { return e.entry == nil && askKey == e.key }
        return e.entry == nil && (w.words ?? "") == e.words && (w.files ?? []).map(\.id) == (e.files ?? []).map(\.id)
            && abs(w.at.timeIntervalSince(e.at)) < 60
    }

    /// Whether an ask is active or reconnecting.
    public var isWorking: Bool { entries.contains { $0.phase == .sending } }

    /// Submit words or files and preserve the screen for retries.
    @discardableResult public func ask(
        _ text: String, files: [ThreadFile] = [], screen: MainSessionScreen, tap: Bool = false, matter: String? = nil
    ) -> UUID? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty || !files.isEmpty else { return nil }
        let entry = ThreadEntry(
            id: UUID(), at: now(), timeZone: TimeZone.current.identifier, words: text,
            files: files.isEmpty ? nil : files,
            key: UUID().uuidString, phase: .sending, tap: tap ? true : nil, matter: matter, screen: screen)
        scroll.go(.follow(entry.id))
        pending.append(entry)
        save()
        let pairing = currentPairing
        Task { await deliver(entry.id, screen: screen, in: pairing) }
        return entry.id
    }

    /// Ask about the open item or matter.
    @discardableResult public func tell(
        about ref: String, titled title: String, matter: String? = nil, _ words: String, files: [ThreadFile] = []
    ) -> UUID? {
        let words = words.trimmingCharacters(in: .whitespacesAndNewlines)
        let said = matter != nil ? words : words.isEmpty ? "About \(title)" : "About \(title): \(words)"
        guard !words.isEmpty || !files.isEmpty else { return nil }
        return ask(
            said, files: files, screen: MainSessionScreen(open: ref, tab: "thread", title: title), matter: matter)
    }

    /// A change on his phone (a permission, a screen opened), kept for his next words: one per key, the latest.
    public func note(_ key: PhoneChange.Key, _ value: PhoneChange.Value) {
        changes.removeAll { $0.key == key }
        changes.append(PhoneChange(at: now(), key: key, value: value))
        save()
    }

    /// Remember the first value silently and record only subsequent permission changes.
    public func noteState(_ key: PhoneChange.Key, _ value: PhoneChange.Value) {
        guard known[key] != value else { return }
        if known.updateValue(value, forKey: key) == nil { save(); return }
        note(key, value)
    }

    /// Resume offline and disconnected asks in order.
    public func sendWaiting(screen: MainSessionScreen) async {
        let pairing = currentPairing
        guard sendingWaitingPairing.map({ $0 == pairing }) != true else { return }
        sendingWaitingPairing = pairing
        defer { if sendingWaitingPairing.map({ $0 == pairing }) == true { sendingWaitingPairing = nil } }
        for e in pending where e.phase == .waiting || (e.phase == .sending && !flying.contains(e.id)) {
            guard pairing == currentPairing else { return }
            await deliver(e.id, screen: screen, in: pairing)
        }
    }

    /// A tap on his question when Life couldn't answer: the same words, as a new ask.
    public func askAgain(_ id: UUID, screen: MainSessionScreen) {
        guard let at = pending.firstIndex(where: { $0.id == id && $0.phase == .failed }) else {
            guard let old = entries.first(where: { $0.id == id && $0.phase == .failed && $0.follows == nil }),
                let number = old.entry
            else { return }
            retried.insert(number)
            ask(old.words, files: old.files ?? [], screen: screen, matter: old.matter)
            return
        }
        let pairing = currentPairing
        (pending[at].phase, pending[at].key, pending[at].why) = (.sending, UUID().uuidString, nil)
        scroll.go(.follow(id))
        save()
        Task { await deliver(id, screen: screen, in: pairing) }
    }

    /// Stop the first active ask, including during backoff.
    public func stop() async {
        let pairing = currentPairing
        guard let running = pending.first(where: { $0.phase == .sending && !stopped.contains($0.id) }) else { return }
        if flying.contains(running.id) {
            stopped.insert(running.id)
        } else {
            live[running.id] = nil
            update(running.id) { $0.phase = .stopped }
            save()
        }
        guard pairing == currentPairing else { return }
        _ = try? await api.askLife(.stop, answerKey: running.key) { _ in }
    }

    /// His reaction to an answer (one emoji; the same again takes it off the screen only, Life keeps its copy).
    public func react(_ id: UUID, with emoji: String) async {
        let pairing = currentPairing
        guard let number = entries.first(where: { $0.id == id })?.entry else { return }
        reacted[number] = emoji
        update(id) { $0.ownerReaction = emoji }
        save()
        guard pairing == currentPairing else { return }
        _ = try? await api.askLife(.react(entry: number, with: emoji), answerKey: nil) { _ in }
    }

    /// His presence on the screen: the session is kept warm, so his first words start at once.
    public func keepWarm() async {
        _ = try? await api.askLife(.present, answerKey: nil) { _ in }
    }

    // Rejoin the same ask. A newer attempt or a settled row invalidates this backoff.
    private func reconnect(_ id: UUID, screen: MainSessionScreen, in pairing: (Int, Int), delay: Int) {
        guard let marker = live[id] else { return }
        marker.connection = .reconnecting
        Task { [weak self, attempt = marker.attempt] in
            try? await Task.sleep(for: .seconds(delay))
            guard let self, canReconnect, pairing == currentPairing, live[id] === marker, marker.attempt == attempt
            else { return }
            await refreshConversation?()
            guard canReconnect, pairing == currentPairing, live[id] === marker, marker.attempt == attempt else {
                return
            }
            await deliver(id, screen: screen, in: pairing, delay: min(delay + delay, Self.retryLimitSeconds))
        }
    }

    private func deliver(_ id: UUID, screen: MainSessionScreen, in pairing: (Int, Int), delay: Int = 1) async {
        guard pairing == currentPairing, let e = pending.first(where: { $0.id == id }),
            e.phase == .sending || e.phase == .waiting, flying.insert(id).inserted
        else { return }
        defer { flying.remove(id) }
        update(id) { $0.phase = .sending }
        let answer: LiveAnswer = live[id] ?? LiveAnswer()
        if live[id] == nil { live[id] = answer }
        answer.attempt += 1
        if answer.connection != nil { answer.connection = .reconnecting }
        let (lines, feed) = AsyncStream.makeStream(of: Data.self)
        // Each attempt replays this key's ordered lines from zero. Rejoin at the last drawn line.
        let drawing = Task {
            var position: Int = 0
            for await data in lines {
                guard pairing == currentPairing else { break }
                guard let line = MainSessionLine(data) else { continue }
                position += 1
                if answer.connection != nil, position >= answer.lineCount { answer.connection = nil }
                guard position > answer.lineCount else { continue }
                answer.lineCount = position
                apply(line, to: answer, id: id)
            }
        }
        // His screen when he wrote them: the setup interview's words stay the interview's, whatever screen sends them.
        let sent = changes
        let outcome: Result<MainSessionResult, MCPError>
        do {
            let text = try await api.askLife(
                .ask(
                    e.words, files: e.files ?? [], screen: e.screen ?? screen, tap: e.tap == true, wroteAt: e.at,
                    phoneChanges: sent, matter: e.matter),
                answerKey: e.key
            ) { feed.yield($0) }
            outcome = .success(MainSessionResult(text))
        } catch {
            outcome = .failure(.of(error))
        }
        feed.finish()
        await drawing.value
        // Another Life paired while this ask ran: apply zero acts, mutate nothing, and never overwrite the new cache.
        guard pairing == currentPairing else { return }
        let wasStopped = stopped.remove(id) != nil
        switch outcome {
        case let .success(.reply(number, text, refs, reaction, acts)):
            latestLandedAnswer = id
            completedReply()
            // Life has the changes this ask carried; one noted while it ran goes with the next.
            changes.removeAll(where: sent.contains)
            update(id) { e in
                (e.phase, e.entry, e.answer, e.refs) = (.answered, number, text, refs)
                e.lifeReaction = reaction ?? e.lifeReaction
                e.memoryReceipt = MemoryReceipt(acts: acts)
            }
        case .success(.working), .failure(.cancelled), .failure(.unreachable), .failure(.timedOut),
            .failure(.streamDropped):
            if wasStopped {
                update(id) { $0.phase = .stopped }
            } else {
                reconnect(id, screen: screen, in: pairing, delay: delay)
            }
        case .failure(.offline) where !wasStopped && answer.lineCount > 0:
            // Already received. The network observer resumes this row with its original key.
            answer.connection = .offline
        case .failure(.offline): update(id) { $0.phase = wasStopped ? .stopped : .waiting }
        case .success(.error(let what, let number, let code)):
            update(id) { e in
                (e.phase, e.why, e.code, e.entry) = (wasStopped ? .stopped : .failed, what, code, number)
            }
        case .failure(let failure): update(id) { ($0.phase, $0.why, $0.code) = (.failed, failure.reason, nil) }
        }
        if !pending.contains(where: { $0.id == id && $0.phase == .sending }) { live[id] = nil }
        save()
    }

    private func apply(_ line: MainSessionLine, to answer: LiveAnswer, id: UUID) {
        switch line {
        case .status(let stage):
            if answer.progress == .sending || answer.progress == .received { answer.progress = stage }
        case .thinking: (answer.progress, answer.step) = (.thinking, nil)
        case .step(let verb, let what):
            (answer.progress, answer.step, answer.isPastStep) = (.thinking, .init(verb: verb, what: what), true)
        case .words(let text):
            guard !text.isEmpty else { return }
            let startsRun: Bool = answer.isPastStep && answer.words.last?.isEmpty == false
            if answer.words.isEmpty || startsRun { answer.words.append("") }
            (answer.isPastStep, answer.step) = (false, nil)
            answer.words[answer.words.count - 1] += text
        case .block: answer.words.append("")
        case .reaction(let emoji): update(id) { $0.lifeReaction = emoji }
        }
    }

    private func update(_ id: UUID, _ change: (inout ThreadEntry) -> Void) {
        if let at = pending.firstIndex(where: { $0.id == id }) { change(&pending[at]) }
    }

    private func save() {
        restoreIfNeeded()
        guard cache == nil || restored else { return }
        pending = Array(pending.suffix(Self.kept))
        var trimmed = Array(wire.suffix(Self.kept))
        if let pinned = pinnedEntryID {
            let keptIDs = Set(trimmed.map(\.id))
            let extra = wire.filter { ($0.id == pinned || $0.follows == pinned) && !keptIDs.contains($0.id) }
            if !extra.isEmpty {
                trimmed = (extra + trimmed).sorted { $0.at < $1.at }
            }
        }
        wire = trimmed
        let held = Set(wire.map(\.id))
        rowIDs = rowIDs.filter { held.contains($0.key) }
        if let data = try? JSONEncoder().encode(
            Kept(
                pending: pending, wire: wire, changes: changes, known: known, read: keptRead?.text,
                readAt: keptRead?.at, opening: opening, rowIDs: rowIDs
            ))
        {
            cache?.store(String(decoding: data, as: UTF8.self), key: Self.key)
        }
    }
}

extension LifeThread.Kept {
    /// A kept change whose key this build no longer has (a setting removed) is dropped, never the whole cache.
    private struct Known: Decodable {
        let change: PhoneChange?
        init(from decoder: any Decoder) { change = try? PhoneChange(from: decoder) }
    }

    internal init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        pending = try c.decode([ThreadEntry].self, forKey: .pending)
        wire = try c.decode([ThreadWireEntry].self, forKey: .wire)
        changes = try c.decodeIfPresent([Known].self, forKey: .changes)?.compactMap(\.change)
        // Last states only: one with a key this build dropped is forgotten whole, and each is noted again.
        known = (try? c.decodeIfPresent([PhoneChange.Key: PhoneChange.Value].self, forKey: .known))
        read = try c.decodeIfPresent(String.self, forKey: .read)
        readAt = try c.decodeIfPresent(Date.self, forKey: .readAt)
        opening = try c.decodeIfPresent(OpeningScreen.self, forKey: .opening)
        rowIDs = try c.decodeIfPresent([Int: UUID].self, forKey: .rowIDs)
    }
}
