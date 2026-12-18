@testable import LifeWire
import Foundation
import Testing
import Wire

/// An agent card to Mai Okafor: a chat draft unless `draft` says otherwise.
private func card(
    draft: String? = #"{"to":"Mai Okafor","text":"See you at 8"}"#,
    doneSeenBy: String? = nil,
    extraOptions: String = ""
) throws -> RequestForOwner {
    let options =
        #"[{"id":"send","label":"Send","outgoing":true},{"id":"dont","label":"I’ll handle it"},"#
        + #"{"id":"later","label":"Later","role":"later"},{"id":"done","label":"Done","ends":"step"},"#
        + #"{"id":"drop","label":"Drop","icon":"drop"},{"id":"no-reply","label":"No reply needed"}"#
        + (extraOptions.isEmpty ? "" : "," + extraOptions) + "]"
    let json =
        #"{"ref":"dec_1","cardVersion":"0000000000000000","group":"agent question","title":"Reply","question":"Send this?","asker":"agent_service","#
        + #""options":\#(options),"clips":[],"likelyPeople":[],"links":[]"#
        + (draft.map { #","draft":\#($0)"# } ?? "")
        + (doneSeenBy.map { #","doneSeenBy":"\#($0)""# } ?? "") + "}"
    return try JSONDecoder.wire.decode(RequestForOwner.self, from: Data(json.utf8))
}

// Case offline-send-never-queued: a card with a chat draft is never queued for draft edits; a mail draft's or a plain card's may be.
@Test func aChatDraftsAnswerIsNeverQueued() throws {
    #expect(SendTap.delivery(on: try card()) == .sendNow)
    let mail = #"{"to":"Mai Okafor","channel":"mail","from":"me@example.test","text":"Signed."}"#
    #expect(SendTap.delivery(on: try card(draft: mail)) == .queueIfOutOfReach)
    #expect(SendTap.delivery(on: try card(draft: nil)) == .queueIfOutOfReach)
    #expect(SendTap.delivery(on: nil) == .queueIfOutOfReach)
}

// SHARED-RULES §5 & §12: every outward action (chat send, mail send, sign-in, calendar add, external run, computer
// access check) is never queued and carries a plain "computer" reason; his word about himself queues.
@Test func outwardActionsAreNeverQueuedAndCarryComputerReasons() throws {
    let mail = #"{"to":"Mai Okafor","channel":"mail","from":"me@example.test","text":"Signed."}"#
    let extra =
        #"{"id":"signin","label":"Sign in","signsIn":true},"#
        + #"{"id":"cal","label":"Add to calendar","adds":true},"#
        + #"{"id":"run","label":"Run it","runs":true},"#
        + #"{"id":"access","label":"Show on my computer","looks":true},"#
        + #"{"id":"opaque-handoff","label":"Open elsewhere","role":"show-on-computer"}"#
    let chatCard = try card(extraOptions: extra)
    let mailCard = try card(draft: mail, extraOptions: extra)
    let accessCard = try card(draft: nil, doneSeenBy: "access", extraOptions: extra)

    // Both chat and mail sends are outward and never queued.
    let sendReq = AnswerRequest(ref: "dec_1", options: ["send"])
    #expect(SendTap.delivery(for: sendReq, on: chatCard) == .sendNow)
    #expect(SendTap.delivery(for: sendReq, on: mailCard) == .sendNow)
    let sendOption = try #require(mailCard.options.first { $0.id == "send" })
    #expect(SendTap.isOutwardAction(sendOption, on: mailCard))
    #expect(SendTap.outOfReachReason(for: sendOption, on: mailCard) == "Sending needs your computer.")

    // Sign-in, calendar add, external run, computer access check, and show-on-computer handoff are never queued.
    for (id, onCard, expectedReason) in [
        ("signin", chatCard, "Signing in needs your computer."),
        ("cal", chatCard, "Adding to Calendar needs your computer."),
        ("run", chatCard, "Running this needs your computer."),
        ("access", accessCard, "Checking this needs your computer."),
        ("opaque-handoff", chatCard, "Needs your computer to answer."),
    ] {
        let req = AnswerRequest(ref: "dec_1", options: [id])
        #expect(SendTap.delivery(for: req, on: onCard) == .sendNow)
        let option = try #require(onCard.options.first { $0.id == id })
        #expect(SendTap.isOutwardAction(option, on: onCard))
        #expect(SendTap.outOfReachReason(for: option, on: onCard) == expectedReason)
    }

    // His word about himself queues cleanly with no disabled reason.
    for id in ["done", "dont", "later", "drop", "no-reply"] {
        let req = AnswerRequest(ref: "dec_1", options: [id])
        #expect(SendTap.delivery(for: req, on: mailCard) == .queueIfOutOfReach)
        let option = try #require(mailCard.options.first { $0.id == id })
        #expect(!SendTap.isOutwardAction(option, on: mailCard))
        #expect(SendTap.outOfReachReason(for: option, on: mailCard) == nil)
    }
}
