import LifeTransport
import LifeUI
import LifeWire
import SwiftUI

/// A sign-in card's own form (his ruling D1 of 17 Dec 2026), under its answers once he taps Sign in: his account and
/// password (AutoFill fills both), then a one-use code if the site asks one. Both go to his Mac alone, which signs in on
/// the card's site and keeps nothing; the form forgets them the moment they are sent. What the site showed is the
/// form's last line; signed in, Life answers the card itself.
struct SignInForm: View {
    let requestForOwner: RequestForOwner
    let need: RequestForOwner.Need
    @Environment(LifeStore.self) private var life

    private enum Step: Equatable {
        case login, code
    }

    @State private var step = Step.login
    @State private var account = ""
    @State private var password = ""
    @State private var code = ""
    @State private var isBusy = false
    /// The site's or Life's last words: a refusal, a wrong password, a code asked.
    @State private var said: String?
    @State private var isSignedIn = false
    /// The Life the form was opened for: every step goes there or nowhere.
    @State private var paired: PairedLife?
    @FocusState private var focus: Step?

    private var site: String { need.signInSite ?? "the site" }

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
            if isSignedIn {
                Label("Signed in to \(site)", systemImage: "checkmark")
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
                Text("Your password goes only to \(site), through your Mac. Life won’t save it.")
                    .font(.line).foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .onAppear {
            account = need.signInAccount ?? ""
            paired = life.pairedLife
            focus = .login
        }
        .onDisappear { (password, code) = ("", "") }
    }

    @ViewBuilder private var login: some View {
        SignInField(prompt: "Email or username", text: $account, content: .username)
        SignInField(prompt: "Password", text: $password, content: .password, isSecret: true)
            .focused($focus, equals: .login)
            .onSubmit(signIn)
        Button(action: signIn) {
            if isBusy { Spinner(size: .small) } else { Text("Sign in") }
        }
        .buttonStyle(.pill(.filled, size: .compact))
        .disabled(isBusy || password.isEmpty || life.isOutOfReach)
        .accessibilityIdentifier(AID.signInSubmit(requestForOwner.ref))
    }

    @ViewBuilder private var codeStep: some View {
        Text("Enter the code \(site) sent you").font(.bodyStrong).foregroundStyle(Palette.fg)
        SignInField(prompt: "Verification code", text: $code, content: .oneTimeCode)
            .focused($focus, equals: .code)
            .onSubmit(verify)
        Button(action: verify) {
            if isBusy { Spinner(size: .small) } else { Text("Verify") }
        }
        .buttonStyle(.pill(.filled, size: .compact))
        .disabled(isBusy || code.isEmpty || life.isOutOfReach)
        .accessibilityIdentifier(AID.signInVerify(requestForOwner.ref))
    }

    private func signIn() {
        guard !isBusy, !password.isEmpty, let paired else { return }
        let typed = account.trimmingCharacters(in: .whitespacesAndNewlines)
        let form = SiteSignIn.Form(
            ref: requestForOwner.ref, cardVersion: requestForOwner.cardVersion,
            account: typed.isEmpty || typed == need.signInAccount ? nil : typed, password: password)
        password = ""
        run { try await life.signIn(form, for: paired) }
    }

    private func verify() {
        guard !isBusy, !code.isEmpty, let paired else { return }
        let sent = SiteSignIn.Code(ref: requestForOwner.ref, code: code.trimmingCharacters(in: .whitespaces))
        code = ""
        run { try await life.enterSignInCode(sent, for: paired) }
    }

    /// One step, then what the site showed: signed in, a code to enter, or its words for another try.
    private func run(_ call: @escaping () async throws -> SiteSignIn.Answer) {
        isBusy = true
        said = nil
        Task {
            defer { isBusy = false }
            do {
                let answer = try await call()
                switch answer.outcome {
                case .signedIn: isSignedIn = true
                case .codeNeeded:
                    (step, focus) = (.code, .code)
                case .failed, .unknown:
                    // A refused password or a page Life can't read: back to the login for another try.
                    (step, said, focus) = (.login, answer.why, .login)
                }
            } catch {
                said = MCPError.of(error).reason
            }
        }
    }
}
