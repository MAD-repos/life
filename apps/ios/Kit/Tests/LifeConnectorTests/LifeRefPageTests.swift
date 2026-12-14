@testable import LifeWire
import Testing

/// Case `chat-ref-in-answer-opens-page`: a `chat:` ref opens its chat page whatever its kind or a held ask, and from an
/// answer it opens full screen, never unfolding inline through `fetch`.
@Test func chatRefInAnswerOpensPage() {
    let ref = "chat:whatsapp|x"
    #expect(LifeRefPage(ref) == .chat)
    for kind in ["conversation", "message", "chat"] { #expect(LifeRefPage(ref, kind: kind) == .chat) }
    #expect(LifeRefPage(ref, hasHeldAsk: true) == .chat)
    #expect(LifeRefPage.opensFullScreenFromAnswer(ref, hasHeldAsk: false))
}

/// Case `msg-ref-keeps-evidence`: a `msg:` ref keeps opening evidence, inline from an answer; a person keeps a profile.
@Test func msgRefKeepsEvidence() {
    #expect(LifeRefPage("msg:whatsapp|x/1") == .evidence)
    #expect(!LifeRefPage.opensFullScreenFromAnswer("msg:whatsapp|x/1", hasHeldAsk: false))
    #expect(LifeRefPage("person:ben") == .profile)
}

/// Regression case `matter-link-beats-ending-check` (#2694): tapping a bare `life:matter_…` link or `kind=matter` deep
/// link still opens the matter page even when the thread's opening holds a check with the matter's id (ending or new
/// matter), while explicit `kind=requestForOwner` deep links, held person asks, chat links, and matter threads keep
/// their routes.
@Test internal func matterLinkOpensMatterEvenWithHeldEndingCheck() {
    let matter: String = "matter_aaaaaaaaaaaa"
    #expect(LifeRefPage.forLink(matter, hasHeldAsk: true) == .matter)
    #expect(LifeRefPage.forLink(matter, kind: "matter", hasHeldAsk: true) == .matter)
    #expect(LifeRefPage.forLink("obs_0123456789ab", kind: "matter", hasHeldAsk: true) == .matter)
    #expect(LifeRefPage.opensFullScreenFromAnswer(matter, hasHeldAsk: true))
    #expect(LifeRefPage.forLink(matter, kind: "requestForOwner", hasHeldAsk: true) == .ask)
    #expect(LifeRefPage.forLink(matter, kind: "requestForOwner", hasHeldAsk: false) == .ask)
    #expect(LifeRefPage.forLink("\(matter)/thread", kind: "matter", hasHeldAsk: false) == .evidence)
    #expect(LifeRefPage.forLink("person:inf_kit", hasHeldAsk: true) == .ask)
    #expect(LifeRefPage.forLink("chat:whatsapp|x", kind: "requestForOwner", hasHeldAsk: true) == .chat)
}
