@testable import LifeThreadState
@testable import LifeWire
import Foundation
import Testing
import Wire

private let nowRef = Date(timeIntervalSince1970: 1_797_591_600)  // 2026-12-18T11:00:00Z

private func makeMatter(
    name: String = "Bathroom mirrors",
    project: String? = "Casa Verde",
    status: String = "moving",
    lifecycle: String = "open",
    control: String = "life",
    deadline: String? = nil,
    people: String? = nil,
    watch: String? = nil,
    closed: String? = nil,
    requests: [String] = [],
    steps: [String] = [],
    sources: [String] = [],
    unknowns: [String] = []
) throws -> Matter {
    let projectField = project.map { #","project":{"id":"proj_1","name":"\#($0)","status":"active"}"# } ?? ""
    let deadlineField = deadline.map { #","deadline":"\#($0)""# } ?? ""
    let peopleField = people.map { #","people":\#($0)"# } ?? ""
    let watchField = watch.map { #","watch":\#($0)"# } ?? ""
    let closedField = closed.map { #","closed":\#($0)"# } ?? ""
    let unknownsJSON = unknowns.map { #""\#($0)""# }.joined(separator: ",")
    let json = """
        {
          "id": "matter_1",
          "name": "\(name)",
          "status": "\(status)",
          "lifecycle": "\(lifecycle)",
          "control": "\(control)",
          "situation": [],
          "steps": [\(steps.joined(separator: ","))],
          "agents": [],
          "requestsForOwner": [\(requests.joined(separator: ","))],
          "told": [],
          "work": {"agent": null, "lease": "idle", "lastResult": null},
          "sources": [\(sources.joined(separator: ","))],
          "unknowns": [\(unknownsJSON)]
          \(projectField)
          \(deadlineField)
          \(peopleField)
          \(watchField)
          \(closedField)
        }
        """
    return try JSONDecoder.wire.decode(Matter.self, from: Data(json.utf8))
}

private func draftCardJSON(ref: String = "dec_draft_1") -> String {
    """
    {
      "ref": "\(ref)",
      "cardVersion": "0000000000000001",
      "group": "agent question",
      "title": "Reply to Jonas?",
      "question": "Reply to Jonas?",
      "asker": "Life",
      "draft": {"to": "Jonas", "channel": "whatsapp", "text": "Please hold the panels until I see the sample."},
      "options": [
        {"id": "send", "label": "Send", "outgoing": true, "role": "send"},
        {"id": "handle", "label": "I’ll handle it", "role": "take-over", "takesOver": true},
        {"id": "no-reply", "label": "No reply needed", "role": "no-reply"}
      ],
      "clips": [],
      "likelyPeople": [],
      "links": []
    }
    """
}

private func endingCardJSON(ref: String = "end_1") -> String {
    """
    {
      "ref": "\(ref)",
      "cardVersion": "0000000000000002",
      "group": "ending",
      "title": "Is this one done?",
      "question": "Is this one done?",
      "asker": "Life",
      "recommended": "draft",
      "options": [
        {"id": "draft", "label": "Draft mail to Mara", "runs": true},
        {"id": "done", "label": "Done", "ends": "matter"},
        {"id": "not-yet", "label": "Not yet", "role": "not-yet"}
      ],
      "clips": [],
      "likelyPeople": [],
      "links": []
    }
    """
}

@Test func heroSelectionFollowsPriorityAndSplitsActionsPaneForDuo() throws {
    // 1. Closed beats everything and uses single-column layout.
    let closedMatter = try makeMatter(
        lifecycle: "closed",
        closed: #"{"at":"2026-12-18T09:40:00Z","ending":"done","proof":"owner","refs":[]}"#,
        requests: [draftCardJSON()]
    )
    let closedModel = MatterPageModel(matter: closedMatter)
    if case .closed(let info) = closedModel.hero {
        #expect(info.ending == .done && info.proof == .owner)
    } else {
        Issue.record("Expected .closed hero")
    }
    #expect(!closedModel.hasActionsPane)
    #expect(closedModel.closedSubtitle { _ in "today at 09:40" } == "Closed today at 09:40, on your word")

    // 2. Owner holding beats open requests and keeps right-pane hand-back control on Duo.
    let ownerMatter = try makeMatter(control: "owner", requests: [draftCardJSON()])
    let ownerModel = MatterPageModel(matter: ownerMatter)
    #expect(ownerModel.hero == .ownerHolding)
    #expect(ownerModel.hasActionsPane)

    // 3. Draft request promotes to hero; other requests remain below the fold.
    let draftMatter = try makeMatter(requests: [endingCardJSON(), draftCardJSON()])
    let draftModel = MatterPageModel(matter: draftMatter)
    #expect(draftModel.draftRequest?.ref == "dec_draft_1")
    #expect(draftModel.remainingRequests.map(\.ref) == ["end_1"])
    #expect(draftModel.hasActionsPane)

    // 4. Ending check promotes ahead of generic asks when no draft is open.
    let decisionMatter = try makeMatter(requests: [endingCardJSON()])
    let decisionModel = MatterPageModel(matter: decisionMatter)
    #expect(decisionModel.primaryRequest?.ref == "end_1")
    #expect(decisionModel.remainingRequests.isEmpty)
    #expect(decisionModel.hasActionsPane)

    // 5. Waiting on someone uses single-column layout and Rule 1 nudge-check wording.
    let waitingMatter = try makeMatter(
        status: "waiting_on_someone",
        watch: #"{"expects":"Reply from Jonas","who":"Jonas","until":"2026-12-20T09:00:00Z"}"#
    )
    let waitingModel = MatterPageModel(matter: waitingMatter)
    if case .waitingOnSomeone(let who, _) = waitingModel.hero {
        #expect(who == "Jonas")
    } else {
        Issue.record("Expected .waitingOnSomeone hero")
    }
    #expect(!waitingModel.hasActionsPane)
    let nudge = try #require(waitingModel.waitingNudgeLine(now: nowRef))
    #expect(nudge.contains("If Jonas stays quiet, Life brings you a nudge to check"))
    #expect(!nudge.lowercased().contains("will nudge"))

    // 6. Default open moving matter.
    let movingModel = MatterPageModel(matter: try makeMatter())
    #expect(movingModel.hero == .lifeMoving && !movingModel.hasActionsPane)
}

@Test func deadlineOverdueCalculationAndNewestFirstStepPaging() throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC")!

    let steps = [
        #"{"ref":"s1","at":"2026-12-10T10:00:00Z","day":"2026-12-10","kind":"episode","text":"Glass ships on 22nd","quote":"Glass ships 22nd"}"#,
        #"{"ref":"s2","at":"2026-12-14T10:00:00Z","day":"2026-12-14","kind":"to_do","text":"Cabinet needs 2 cm gap","quote":"","ending":{"at":"2026-12-14T12:00:00Z","by":"record"}}"#,
        #"{"ref":"s3","at":"2026-12-16T10:00:00Z","day":"2026-12-16","kind":"episode","text":"Jonas asked whether to wait","quote":""}"#,
        #"{"ref":"s4","at":"2026-12-08T10:00:00Z","day":"2026-12-08","kind":"to_do","text":"Order sample","quote":""}"#,
        #"{"ref":"s5","at":"2026-12-05T10:00:00Z","day":"2026-12-05","kind":"to_do","text":"Confirm measurements","quote":""}"#,
    ]
    let overdueMatter = try makeMatter(
        name: "October receipts",
        project: "Bookkeeping",
        deadline: "2026-11-15T10:00:00Z",
        steps: steps
    )
    let model = MatterPageModel(matter: overdueMatter)

    // Overdue calculation: 15 Nov -> 18 Dec = 33 days overdue.
    let due = try #require(model.deadlineLine(now: nowRef, calendar: calendar))
    #expect(due.isOverdue)
    #expect(due.text.contains("33 days overdue"))

    // Newest-first step order and 3-row paging.
    #expect(model.sortedSteps.map(\.ref) == ["s3", "s2", "s1", "s4", "s5"])
    #expect(model.visibleSteps(limit: MatterPageModel.initialStepLimit).map(\.ref) == ["s3", "s2", "s1"])
    #expect(model.remainingStepCount(limit: MatterPageModel.initialStepLimit) == 2)

    // Whole-matter ••• effects reflect open step count (4 open, 1 ended).
    #expect(model.openStepCount == 4)
    #expect(model.markDoneEffect == "Closes October receipts and its 4 open steps. Nothing is sent.")
    #expect(model.handlingEffect == "Life stops drafting and following up on October receipts.")
    #expect(model.dropEffect == "Life stops following October receipts. Nothing is sent.")
    #expect(model.topBreadcrumb == "Bookkeeping")
}

@Test func heroSourceSelectsNewestForOpenAndOldestForClosedWithoutDuplicatingBelow() throws {
    let sources = [
        #"{"at":"2026-10-03T09:00:00Z","channel":"life","quote":"Send Mara all October receipts.","ref":"src_old"}"#,
        #"{"at":"2026-10-27T11:00:00Z","channel":"gmail","quote":"Here are all 38 receipts for October.","ref":"src_new"}"#,
    ]
    let openModel = MatterPageModel(matter: try makeMatter(sources: sources))
    #expect(openModel.heroSource?.ref == "src_new")
    #expect(openModel.remainingSources.map(\.ref) == ["src_old"])

    let closedModel = MatterPageModel(
        matter: try makeMatter(
            lifecycle: "closed",
            closed: #"{"at":"2026-12-18T09:40:00Z","ending":"done","proof":"owner","refs":[]}"#,
            sources: sources
        )
    )
    #expect(closedModel.heroSource?.ref == "src_old")
    #expect(closedModel.remainingSources.map(\.ref) == ["src_new"])
}

@Test func singularCopyUpcomingDeadlineAndFallbacks() throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC")!

    // 1 day overdue (singular) and 1 open step (singular), with no project (falls back to matter name).
    let oneStep = [
        #"{"ref":"s1","at":"2026-12-17T10:00:00Z","day":"2026-12-17","kind":"to_do","text":"Sign quote","quote":""}"#
    ]
    let oneDayOverdue = MatterPageModel(
        matter: try makeMatter(
            name: "Kitchen tiles",
            project: nil,
            deadline: "2026-12-17T10:00:00Z",
            steps: oneStep
        )
    )
    let dueYesterday = try #require(oneDayOverdue.deadlineLine(now: nowRef, calendar: calendar))
    #expect(dueYesterday.isOverdue && dueYesterday.text.contains("1 day overdue"))
    #expect(oneDayOverdue.markDoneEffect == "Closes Kitchen tiles and its 1 open step. Nothing is sent.")
    #expect(oneDayOverdue.topBreadcrumb == "Kitchen tiles")

    // Upcoming deadline is not overdue, and 0 open steps omits step count.
    let upcoming = MatterPageModel(
        matter: try makeMatter(name: "Summer flights", deadline: "2026-12-22T10:00:00Z")
    )
    let dueFuture = try #require(upcoming.deadlineLine(now: nowRef, calendar: calendar))
    #expect(!dueFuture.isOverdue && !dueFuture.text.contains("overdue"))
    #expect(upcoming.markDoneEffect == "Closes Summer flights. Nothing is sent.")

    // Waiting with no named person uses "they", and no `until` omits the nudge line.
    let anonWaiting = MatterPageModel(
        matter: try makeMatter(
            status: "waiting_on_someone",
            watch: #"{"expects":"Delivery confirmation","who":null,"until":"2026-12-20T09:00:00Z"}"#
        )
    )
    let anonNudge = try #require(anonWaiting.waitingNudgeLine(now: nowRef))
    #expect(anonNudge.hasPrefix("If they stay quiet, Life brings you a nudge to check "))

    let noUntilWaiting = MatterPageModel(
        matter: try makeMatter(
            status: "waiting_on_someone",
            watch: #"{"expects":"Delivery confirmation","who":"Jonas","until":null}"#
        )
    )
    #expect(noUntilWaiting.waitingNudgeLine(now: nowRef) == nil)

    // Closed without a `closed` record falls back cleanly.
    let fallbackClosed = MatterPageModel(
        matter: try makeMatter(status: "done", lifecycle: "closed", closed: nil)
    )
    #expect(fallbackClosed.hero == .closedWithoutRecord(isDropped: false))
    #expect(!fallbackClosed.hasActionsPane)
}

@Test func ownerHoldingSurfacesWireObligationAndEvidenceIdentifiesOwnerQuotes() throws {
    let owedToJonas = try makeMatter(
        control: "owner",
        deadline: "2026-12-18T17:00:00Z",
        people: #"{"owedTo":[{"kind":"person","name":"Jonas","ref":"person:jonas"}]}"#,
        sources: [
            #"{"at":"2026-12-15T18:02:00Z","by":"person:me","channel":"whatsapp","quote":"Please hold the panels.","ref":"msg:whatsapp|sent-1"}"#
        ]
    )
    let model = MatterPageModel(matter: owedToJonas)
    #expect(model.ownerHoldingObligation == "Jonas is waiting on you.")
    #expect(model.heroSource?.isFromOwner == true)

    let noPeople = try makeMatter(
        control: "owner",
        sources: [
            #"{"at":"2026-12-17T11:45:00Z","by":"person:jonas","channel":"whatsapp","quote":"Finish the panels?","ref":"msg:whatsapp|jonas-1"}"#
        ]
    )
    let noPeopleModel = MatterPageModel(matter: noPeople)
    #expect(noPeopleModel.ownerHoldingObligation == nil)
    #expect(noPeopleModel.heroSource?.isFromOwner == false)
}
