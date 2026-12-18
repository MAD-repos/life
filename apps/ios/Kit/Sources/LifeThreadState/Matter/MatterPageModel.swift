import Foundation
import LifeWire

/// Pure layout, hero-selection, step-paging, and copy model for `MatterFullScreenView` (Group 9 Matter).
/// Keeps every decision (who moves next, deadline overdue math, newest-first step paging, hero source selection,
/// Rule 1 waiting copy, and `•••` consequence copy) deterministic and unit-testable.
public struct MatterPageModel: Equatable, Sendable {
    /// Who moves next on this matter — drives the hero headline, actions pane, and Duo split.
    public enum Hero: Equatable, Sendable {
        case closed(Matter.Closed)
        case closedWithoutRecord(isDropped: Bool)
        case draft(RequestForOwner)
        case request(RequestForOwner)
        case ownerHolding
        case waitingOnSomeone(who: String?, watch: Matter.Watch?)
        case lifeMoving
    }

    public struct DeadlineLine: Equatable, Sendable {
        public let text: String
        public let isOverdue: Bool
    }

    /// Initial rows shown under "What happened" before "Show N more" (Fig 2).
    public static let initialStepLimit = 3
    /// Additional rows revealed on each tap of "Show N more".
    public static let stepPageSize = 10

    public let matter: Matter
    public let hero: Hero
    /// Open requests not promoted into the hero (shown in "Waiting on you" below the fold).
    public let remainingRequests: [RequestForOwner]
    /// Steps ordered newest first (Fig 2).
    public let sortedSteps: [MatterStep]
    /// Primary source quote elevated into the hero (oldest for closed matters, newest for open matters).
    public let heroSource: Matter.EvidenceSource?
    /// Remaining sources shown under "Evidence" below the fold (never duplicating `heroSource`).
    public let remainingSources: [Matter.EvidenceSource]

    public init(matter: Matter) {
        self.matter = matter
        let hero: Hero
        let heroRef: String?
        if matter.lifecycle == .closed {
            if let closed = matter.closed {
                hero = .closed(closed)
            } else {
                hero = .closedWithoutRecord(isDropped: matter.row.status != .done)
            }
            heroRef = nil
        } else if matter.control == .owner {
            hero = .ownerHolding
            heroRef = nil
        } else if let draft = matter.requestsForOwner.first(where: { $0.draft != nil }) {
            hero = .draft(draft)
            heroRef = draft.ref
        } else if let primary = Self.primaryNonDraftRequest(in: matter.requestsForOwner) {
            hero = .request(primary)
            heroRef = primary.ref
        } else if matter.watch != nil || matter.row.status == .waitingOnSomeone {
            let who = matter.watch?.who ?? matter.row.people?.waitingOn?.first?.name
            hero = .waitingOnSomeone(who: who, watch: matter.watch)
            heroRef = nil
        } else {
            hero = .lifeMoving
            heroRef = nil
        }

        self.hero = hero
        self.remainingRequests = matter.requestsForOwner.filter { $0.ref != heroRef }
        self.sortedSteps = matter.steps.sorted { $0.at > $1.at }

        let quoted = matter.sources.filter {
            !($0.quote?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
        }
        let chosenSource: Matter.EvidenceSource? =
            switch hero {
            case .closed, .closedWithoutRecord:
                quoted.min { $0.at < $1.at }
            case .draft, .request, .ownerHolding, .waitingOnSomeone, .lifeMoving:
                quoted.max { $0.at < $1.at }
            }
        self.heroSource = chosenSource
        self.remainingSources = matter.sources.filter { $0.ref != chosenSource?.ref }
    }

    /// True when the page has an interactive action pane for iPhone Duo open landscape split (Fig 9):
    /// draft, primary non-draft decision, or owner-holding hand-back.
    public var hasActionsPane: Bool {
        switch hero {
        case .draft, .request, .ownerHolding: true
        case .closed, .closedWithoutRecord, .waitingOnSomeone, .lifeMoving: false
        }
    }

    /// Active draft promoted into the hero, if any.
    public var draftRequest: RequestForOwner? {
        if case .draft(let card) = hero { return card }
        return nil
    }

    /// Active non-draft decision promoted into the hero, if any.
    public var primaryRequest: RequestForOwner? {
        if case .request(let card) = hero { return card }
        return nil
    }

    /// Top bar breadcrumb: project name when present, else matter name.
    public var topBreadcrumb: String {
        if let project = matter.row.project?.name.trimmingCharacters(in: .whitespacesAndNewlines), !project.isEmpty {
            return project
        }
        return matter.row.name
    }

    /// Number of still-open steps on this matter (for whole-matter closure consequences in `•••`).
    public var openStepCount: Int {
        matter.steps.filter { $0.ending == nil }.count
    }

    /// Visible steps under "What happened" for the current `limit`.
    public func visibleSteps(limit: Int) -> [MatterStep] {
        Array(sortedSteps.prefix(max(0, limit)))
    }

    /// Count of remaining hidden steps behind "Show N more".
    public func remainingStepCount(limit: Int) -> Int {
        max(0, sortedSteps.count - max(0, limit))
    }

    /// Deadline line shown in the hero metadata: overdue days highlighted in `flag` when past due (Figs 6 & 7).
    public func deadlineLine(now: Date, calendar: Calendar = .autoupdatingCurrent) -> DeadlineLine? {
        guard let deadline = matter.deadline else { return nil }
        let startOfToday = calendar.startOfDay(for: now)
        let startOfDeadline = calendar.startOfDay(for: deadline)
        if startOfDeadline < startOfToday {
            let days = max(1, calendar.dateComponents([.day], from: startOfDeadline, to: startOfToday).day ?? 1)
            let formatted = deadline.formatted(
                Date.FormatStyle(calendar: calendar, timeZone: calendar.timeZone).day().month(.abbreviated))
            let unit = days == 1 ? "day" : "days"
            return DeadlineLine(text: "Due \(formatted) · \(days) \(unit) overdue", isOverdue: true)
        }
        return DeadlineLine(
            text: "Due \(deadline.relativeDay(now: now, withTime: startOfDeadline == startOfToday))", isOverdue: false)
    }

    /// Who is waiting on the owner (or whom the matter waits on) while the owner holds it, from wire people/nextStep/watch.
    /// Returns nil when the wire carries none so nothing is fabricated.
    public var ownerHoldingObligation: String? {
        guard hero == .ownerHolding else { return nil }
        if let owed = matter.row.people?.owedTo?.map(\.name).filter({ !$0.isEmpty }), !owed.isEmpty {
            let names = Self.joinNames(owed)
            let verb = owed.count == 1 ? "is" : "are"
            return "\(names) \(verb) waiting on you."
        }
        if let waitsOn = matter.row.nextStep?.waitsOn?.trimmingCharacters(in: .whitespacesAndNewlines), !waitsOn.isEmpty
        {
            return "Waiting on \(waitsOn)."
        }
        if let watchWho = matter.watch?.who?.trimmingCharacters(in: .whitespacesAndNewlines), !watchWho.isEmpty {
            return "Waiting on \(watchWho)."
        }
        if let waiting = matter.row.people?.waitingOn?.map(\.name).filter({ !$0.isEmpty }), !waiting.isEmpty {
            return "Waiting on \(Self.joinNames(waiting))."
        }
        return nil
    }

    private static func joinNames(_ names: [String]) -> String {
        switch names.count {
        case 0: ""
        case 1: names[0]
        case 2: "\(names[0]) and \(names[1])"
        default: "\(names.dropLast().joined(separator: ", ")), and \(names[names.count - 1])"
        }
    }

    /// Rule 1 waiting line: Life never nudges anyone itself — it brings the owner a nudge to check (Fig 5).
    public func waitingNudgeLine(now: Date) -> String? {
        guard case .waitingOnSomeone(let who, let watch) = hero, let until = watch?.until else { return nil }
        let when = until.relativeDay(now: now, withTime: true)
        if let who, !who.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return "If \(who) stays quiet, Life brings you a nudge to check \(when)."
        }
        return "If they stay quiet, Life brings you a nudge to check \(when)."
    }

    /// Consequence line under "I’m handling this matter" in `•••` (Fig 3).
    public var handlingEffect: String {
        "Life stops drafting and following up on \(matter.row.name)."
    }

    /// Consequence line under "Let Life handle it" (Figs 3 & 4).
    public var handBackEffect: String {
        "Life drafts again. You still send."
    }

    /// Consequence line under "Mark matter done" in `•••` (Fig 3).
    public var markDoneEffect: String {
        if openStepCount > 0 {
            let unit = openStepCount == 1 ? "open step" : "open steps"
            return "Closes \(matter.row.name) and its \(openStepCount) \(unit). Nothing is sent."
        }
        return "Closes \(matter.row.name). Nothing is sent."
    }

    /// Consequence line under destructive "Drop" in `•••` (Fig 3).
    public var dropEffect: String {
        "Life stops following \(matter.row.name). Nothing is sent."
    }

    /// Closed timestamp & proof attribution subtitle (Fig 8).
    public func closedSubtitle(formatTime: (Date) -> String) -> String? {
        guard case .closed(let closed) = hero else { return nil }
        let suffix = closed.proof == .owner ? ", on your word" : ""
        return "Closed \(formatTime(closed.at))\(suffix)"
    }

    /// Promotes ending checks first, then your-move / agent questions, ahead of low-priority asks.
    private static func primaryNonDraftRequest(in requests: [RequestForOwner]) -> RequestForOwner? {
        requests.first { $0.group == .ending }
            ?? requests.first { $0.group == .yourMove }
            ?? requests.first { $0.group == .agentQuestion }
            ?? requests.first
    }
}
