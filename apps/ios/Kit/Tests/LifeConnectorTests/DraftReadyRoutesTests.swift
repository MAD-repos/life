@testable import LifeMessaging
@testable import LifeNavigation
@testable import LifeWire
import Foundation
import Testing
import UserNotifications
import Wire

/// An agent's card to Mai, Send, Don't send and Later, into her WhatsApp chat.
private func card(draft: String = #"{"to":"Mai Tran","channel":"whatsapp","text":"On my way"}"#) throws
    -> RequestForOwner
{
    let options =
        #"[{"id":"send","label":"Send","outgoing":true},{"id":"drop","label":"Don't send","plainNo":true},"#
        + #"{"id":"later","label":"Later","role":"later"}]"#
    let json =
        #"{"ref":"dec_1","cardVersion":"0000000000000000","pushId":"push_1","group":"agent question","title":"Reply","question":"Send this?","#
        + #""asker":"agent_service","options":\#(options),"clips":[],"likelyPeople":[],"links":[],"recommended":"send","#
        + #""networkIdentity":{"chat":"166@s.whatsapp.net","network":"WhatsApp"},"draft":\#(draft)}"#
    return try JSONDecoder.wire.decode(RequestForOwner.self, from: Data(json.utf8))
}

// Case `draft-ready-opens-chat`: a chat-draft card keeps only its digest and the pairing stamp; the tap lands on the
// chat page; a changed draft answers nothing.

@Test func aChatDraftCardKeepsOnlyItsDigest() throws {
    let note = OwnerRequestNotification.of(try card(), card: "{}")
    #expect(
        note.title == "Draft for Mai Tran is ready" && note.body == "On my way"
            && note.category == OwnerRequestNotification.sendCategory)
    #expect(Set(note.kept.keys) == [DraftReadyNotification.keptKey])
    #expect(note.kept.values.allSatisfy { !$0.contains("chat:") && !$0.contains("166@") && !$0.contains("Mai") })
    #expect(
        DraftReadyNotification.kept(in: note.kept)
            == .init(digest: DraftReadyNotification.digest(of: ["On my way"]), isSendable: true))
    // A mail, or a draft with files, is an ordinary card: kept whole, its draft drawn from it.
    let mail = try card(draft: #"{"to":"Mai Tran","channel":"mail","from":"me@example.test","text":"Signed."}"#)
    #expect(Set(OwnerRequestNotification.of(mail, card: "{}").kept.keys) == [OwnerRequestNotification.userInfoKey])
}

@Test func aChatDraftCardLandsOnItsChatPageAndAnOrdinaryCardOnItself() throws {
    let mai = ChatRef(source: "whatsapp", key: "166@s.whatsapp.net")
    #expect(NotifiedDraft.of(try card()) == .chat(.chat(mai), name: "Mai Tran"))
    let mail = try card(draft: #"{"to":"Mai Tran","channel":"mail","from":"me@example.test","text":"Signed."}"#)
    #expect(NotifiedDraft.of(mail) == .card)
}

@Test func aCardWhoseDraftChangedAnswersNothing() throws {
    let note = OwnerRequestNotification.of(try card(), card: "{}")
    #expect(DraftReadyNotification.refusal(of: try card(), in: note.kept) == nil)
    let redone = try card(draft: #"{"to":"Mai Tran","channel":"whatsapp","text":"On my way, 10 min"}"#)
    #expect(DraftReadyNotification.refusal(of: redone, in: note.kept) == "That draft changed. Open the chat")
    // An ordinary card kept whole has no digest to check.
    #expect(DraftReadyNotification.refusal(of: redone, in: [OwnerRequestNotification.userInfoKey: "{}"]) == nil)
}

@Test func aDraftReadyCardHasSendEditAndLater() {
    let kept = DraftReadyNotification.Kept(digest: "", isSendable: true)
    #expect(DraftReadyNotification.actions(kept).map(\.identifier) == ["send", "edit", "later"])
}
