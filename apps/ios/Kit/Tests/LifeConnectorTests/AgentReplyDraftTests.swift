import LifeActions
@testable import LifeMessaging
@testable import LifeReadState
@testable import LifeThreadState
@testable import LifeWire
import Foundation
import Synchronization
import Testing
import Wire

// One agent request across Home and Messaging, including copy-only and legacy drafts.

private let kBen: ChatRef = .init(source: "whatsapp", key: "33600000001@s.whatsapp.net")
private let kBenPage: ChatPageTarget = .chat(kBen)

private func decodeDraft(_ json: String) throws -> ChatPage.Draft {
    try JSONDecoder.wire.decode(ChatPage.Draft.self, from: Data(json.utf8))
}

private func decodeAnswerResult(_ fixture: String) throws -> AnswerResult {
    try JSONDecoder.wire.decode(AnswerResult.self, from: Data(wireText("life/\(fixture).json").utf8))
}

private func skipAnswerResult() throws -> AnswerResult {
    let json: String = #"{"ref":"dec_1","kind":"agent question","send":null,"doneSeen":null}"#
    return try JSONDecoder.wire.decode(AnswerResult.self, from: Data(json.utf8))
}

private func optionsDraft() throws -> ChatPage.Draft {
    try decodeDraft(
        #"""
        {
          "requestForOwner": "dec_reply_1",
          "cardVersion": "0123456789abcdef",
          "by": "agent",
          "bubbles": ["Sounds good, see you at 8"],
          "onMessage": "whatsapp:33600000001@s.whatsapp.net/3",
          "translations": ["Ca marche, a 20h"],
          "notSent": null,
          "remainderOf": null,
          "options": [
            {"id": "send", "label": "Send", "outgoing": true},
            {"id": "skip", "label": "Skip", "outgoing": null},
            {"id": "add", "label": "Add event", "outgoing": null, "adds": true},
            {"id": "custom", "label": "Say why", "outgoing": null, "takes": "note"},
            {"id": "later", "label": "Later", "outgoing": null, "role": "later"}
          ],
          "matter": "mat_1",
          "reaction": null
        }
        """#)
}

@Test internal func chatDraftOptionsAndAnswersCarryCardVersionExceptLater() throws {
    let draft: ChatPage.Draft = try optionsDraft()

    #expect(draft.actionOptions.map(\.id) == ["send", "skip", "add", "custom"])
    #expect(draft.sendOption == "send")
    #expect(draft.composerSendOption == "send")

    let sendOption: RequestForOwner.Option = try #require(draft.actionOptions.first { $0.id == "send" })
    let skipOption: RequestForOwner.Option = try #require(draft.actionOptions.first { $0.id == "skip" })
    let addsOption: RequestForOwner.Option = try #require(draft.actionOptions.first { $0.id == "add" })
    let noteOption: RequestForOwner.Option = try #require(draft.actionOptions.first { $0.id == "custom" })

    let sendAnswer: AnswerRequest = try #require(draft.answer(for: sendOption))
    #expect(sendAnswer == AnswerRequest(ref: "dec_reply_1", options: ["send"], cardVersion: "0123456789abcdef"))
    #expect(draft.isOutgoing(sendAnswer))
    #expect(ChatPage.Draft.isOnce(sendOption))

    let skipAnswer: AnswerRequest = try #require(draft.answer(for: skipOption))
    #expect(skipAnswer == AnswerRequest(ref: "dec_reply_1", options: ["skip"], cardVersion: "0123456789abcdef"))
    #expect(!draft.isOutgoing(skipAnswer))
    #expect(!ChatPage.Draft.isOnce(skipOption))

    let addsAnswer: AnswerRequest = try #require(draft.answer(for: addsOption))
    #expect(addsAnswer == AnswerRequest(ref: "dec_reply_1", options: ["add"], cardVersion: "0123456789abcdef"))
    #expect(!draft.isOutgoing(addsAnswer))
    #expect(ChatPage.Draft.isOnce(addsOption))

    #expect(draft.answer(for: noteOption) == nil)

    let later: AnswerRequest = draft.laterAnswer()
    #expect(later == AnswerRequest.later("dec_reply_1"))
    #expect(later.until == nil)
    #expect(later.cardVersion == nil)
    #expect(!draft.isOutgoing(later))

    // `actionOptions` hides a `role: "not-yet"` chip when no `askAgainAt` is present, and shows it when backed.
    let unbackedNotYet: ChatPage.Draft = try decodeDraft(
        #"""
        {
          "requestForOwner": "dec_no_ask_again",
          "cardVersion": "0123456789abcdef",
          "by": "agent",
          "bubbles": ["Ready to send"],
          "onMessage": null, "translations": null,
          "notSent": null, "remainderOf": null,
          "options": [
            {"id": "send", "label": "Send", "outgoing": true},
            {"id": "not-yet", "label": "Not yet", "role": "not-yet"}
          ],
          "matter": null, "reaction": null
        }
        """#)
    #expect(unbackedNotYet.actionOptions.map(\.id) == ["send"])
    #expect(unbackedNotYet.effectiveAskAgainAt == nil)

    let backedNotYet: ChatPage.Draft = try decodeDraft(
        #"""
        {
          "requestForOwner": "dec_with_ask_again",
          "cardVersion": "0123456789abcdef",
          "by": "agent",
          "bubbles": ["Ready to send"],
          "onMessage": null, "translations": null,
          "notSent": null, "remainderOf": null,
          "askAgainAt": "2026-12-19T09:00:00Z",
          "options": [
            {"id": "send", "label": "Send", "outgoing": true},
            {"id": "not-yet", "label": "Not yet", "role": "not-yet"}
          ],
          "matter": null, "reaction": null
        }
        """#)
    #expect(backedNotYet.actionOptions.map(\.id) == ["send", "not-yet"])
    #expect(backedNotYet.effectiveAskAgainAt != nil)
}

@Test internal func copyOnlyAndLegacyOptions() throws {
    let remainder: ChatPage.Draft = try JSONDecoder.wire.decode(
        ChatPage.Draft.self, from: Data(wireText("life/read_messaging_chat_page_remainder.json").utf8))
    #expect(remainder.actionOptions.map(\.id) == ["send"])

    let copyOnly: ChatPage.Draft = try decodeDraft(
        #"""
        {
          "requestForOwner": "dec_copy",
          "cardVersion": "fedcba9876543210",
          "by": "agent",
          "bubbles": ["Copy this"],
          "onMessage": null, "translations": null,
          "notSent": null, "remainderOf": null,
          "options": [{"id": "skip", "label": "Skip", "outgoing": null}],
          "matter": null, "reaction": null
        }
        """#)
    #expect(copyOnly.sendOption == nil)
    #expect(copyOnly.composerSendOption == nil)

    let legacy: ChatPage.Draft = try decodeDraft(
        #"""
        {
          "requestForOwner": "dec_legacy",
          "cardVersion": "fedcba9876543210",
          "by": "agent",
          "bubbles": ["Hello"],
          "onMessage": null, "translations": null,
          "notSent": null, "remainderOf": null,
          "options": null,
          "matter": null, "reaction": null
        }
        """#)
    #expect(legacy.sendOption == nil)
    #expect(legacy.composerSendOption == OwnerComposedMessage.send)
}

private func actionDraft() throws -> ChatPage.Draft {
    try decodeDraft(
        #"""
        {
          "requestForOwner": "dec_1",
          "cardVersion": "0123456789abcdef",
          "by": "agent",
          "bubbles": ["On my way"],
          "onMessage": null, "translations": null,
          "notSent": null, "remainderOf": null,
          "options": [
            {"id": "send", "label": "Send", "outgoing": true},
            {"id": "skip", "label": "Skip", "outgoing": null}
          ],
          "matter": null, "reaction": null
        }
        """#)
}

@Test internal func chatDraftStateSeparatesSendFromSkipLaterEditAndAmbiguousFailure() throws {
    let draft: ChatPage.Draft = try actionDraft()

    #expect(
        ChatDraftState.of(
            draft: draft, action: .idle, running: nil, lastTappedOption: nil, networkName: "WhatsApp")
            == .open(busyOption: nil, blockedOption: nil, failureLine: nil))

    let skipReq: AnswerRequest = .init(ref: "dec_1", options: ["skip"], cardVersion: draft.cardVersion)
    #expect(
        ChatDraftState.of(
            draft: draft, action: .running(steps: [], limit: nil), running: skipReq, lastTappedOption: "skip",
            networkName: "WhatsApp")
            == .open(busyOption: "skip", blockedOption: nil, failureLine: nil))

    let laterReq: AnswerRequest = draft.laterAnswer()
    #expect(
        ChatDraftState.of(
            draft: draft, action: .running(steps: [], limit: nil), running: laterReq, lastTappedOption: "later",
            networkName: "WhatsApp")
            == .open(busyOption: "later", blockedOption: nil, failureLine: nil))

    let editReq: AnswerRequest = .editing(
        "dec_1", bubbles: [.init(i: 0, text: "Almost there")], cardVersion: draft.cardVersion)
    #expect(
        ChatDraftState.of(
            draft: draft, action: .running(steps: [], limit: nil), running: editReq, lastTappedOption: nil,
            networkName: "WhatsApp")
            == .open(busyOption: nil, blockedOption: nil, failureLine: nil))

    let sendReq: AnswerRequest = .init(ref: "dec_1", options: ["send"], cardVersion: draft.cardVersion)
    #expect(
        ChatDraftState.of(
            draft: draft, action: .running(steps: [], limit: nil), running: sendReq, lastTappedOption: "send",
            networkName: "WhatsApp")
            == .sending(.notSent, isRunning: true))

    let sentProof: ActionProof = .answered(try decodeAnswerResult("answer_request_for_owner_sent"))
    #expect(
        ChatDraftState.of(
            draft: draft, action: .succeeded(sentProof, steps: []), running: nil, lastTappedOption: "send",
            networkName: "WhatsApp")
            == .sending(.sent, isRunning: false))

}

@Test internal func completedAndAmbiguousAnswers() throws {
    let draft: ChatPage.Draft = try actionDraft()
    let skipProof: ActionProof = .answered(try skipAnswerResult())
    #expect(
        ChatDraftState.of(
            draft: draft, action: .succeeded(skipProof, steps: []), running: nil, lastTappedOption: "skip",
            networkName: "WhatsApp")
            == .settled)

    let editedProof: ActionProof = .answered(try decodeAnswerResult("answer_request_for_owner_edited"))
    #expect(
        ChatDraftState.of(
            draft: draft, action: .succeeded(editedProof, steps: []), running: nil, lastTappedOption: nil,
            networkName: "WhatsApp")
            == .settled)

    let leavesOpenProof: ActionProof = .answered(
        try decodeAnswerResult("answer_request_for_owner_not_found"))
    #expect(
        ChatDraftState.of(
            draft: draft, action: .succeeded(leavesOpenProof, steps: []), running: nil, lastTappedOption: nil,
            networkName: "WhatsApp")
            == .open(busyOption: nil, blockedOption: nil, failureLine: nil))

    let ambiguous: ActionFailure = .init(reason: "May have gone.", retry: .no, mayHaveHappened: true)
    #expect(
        ChatDraftState.of(
            draft: draft, action: .failed(ambiguous, steps: []), running: nil, lastTappedOption: nil,
            networkName: "WhatsApp")
            == .open(
                busyOption: nil, blockedOption: "send",
                failureLine: "May have gone. Check WhatsApp before sending again."))

    let transientSkip: ActionFailure = .init(reason: "Temporary error", retry: .allowed, mayHaveHappened: false)
    #expect(
        ChatDraftState.of(
            draft: draft, action: .failed(transientSkip, steps: []), running: nil, lastTappedOption: "skip",
            networkName: "WhatsApp")
            == .open(busyOption: nil, blockedOption: nil, failureLine: "Temporary error"))
}

@Test internal func handEditSubmissionIgnoresWhitespaceOnlyDifference() {
    let edit: DraftEdit = .init(
        ref: "dec_1", title: "Ben", matter: nil, kind: .byHand(original: ["See you at 8"]),
        cardVersion: "0123456789abcdef")
    let whitespaceOnly: DraftEditSubmission = .init(session: UUID(), edit: edit, words: ["  See you at 8  "])
    #expect(whitespaceOnly.isComplete)
    #expect(!whitespaceOnly.hasHandEditChanges)

    let realChange: DraftEditSubmission = .init(session: UUID(), edit: edit, words: ["See you at 9"])
    #expect(realChange.isComplete)
    #expect(realChange.hasHandEditChanges)

    let multiEdit: DraftEdit = .init(
        ref: "dec_2", title: "Ben", matter: nil, kind: .byHand(original: ["Hi", "See you at 8"]),
        cardVersion: "0123456789abcdef")
    let emptied: DraftEditSubmission = .init(
        session: UUID(), edit: multiEdit, words: ["   ", "See you at 8"])
    #expect(!emptied.isComplete)
}

@Test internal func draftReplyAskShowsOnlyWhenNoDraftAndNewestIsNotOwner() throws {
    let page: ChatPage = try JSONDecoder.wire.decode(
        ChatPage.self, from: Data(wireText("life/read_messaging_chat_page.json").utf8))
    let theirs: ChatMessage = try #require(page.messages.first { !$0.fromMe })
    let mineCandidate: ChatMessage? = page.messages.first(where: \.fromMe)
    let mine: ChatMessage = try #require(mineCandidate)

    #expect(
        DraftReplyAsk.chatRef(target: kBenPage, newest: theirs, hasLater: false, hasDraft: false, hasOutgoing: false)
            == kBen)
    #expect(
        DraftReplyAsk.chatRef(
            target: .person("person:ben"), newest: theirs, hasLater: false, hasDraft: false, hasOutgoing: false)
            == theirs.chat)
    #expect(
        DraftReplyAsk.chatRef(target: kBenPage, newest: mine, hasLater: false, hasDraft: false, hasOutgoing: false)
            == nil)
    #expect(
        DraftReplyAsk.chatRef(target: kBenPage, newest: nil, hasLater: false, hasDraft: false, hasOutgoing: false)
            == nil)
    #expect(
        DraftReplyAsk.chatRef(target: kBenPage, newest: theirs, hasLater: false, hasDraft: true, hasOutgoing: false)
            == nil)
    #expect(
        DraftReplyAsk.chatRef(target: kBenPage, newest: theirs, hasLater: true, hasDraft: false, hasOutgoing: false)
            == nil)
    #expect(
        DraftReplyAsk.chatRef(target: kBenPage, newest: theirs, hasLater: false, hasDraft: false, hasOutgoing: true)
            == nil)
}

@Test @MainActor internal func draftReplyAskSendsOrdinaryAskLifeWithMessagingScreenAndChatRef() async throws {
    let life: FakeLife = .init()
    let thread: LifeThread = .init(api: life)
    let id: UUID = try #require(thread.ask(DraftReplyAsk.words, screen: DraftReplyAsk.screen(for: kBen)))
    try await until { !life.askedRequests.withLock { $0 }.isEmpty }
    let sent: MainSessionRequest = try #require(life.askedRequests.withLock { $0.first })
    #expect(sent.words == "Draft a reply")
    #expect(sent.screen == MainSessionScreen(open: kBen.description, tab: "messaging"))
    #expect(sent.tap == nil)
    #expect(sent.matter == nil)
    #expect(thread.entries.contains { $0.id == id && $0.words == "Draft a reply" })
}

@Test @MainActor internal func answerDraftFencesDoubleTap() async throws {
    let calls: Mutex<Int> = .init(0)
    let gate: Held<ChatAnswerEnd> = .init()
    let sends: ChatSends = .init(
        now: { Date(timeIntervalSince1970: 0) }, newest: { _ in nil },
        answerSend: { _, _ in
            calls.withLock { $0 += 1 }
            return (try? await gate.wait()) ?? .outOfReach
        })
    let skipReq: AnswerRequest = .init(ref: "dec_a", options: ["skip"], cardVersion: "0123456789abcdef")
    let first: Task<ChatAnswerEnd, Never> = Task { await sends.answerDraft(.sendsNothing(skipReq), ref: "dec_a") }
    try await until { gate.waiting == 1 }
    #expect(sends.answeringDraft == "dec_a")
    #expect(sends.hasUnfinishedWork)

    let second: ChatAnswerEnd = await sends.answerDraft(.sendsNothing(skipReq), ref: "dec_a")
    #expect(second == .answered(ref: "dec_a", .anotherAnswerRunning))
    #expect(calls.withLock { $0 } == 1)

    gate.give(.success(.answered(ref: "dec_a", .idle)))
    _ = await first.value
    #expect(sends.answeringDraft == nil)
    #expect(!sends.hasUnfinishedWork)

}

@Test @MainActor internal func refreshAfterDraftAnswer() async throws {
    let life: FakeLife = .init()
    let hasDraft: Mutex<Bool> = .init(true)
    let downWithDraft: String = try wireText("life/read_messaging_chat_page_draft.json").replacingOccurrences(
        of: #""state": "unknown""#, with: #""state": "down""#)
    let downWithoutDraft: String = try wireText("life/read_messaging_chat_page.json").replacingOccurrences(
        of: #""state": "unknown""#, with: #""state": "down""#)
    life.paged = { _ in hasDraft.withLock { $0 } ? downWithDraft : downWithoutDraft }

    let store: MessagingStore = messaging(life)
    let isOut: Mutex<Bool> = .init(false)
    store.isOutOfReach = { isOut.withLock { $0 } }
    let answered: Mutex<[AnswerRequest]> = .init([])
    store.answer = { request in
        answered.withLock { $0.append(request) }
        hasDraft.withLock { $0 = false }
        return .idle
    }
    let edited: Mutex<[DraftEditSubmission]> = .init([])
    store.commitDraftEdit = { submission in
        edited.withLock { $0.append(submission) }
        return AnswerResult.EditedCard(ref: "dec_copy_2", cardVersion: "fedcba9876543210")
    }

    let page: ChatPageStore = store.page(kBenPage)
    await page.open()
    let delivered: ChatPage.Draft = try #require(page.read.value?.draft)

    let skip: AnswerRequest = .init(
        ref: delivered.requestForOwner, options: ["skip"], cardVersion: delivered.cardVersion)
    let skipEnd: ChatAnswerEnd = await store.answerSend(.sendsNothing(skip), in: kBenPage)
    #expect(skipEnd == .answered(ref: delivered.requestForOwner, .idle))
    #expect(page.read.value?.draft == nil)
    #expect(life.listAsks.withLock { $0.count } == 1)

    hasDraft.withLock { $0 = true }
    await page.open()
    let later: AnswerRequest = delivered.laterAnswer()
    let laterEnd: ChatAnswerEnd = await store.answerSend(.sendsNothing(later), in: kBenPage)
    #expect(laterEnd == .answered(ref: delivered.requestForOwner, .idle))
    #expect(later.cardVersion == nil)
    #expect(page.read.value?.draft == nil)

    let submission: DraftEditSubmission = .init(
        session: UUID(),
        edit: .init(
            ref: delivered.requestForOwner, title: "Ben", matter: delivered.matter,
            kind: .byHand(original: delivered.bubbles), cardVersion: delivered.cardVersion),
        words: ["Updated wording"])
    let editEnd: ChatAnswerEnd = await store.answerSend(.editOnly(submission), in: kBenPage)
    #expect(editEnd == .answered(ref: "dec_copy_2", .idle))
    #expect(edited.withLock { $0.count } == 1)
    #expect(answered.withLock { $0 } == [skip, later])

    isOut.withLock { $0 = true }
    #expect(await store.answerSend(.editOnly(submission), in: kBenPage) == .outOfReach)
}

@Test(arguments: [
    #"{"ref":"dec_1","kind":"agent question","changed":{"answer":"later","until":"2026-12-18"}}"#,
    #"{"ref":"dec_1","kind":"agent question","changed":{"answer":"later"}}"#,
    #"{"ref":"dec_1","kind":"later","changed":{"answer":"later","state":"open"}}"#,
    #"{"ref":"dec_1","kind":"agent question","changed":{"state":"open"}}"#,
])
internal func reopenedDraftAfterLaterOrUndo(_ json: String) throws {
    let result: AnswerResult = try JSONDecoder.wire.decode(AnswerResult.self, from: Data(json.utf8))
    var book: ActionBook<String> = .init()
    let began: Bool = book.begin(result.ref)
    let applied: Bool = book.apply(.succeeded(.answered(result)), to: result.ref, begunIn: 0)
    #expect(began && applied)
    let restored: ChatPage.Draft = try actionDraft()
    let retained: ActionState<ActionProof> = try #require(book[restored.requestForOwner])
    #expect(
        ChatDraftState.of(
            draft: restored, action: retained, running: nil, lastTappedOption: nil, networkName: "WhatsApp") == .open())
}
