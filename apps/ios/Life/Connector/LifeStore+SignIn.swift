import LifeTransport
import LifeWire
import Foundation

extension LifeStore {
    // MARK: Sign-in

    /// His card's sign-in form (`POST /sign-in`), to the Life it was opened for (`life`) and no other: what the site
    /// showed. Signed in, Life has answered the card itself: the cards are read again.
    func signIn(_ form: SiteSignIn.Form, for life: PairedLife) async throws -> SiteSignIn.Answer {
        guard life.generation == parties.generation.current else { throw MCPError.notPaired }
        let answer = try await api.signIn(form, for: life.target)
        if answer.outcome == .signedIn { await refreshItems() }
        return answer
    }

    /// The one-use code a sign-in waits on (`POST /sign-in/code`), to the same Life: what the site showed.
    func enterSignInCode(_ code: SiteSignIn.Code, for life: PairedLife) async throws -> SiteSignIn.Answer {
        guard life.generation == parties.generation.current else { throw MCPError.notPaired }
        let answer = try await api.enterSignInCode(code, for: life.target)
        if answer.outcome == .signedIn { await refreshItems() }
        return answer
    }
}
