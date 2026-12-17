import LifeTransport
import LifeWire
import Foundation
import UIKit

extension LifeStore {
    // MARK: Sign-in

    /// His card's sign-in form (`POST /sign-in`), to the Life it was opened for (`life`) and no other: what the site
    /// showed. Signed in, Life has answered the card itself: the cards are read again.
    func signIn(_ form: SiteSignIn.Form, for life: PairedLife) async throws -> SiteSignIn.Answer {
        try await signInStep(for: life) { try await $0.signIn(form, for: life.target) }
    }

    /// The one-use code a sign-in waits on (`POST /sign-in/code`), to the same Life: what the site showed.
    func enterSignInCode(_ code: SiteSignIn.Code, for life: PairedLife) async throws -> SiteSignIn.Answer {
        try await signInStep(for: life) { try await $0.enterSignInCode(code, for: life.target) }
    }

    /// One step, kept running while he leaves the app (to read a code elsewhere), refused once another pairing began.
    private func signInStep(
        for life: PairedLife, _ call: (any LifeAPI) async throws -> SiteSignIn.Answer
    ) async throws -> SiteSignIn.Answer {
        guard life.generation == parties.generation.current else { throw MCPError.notPaired }
        let awake = Awake()
        awake.id = UIApplication.shared.beginBackgroundTask(withName: "sign-in") { awake.end() }
        defer { awake.end() }
        let answer = try await call(api)
        if answer.outcome == .signedIn { await refreshItems() }
        return answer
    }
}
