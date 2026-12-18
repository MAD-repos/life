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

    /// Saved logins matching an open sign-in card (`POST /sign-in/matches`), bound to `life`. Never cached on disk.
    func signInMatches(_ request: SiteSignIn.MatchesRequest, for life: PairedLife) async throws
        -> SiteSignIn.MatchesAnswer
    {
        guard life.generation == parties.generation.current else { throw MCPError.notPaired }
        return try await api.signInMatches(request, for: life.target)
    }

    /// Sign in with one matched 1Password login (`POST /sign-in/1password`), bound to `life`.
    func signInWithOnePassword(_ request: SiteSignIn.OnePasswordSignIn, for life: PairedLife) async throws
        -> SiteSignIn.Answer
    {
        try await signInStep(for: life) { try await $0.signInWithOnePassword(request, for: life.target) }
    }

    /// Settings → Vault 1Password status (`GET /vault/1password`). Never in `read_settings`.
    func readOnePasswordStatus() async throws -> VaultOnePassword.Status {
        if let why = whyOutOfReach { throw MCPError.failed(why) }
        return try await api.readOnePasswordStatus()
    }

    /// Connects a 1Password service account token (`POST /vault/1password/connect`).
    func connectOnePassword(token: String) async throws -> VaultOnePassword.Status {
        if let why = whyOutOfReach { throw MCPError.failed(why) }
        return try await api.connectOnePassword(VaultOnePassword.Connect(token: token))
    }

    /// Disconnects 1Password (`POST /vault/1password/disconnect`).
    func disconnectOnePassword() async throws -> VaultOnePassword.Status {
        if let why = whyOutOfReach { throw MCPError.failed(why) }
        return try await api.disconnectOnePassword()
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
