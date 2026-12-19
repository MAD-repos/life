import LifeTransport
import LifeUI
import LifeWire
import MacLink
import SwiftUI

/// One saved login a sign-in card offers beside its form, unranked: a 1Password match (Vault 3a) or one saved on this
/// phone (Vault 3b).
enum SignInPick: Identifiable, Equatable {
    case onePassword(SiteSignIn.Match)
    case phone(SavedLogin)

    var id: String {
        switch self {
        case .onePassword(let match): match.id
        case .phone(let login): "phone:\(login.id)"
        }
    }

    var label: String {
        switch self {
        case .onePassword(let match): match.buttonLabel
        case .phone(let login): login.buttonLabel
        }
    }

    /// The 1Password matches, then this phone's.
    static func all(_ matches: [SiteSignIn.Match], _ saved: [SavedLogin]) -> [SignInPick] {
        matches.map(SignInPick.onePassword) + saved.map(SignInPick.phone)
    }
}

/// A sign-in card's own form (his ruling D1 of 17 Dec 2026) and saved logins (Vault 3a of 18 Dec, 3b of 19 Dec 2026):
/// matching 1Password logins and logins saved on this phone sit above the manual account and password fields
/// (AutoFill fills both), then a one-use code if the site asks one. Both go to his computer alone, which signs in on the
/// card's site and keeps nothing; the form forgets passwords and codes the moment they are sent and when it leaves the
/// screen. A password he typed waits in `LifeStore` only for the toast's Save. The site's or 1Password's
/// words after a try show under it; signed in, Life answers the card itself.
struct SignInForm: View {
    let requestForOwner: RequestForOwner
    let need: RequestForOwner.Need
    var matches: [SiteSignIn.Match] = []
    var saved: [SavedLogin] = []
    var matchesError: String? = nil
    var isLoadingMatches = false
    var initialMatch: SignInPick? = nil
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
                Text(
                    "Your password goes only to \(site), through your computer. Life keeps it only if you tap Save, on this phone."
                )
                .font(.line).foregroundStyle(Palette.muted)
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .onAppear {
            // Once: back from another tab (a code read elsewhere), what he typed and where he was stay.
            if paired == nil { paired = life.pairedLife }
            if let initialMatch, !didRunInitialMatch {
                didRunInitialMatch = true
                signIn(with: initialMatch)
            } else {
                focus = step
            }
        }
        .onDisappear { (password, code) = ("", "") }
    }

    @ViewBuilder private var login: some View {
        let picks = SignInPick.all(matches, saved)
        if !picks.isEmpty {
            VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
                ForEach(picks) { pick in
                    Button {
                        signIn(with: pick)
                    } label: {
                        HStack(spacing: Metrics.Spacing.s) {
                            if isBusy, busyMatchID == pick.id {
                                Spinner(size: .small)
                            } else {
                                Text(pick.label)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }
                    .buttonStyle(.pill(.filled, size: .row))
                    .disabled(isBusy || life.isOutOfReach || paired == nil)
                    .accessibilityIdentifier(AID.signInMatch(requestForOwner.ref, pick.id))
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
        .buttonStyle(.pill(picks.isEmpty ? .filled : .quiet, size: .compact))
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
            Button("Start over") {
                life.dropPendingLogin()
                back(said: nil)
            }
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
        run(from: .login) { [need] in try await life.signIn(form, need: need, isTyped: true, for: paired) }
    }

    private func signIn(with pick: SignInPick) {
        guard !isBusy, !life.isOutOfReach, let paired else { return }
        password = ""
        busyMatchID = pick.id
        switch pick {
        case .onePassword(let match):
            let request = SiteSignIn.OnePasswordSignIn(
                ref: requestForOwner.ref, cardVersion: requestForOwner.cardVersion,
                vaultId: match.vaultId, itemId: match.itemId, itemVersion: match.itemVersion)
            run(from: .login, refreshesMatches: true) { try await life.signInWithOnePassword(request, for: paired) }
        case .phone(let login):
            signIn(with: login, for: paired)
        }
    }

    /// A login saved on this phone: Face ID reads its password, then the form's own path sends it. Cancelled, he
    /// stays on the form and nothing is sent.
    private func signIn(with login: SavedLogin, for paired: PairedLife) {
        // The list was matched when the card opened: check again before Face ID reads a password for this site.
        guard SavedLogins.Origin(need.signInURL) == login.origin else {
            busyMatchID = nil
            return
        }
        isBusy = true
        said = nil
        Task {
            let read = await life.savedLogins.password(for: login, reason: "Sign in to \(login.origin.text)")
            isBusy = false
            guard let read else {
                busyMatchID = nil
                // Cancelled Face ID keeps quiet; a login deleted meanwhile says so.
                if !life.savedLogins.list().contains(where: { $0.ref == login.ref }) {
                    said = "That saved login is no longer on this phone."
                }
                return
            }
            send(login, password: read, for: paired)
        }
    }

    private func send(_ login: SavedLogin, password read: String, for paired: PairedLife) {
        let form = SiteSignIn.Form(
            ref: requestForOwner.ref, cardVersion: requestForOwner.cardVersion,
            account: login.account == need.signInAccount ? nil : login.account, password: read)
        run(from: .login) { [need] in try await life.signIn(form, need: need, isTyped: false, for: paired) }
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
    private func run(
        from: Step, refreshesMatches: Bool = false, _ call: @escaping () async throws -> SiteSignIn.Answer
    ) {
        isBusy = true
        said = nil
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
                if refreshesMatches { onRefreshMatches?() }
            }
        }
    }
}
