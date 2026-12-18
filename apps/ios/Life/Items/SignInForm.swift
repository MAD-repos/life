import LifeTransport
import LifeUI
import LifeWire
import SwiftUI

/// A sign-in card's own form (his ruling D1 of 17 Dec 2026) and saved 1Password matches (Vault 3a of 18 Dec 2026):
/// matching 1Password logins sit above the manual account and password fields (AutoFill fills both), then a one-use
/// code if the site asks one. Both go to his computer alone, which signs in on the card's site and keeps nothing; the
/// form forgets passwords and codes the moment they are sent and when it leaves the screen. The site's or 1Password's
/// words after a try show under it; signed in, Life answers the card itself.
struct SignInForm: View {
    let requestForOwner: RequestForOwner
    let need: RequestForOwner.Need
    var matches: [SiteSignIn.Match] = []
    var matchesError: String? = nil
    var isLoadingMatches = false
    var initialMatch: SiteSignIn.Match? = nil
    var onRefreshMatches: (() -> Void)? = nil
    @Environment(LifeStore.self) private var life

    private enum Step: Equatable {
        case login, code
    }

    @State private var step = Step.login
    @State private var account: String?
    @State private var password = ""
    @State private var code = ""
    @State private var isBusy = false
    @State private var busyMatchID: String?
    @State private var didRunInitialMatch = false
    /// The site's or Life's last words: a refusal, a wrong password, a code asked again.
    @State private var said: String?
    @State private var isSignedIn = false
    /// The Life the form was opened for: every step goes there or nowhere.
    @State private var paired: PairedLife?
    @FocusState private var focus: Step?

    private var site: String { need.signInSite ?? "the site" }
    private var accountText: Binding<String> {
        Binding(get: { account ?? need.signInAccount ?? "" }, set: { account = $0 })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
            if isSignedIn {
                HStack(spacing: Metrics.Spacing.xs) {
                    Glyph(.tick, size: 14).accessibilityHidden(true)
                    Text("Signed in to \(site)")
                }
                .font(.line).foregroundStyle(Palette.ok)
            } else {
                switch step {
                case .login: login
                case .code: codeStep
                }
                if let said {
                    Text(said).font(.line).foregroundStyle(Palette.flag)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier(AID.signInSaid(requestForOwner.ref))
                }
                Text("Your password goes only to \(site), through your computer. Life won’t save it.")
                    .font(.line).foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .onAppear {
            // Once: back from another tab (a code read elsewhere), what he typed and where he was stay.
            if paired == nil { paired = life.pairedLife }
            if let initialMatch, !didRunInitialMatch {
                didRunInitialMatch = true
                signInWithOnePassword(initialMatch)
            } else {
                focus = step
            }
        }
        .onDisappear { (password, code) = ("", "") }
    }

    @ViewBuilder private var login: some View {
        if !matches.isEmpty {
            VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
                ForEach(matches) { match in
                    Button {
                        signInWithOnePassword(match)
                    } label: {
                        HStack(spacing: Metrics.Spacing.s) {
                            if isBusy, busyMatchID == match.id {
                                Spinner(size: .small)
                            } else {
                                Text(match.buttonLabel)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }
                    .buttonStyle(.pill(.filled, size: .row))
                    .disabled(isBusy || life.isOutOfReach || paired == nil)
                    .accessibilityIdentifier(AID.signInMatch(requestForOwner.ref, match.itemId))
                }
            }
        }
        if let matchesError {
            HStack(spacing: Metrics.Spacing.s) {
                Text(matchesError)
                    .font(.line).foregroundStyle(Palette.flag)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if let onRefreshMatches {
                    Button(action: onRefreshMatches) {
                        if isLoadingMatches { Spinner(size: .small) } else { Text("Retry") }
                    }
                    .buttonStyle(.pill(.quiet, size: .compact))
                    .disabled(isLoadingMatches || isBusy || life.isOutOfReach)
                }
            }
        }
        SignInField(prompt: "Email or username", text: accountText, content: .username)
        SignInField(prompt: "Password", text: $password, content: .password, isSecret: true)
            .focused($focus, equals: .login)
            .onSubmit(signIn)
        Button(action: signIn) {
            if isBusy, busyMatchID == nil { Spinner(size: .small) } else { Text("Sign in") }
        }
        .buttonStyle(.pill(matches.isEmpty ? .filled : .quiet, size: .compact))
        .disabled(!canSignIn)
        .accessibilityIdentifier(AID.signInSubmit(requestForOwner.ref))
    }

    @ViewBuilder private var codeStep: some View {
        Text("Enter the code \(site) sent you").font(.bodyStrong).foregroundStyle(Palette.fg)
        SignInField(prompt: "Verification code", text: $code, content: .oneTimeCode)
            .focused($focus, equals: .code)
            .onSubmit(verify)
        HStack(spacing: Metrics.Spacing.s) {
            Button(action: verify) {
                if isBusy { Spinner(size: .small) } else { Text("Verify") }
            }
            .buttonStyle(.pill(.filled, size: .compact))
            .disabled(!canVerify)
            .accessibilityIdentifier(AID.signInVerify(requestForOwner.ref))
            Button("Start over") { back(said: nil) }
                .buttonStyle(.pill(.quiet, size: .compact))
                .disabled(isBusy)
        }
    }

    private var canSignIn: Bool { !isBusy && !password.isEmpty && !life.isOutOfReach && paired != nil }
    private var trimmedCode: String { code.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var canVerify: Bool { !isBusy && !trimmedCode.isEmpty && !life.isOutOfReach && paired != nil }

    private func signIn() {
        guard canSignIn, let paired else { return }
        let typed = accountText.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines)
        let form = SiteSignIn.Form(
            ref: requestForOwner.ref, cardVersion: requestForOwner.cardVersion,
            account: typed.isEmpty || typed == need.signInAccount ? nil : typed, password: password)
        password = ""
        busyMatchID = nil
        run(from: .login) { try await life.signIn(form, for: paired) }
    }

    private func signInWithOnePassword(_ match: SiteSignIn.Match) {
        guard !isBusy, !life.isOutOfReach, let paired else { return }
        password = ""
        busyMatchID = match.id
        let request = SiteSignIn.OnePasswordSignIn(
            ref: requestForOwner.ref, cardVersion: requestForOwner.cardVersion,
            vaultId: match.vaultId, itemId: match.itemId, itemVersion: match.itemVersion)
        run(from: .login) { try await life.signInWithOnePassword(request, for: paired) }
    }

    private func verify() {
        guard canVerify, let paired else { return }
        let sent = SiteSignIn.Code(ref: requestForOwner.ref, code: trimmedCode)
        code = ""
        busyMatchID = nil
        run(from: .code) { try await life.enterSignInCode(sent, for: paired) }
    }

    /// Back to the login for another try, with the words that say why.
    private func back(said words: String?) {
        (step, said, focus, code) = (.login, words, .login, "")
    }

    /// One step, then what the site showed: signed in, a code to enter (again, with the site's words), or back to the
    /// login with its words. A refusal on the code step (the browser closed, the card changed) starts over too: the
    /// Mac holds no sign-in for that code any more.
    private func run(from: Step, _ call: @escaping () async throws -> SiteSignIn.Answer) {
        isBusy = true
        said = nil
        let isOnePassword = busyMatchID != nil
        Task {
            defer {
                isBusy = false
                busyMatchID = nil
            }
            do {
                let answer = try await call()
                switch answer.outcome {
                case .signedIn: isSignedIn = true
                case .codeNeeded:
                    (step, focus) = (.code, .code)
                    if from == .code { said = answer.why }
                case .failed, .unknown: back(said: answer.why)
                }
            } catch {
                let why = MCPError.of(error)
                if from == .code, case .failed = why { back(said: why.reason) } else { said = why.reason }
                // A 1Password login refused (changed, moved, deleted, the token revoked): its list is read again, so
                // the next tap never resends what 1Password no longer holds.
                if isOnePassword { onRefreshMatches?() }
            }
        }
    }
}
