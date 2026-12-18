import LifeWire
import Foundation

/// The opening screen (the app v4 prototype, his yes of 26 Nov 2026; in three parts, his words of 4 Dec 2026; across
/// relaunches, his yes of 6 Dec 2026). On a first launch, or back after `cleanAfter` or more away (relaunch included),
/// the thread opens clean: Life's greeting, then each part of Life's `opening` (what waits on him now, Life's
/// questions, done or still on) with its line, at most `cap` of its asks and a pill for the rest; his badge counts the
/// first part (`ThreadRead.nowAsks`). What came before is one Show earlier away, a day at a time, and an earlier
/// opening's time appears only with a turn from that sitting. Back sooner (even after a force close), the sitting continues.
public struct OpeningScreen: Codable, Equatable, Sendable {
    public static let cleanAfter: TimeInterval = 5 * 60
    public static let cap = 3
    /// How many additional rows each tap on "Show N more" unfolds (Group 1 Home).
    public static let pageStep = 10
    private static let keptGreetings = 100

    /// One part of this opening as Life says it: its line, its first `cap` rows and the rest behind the pill.
    public struct Part: Codable, Equatable, Sendable {
        public let part: OpeningPart
        public let says: String
        public let top, more: [CardRow]
    }

    /// One labeled group inside the "Done, or still on?" opening part ("Looks done" before "Still open").
    public struct DoneGroup: Equatable, Sendable {
        public enum Kind: Equatable, Sendable {
            case looksDone
            case stillOpen
        }
        public let kind: Kind
        public let rows: [CardRow]
    }

    /// When the screen last opened clean: the greeting's time. Nil until the first opening.
    public private(set) var at: Date?
    /// From when the thread shows; Show earlier moves it back a day at a time.
    public private(set) var shownFrom: Date?
    /// Life's greeting of this opening; nil before its first read.
    public private(set) var greeting: String?
    /// Optional calm subtitle sent by Life under the greeting (e.g. when nothing is waiting on him).
    public private(set) var greetingSubtitle: String?
    /// The parts of this opening: they keep their rows while he answers them (each row shows its own state).
    public private(set) var parts: [Part] = []
    /// How many held-back rows of each part are currently unfolded (persisted across a short relaunch).
    private var shownExtra: [OpeningPart: Int] = [:]
    /// The parts with at least one unfolded page on their "Show N more" tap.
    public var showsMore: Set<OpeningPart> { Set(shownExtra.filter { $0.value > 0 }.keys) }
    /// What waits on him that Life brought since the opening (new to the `now` part in a later read, never a your move
    /// card), each with when it came: the newest shows unfolded at the bottom of the thread, led by its context (the
    /// prototype's `bring`).
    public private(set) var brought: [Brought] = []
    public struct Brought: Codable, Equatable, Sendable {
        public let ref: String
        public let at: Date
    }
    private struct SittingHistory: Codable, Equatable, Sendable {
        var visits: [DateInterval] = []
    }
    private var history: SittingHistory?
    private var hasRows = false
    public private(set) var leftAt: Date?

    public init() {}

    /// Only a turn during a recorded sitting can carry its greeting into history.
    internal func greetingTime(after previous: Date, for turn: Date) -> Date? {
        history?.visits.last { $0.start > previous && $0.start < turn && turn <= $0.end }?.start
    }

    /// Whether a recorded leave is still within `cleanAfter` of `now`.
    private func isWithinCleanWindow(at now: Date) -> Bool {
        leftAt.map { now.timeIntervalSince($0) < Self.cleanAfter } ?? false
    }

    /// Clears the current sitting while preserving earlier greeting timestamps so Show earlier renders the same
    /// timeline whether iOS kept the process alive or relaunched it.
    private func cleaned() -> Self {
        var next = Self()
        let visit: [DateInterval] = at.map { [DateInterval(start: $0, end: max($0, leftAt ?? $0))] } ?? []
        next.history = SittingHistory(visits: Array(((history?.visits ?? []) + visit).suffix(Self.keptGreetings)))
        return next
    }

    /// What survives a launch at `now`: a sitting left within `cleanAfter` stays whole; anything older (or with no
    /// recorded leave, such as a first launch or crash) starts clean while preserving earlier greeting timestamps.
    public func acrossLaunch(at now: Date) -> Self { isWithinCleanWindow(at: now) ? self : cleaned() }

    /// The app left the foreground; keeps the first timestamp until `came(at:)` clears it so consecutive
    /// inactive -> background transitions never extend a sitting.
    public mutating func left(at now: Date) { if leftAt == nil { leftAt = now } }

    /// Unfolds up to `pageStep` more of `part`'s asks in place.
    public mutating func showMore(_ part: OpeningPart) {
        let current = shownExtra[part] ?? 0
        if let available = parts.first(where: { $0.part == part })?.more.count, available > 0 {
            shownExtra[part] = min(available, current + Self.pageStep)
        } else {
            shownExtra[part] = current + Self.pageStep
        }
    }
    /// Folds `part` back to its first asks.
    public mutating func showLess(_ part: OpeningPart) { shownExtra.removeValue(forKey: part) }

    /// How many held-back rows of `part` are currently unfolded.
    public func shownMoreCount(for part: Part) -> Int { min(part.more.count, shownExtra[part.part] ?? 0) }

    /// The rows currently shown for `part`: its first `cap` plus any unfolded pages.
    public func visibleRows(for part: Part) -> [CardRow] {
        let extra = shownMoreCount(for: part)
        return extra > 0 ? part.top + Array(part.more.prefix(extra)) : part.top
    }

    /// How many rows of `part` remain hidden behind "Show N more".
    public func remainingCount(for part: Part) -> Int { max(0, part.more.count - shownMoreCount(for: part)) }

    /// How many rows the next tap on "Show N more" will reveal (at most `pageStep`).
    public func nextPageCount(for part: Part) -> Int { min(Self.pageStep, remainingCount(for: part)) }

    /// Whether `part`'s pinned section header should offer "Show less" (expanded and actually had rows beyond `cap`).
    public func showsPinnedShowLess(for part: Part) -> Bool {
        showsMore.contains(part.part) && !part.more.isEmpty
    }

    /// Stable scroll target id for an opening section's header (used when collapsing via pinned "Show less").
    public static func partScrollTarget(_ part: OpeningPart) -> String { "opening-part:\(part.rawValue)" }

    /// Parses a scroll target id created by `partScrollTarget(_:)`.
    public static func openingPart(fromScrollTarget id: String) -> OpeningPart? {
        let prefix = "opening-part:"
        guard id.hasPrefix(prefix) else { return nil }
        let raw = String(id.dropFirst(prefix.count))
        return OpeningPart(rawValue: raw)
    }

    /// Splits "Done, or still on?" rows into "Looks done" (`isEnding == true`) and "Still open" (remaining open steps)
    /// in both folded and expanded states so expanding only reveals rows beneath without shifting already-shown rows.
    public static func doneGroups(of rows: [CardRow], isEnding: (String) -> Bool) -> [DoneGroup] {
        var looksDone: [CardRow] = []
        var stillOpen: [CardRow] = []
        for row in rows {
            if case .ask(let ref) = row, isEnding(ref) {
                looksDone.append(row)
            } else {
                stillOpen.append(row)
            }
        }
        var groups: [DoneGroup] = []
        if !looksDone.isEmpty { groups.append(DoneGroup(kind: .looksDone, rows: looksDone)) }
        if !stillOpen.isEmpty { groups.append(DoneGroup(kind: .stillOpen, rows: stillOpen)) }
        return groups
    }

    /// The app is in front again: true when the screen opened clean (the first time, or after `cleanAfter` away).
    @discardableResult
    public mutating func came(at now: Date) -> Bool {
        defer { leftAt = nil }
        if at != nil, leftAt == nil || isWithinCleanWindow(at: now) { return false }
        self = cleaned()
        (at, shownFrom) = (now, now)
        return true
    }

    /// Takes a read of the thread: the first after an opening sets its parts; a later one only brings what newly waits
    /// on him, so a fix or a request shows at once and nothing he is answering moves.
    public mutating func take(_ read: ThreadRead, at now: Date) {
        guard let opening = read.opening else { return }
        guard hasRows else {
            greeting = opening.greeting
            greetingSubtitle = opening.subtitle
            parts = opening.parts.compactMap { part in
                let rows = CardRow.rows(of: part.refs.filter { read.ask($0)?.isAnswerable == true }, ask: read.ask)
                guard !rows.isEmpty else { return nil }
                return Part(
                    part: part.part, says: part.says, top: Array(rows.prefix(Self.cap)),
                    more: Array(rows.dropFirst(Self.cap)))
            }
            hasRows = true
            return
        }
        let shown = Set(parts.flatMap { $0.top + $0.more })
        let broughtRefs = Set(brought.map(\.ref))
        // Voices that come on a later read (a slow naming-queue read) still show once, in Life's questions.
        if !shown.contains(.voices), let questions = opening.parts.first(where: { $0.part == .questions }),
            questions.refs.contains(where: {
                read.ask($0)?.isAnswerable == true && read.ask($0)?.requestForOwner?.group == .voice
            })
        {
            let had = parts.first { $0.part == .questions }
            let part = Part(
                part: .questions, says: questions.says, top: (had?.top ?? []) + [.voices], more: had?.more ?? [])
            greeting = opening.greeting
            greetingSubtitle = opening.subtitle
            if let at = parts.firstIndex(where: { $0.part == .questions }) {
                parts[at] = part
            } else {
                parts.insert(part, at: parts.firstIndex { $0.part == .done } ?? parts.endIndex)
            }
        }
        // A your move card waits for the next opening's rows: brought, it sat under his ask (4 Dec 2026).
        brought += (opening.parts.first { $0.part == .now }?.refs ?? []).filter { ref in
            let ask = read.ask(ref)
            return !shown.contains(.ask(ref)) && !broughtRefs.contains(ref) && ask?.isAnswerable == true
                && ask?.requestForOwner?.group != .yourMove
        }.map { Brought(ref: $0, at: now) }
    }

    public func isShown(_ date: Date) -> Bool { shownFrom.map { !(date < $0) } ?? true }

    /// The first of the previous local day’s turns. The thread supplies instants oldest first, including late replies.
    public func earlierDay(of dates: [(at: Date, zone: String?)], calendar: Calendar) -> Date? {
        let earlier = dates.reversed().drop { isShown($0.at) }
        guard let last = earlier.first else { return nil }
        let day = calendar.dayOf(last.at, zone: last.zone)
        return earlier.prefix { calendar.dayOf($0.at, zone: $0.zone) == day }.last?.at
    }

    /// A quoted question or tapped thread notification can target a turn behind Show earlier, including right after
    /// a clean cold opening (`shownFrom == at`). Ensures `date` is visible immediately.
    public mutating func reveal(_ date: Date, calendar: Calendar) {
        shownFrom = shownFrom.map { min($0, calendar.startOfDay(for: date), date) }
    }

    /// Show earlier: one more day of `dates` shows.
    public mutating func showEarlier(of dates: [(at: Date, zone: String?)], calendar: Calendar) {
        if let day = earlierDay(of: dates, calendar: calendar) { shownFrom = day }
    }
}

/// A row of a list of asks: one ask by ref, or the one row every voice to name folds into (a voice never counts in the
/// badge); in an `items` block, also a matter by id.
public enum CardRow: Codable, Hashable, Sendable {
    case ask(String)
    case matter(String)
    case voices
    /// Two or more guessed people, confirmed one after the other (his pick of 5 Dec 2026).
    case people([String])

    /// `refs` as rows: every voice folded into one `voices` row and two or more guessed people into one `people` row,
    /// each where the first one stood; a ref `ask` lacks is kept (its row draws nothing until it reads).
    public static func rows(of refs: [String], ask: (String) -> RequestThreadItem?) -> [Self] {
        func group(_ ref: String) -> RequestForOwnerGroup? { ask(ref)?.requestForOwner?.group }
        // Only the open ones fold: a settled guess keeps its own row.
        let people = refs.filter { group($0) == .guessedPerson && ask($0)?.isAnswerable == true }
        return refs.reduce(into: []) { rows, ref in
            let row: Self =
                switch group(ref) {
                case .voice: .voices
                case .guessedPerson where people.count > 1 && people.contains(ref): .people(people)
                default: .ask(ref)
                }
            if !rows.contains(row) { rows.append(row) }
        }
    }

    /// An `items` block's refs as rows (`rows(of:)`), a ref that opens a whole matter (`LifeRefPage`) as a matter: an
    /// ending check's ref is its matter's id, so one the read holds stays an ask.
    public static func itemsRows(of refs: [String], ask: (String) -> RequestThreadItem?) -> [Self] {
        rows(of: refs, ask: ask).map { row in
            guard case .ask(let ref) = row, LifeRefPage(ref, hasHeldAsk: ask(ref) != nil) == .matter else { return row }
            return .matter(ref)
        }
    }
}
