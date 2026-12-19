import LifeTransport
import LifeUI
import LifeWire
import MacLink
import SwiftUI

/// Settings → Vault: the logins saved on this phone (slice 3b: site and account, swipe to delete, never a password), and
/// the advanced 1Password option (slice 3a). Shows 1Password CLI status on the paired Mac, lets the owner paste a read-only
/// service account token scoped to one vault (his ruling D4), or disconnect 1Password. The token field clears on
/// submit and whenever this view disappears; nothing is cached on the phone or exposed in `read_settings`.
struct VaultPage: View {
    @Environment(LifeStore.self) private var life

    @State private var status: VaultOnePassword.Status?
    @State private var token = ""
    @State private var isLoading = false
    @State private var isSaving = false
    @State private var failure: String?
    @State private var saved: [SavedLogin] = []

    private static let cliDocsURL = "https://developer.1password.com/docs/cli/get-started/"
    private static let serviceAccountDocsURL = "https://developer.1password.com/docs/service-accounts/get-started/"
    /// The service account guide, in order. A service account can never see the built-in Personal, Private or
    /// Employee vaults, so step 1 is the one most people miss.
    private static let connectSteps = [
        "Put the logins you want Life to use in a vault other than Personal or Private. 1Password never lets a service account see those.",
        "On 1password.com, open Developer, then Service Accounts, and create one with read access to that vault only.",
        "Copy the token it shows once, and paste it below.",
    ]

    var body: some View {
        SettingsScroll(spacing: Metrics.Spacing.l) {
            savedOnThisPhone
            VStack(alignment: .leading, spacing: Metrics.Spacing.m) {
                headerRow
                if let status {
                    content(for: status)
                } else if isLoading {
                    HStack(spacing: Metrics.Spacing.s) {
                        Spinner(size: .small)
                        Text("Checking 1Password on your computer")
                            .font(.line).foregroundStyle(Palette.muted)
                    }
                    .padding(.horizontal, Metrics.Spacing.l)
                    .padding(.bottom, Metrics.Spacing.m)
                } else {
                    Button("Try again", action: refreshTapped)
                        .buttonStyle(.pill(.quiet, size: .compact))
                        .padding(.horizontal, Metrics.Spacing.l)
                        .padding(.bottom, Metrics.Spacing.m)
                        .disabled(life.isOutOfReach)
                }
                if let failure {
                    Text(failure)
                        .font(.line)
                        .foregroundStyle(Palette.flag)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, Metrics.Spacing.l)
                        .padding(.bottom, Metrics.Spacing.m)
                }
            }
            .card()
        }
        .navigationTitle("Vault")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            saved = life.savedLogins.list()
            await refresh()
        }
        .onDisappear { token = "" }
    }

    /// Logins he saved from a sign-in card's toast, kept in this phone's Keychain behind Face ID.
    private var savedOnThisPhone: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.zero) {
            Row(
                title: "Saved on this phone",
                icon: "iphone",
                detail: saved.isEmpty
                    ? "None yet. Sign in on a card, then tap Save login."
                    : "Behind Face ID. Swipe a login to delete it."
            ) { EmptyView() }
            ForEach(saved) { login in
                Row(title: login.origin.text, detail: login.account) { EmptyView() }
                    .swipeActions {
                        Button("Delete", role: .destructive) { delete(login) }
                    }
                    .accessibilityAction(named: "Delete") { delete(login) }
            }
        }
        .card()
    }

    private func delete(_ login: SavedLogin) {
        life.savedLogins.delete(login)
        saved = life.savedLogins.list()
    }

    private var headerRow: some View {
        Row(
            title: "1Password (advanced)",
            icon: "key.horizontal",
            detail: headerDetail,
            state: isLoading || isSaving ? .saving : .known
        ) {
            if let status, status.connected {
                StateMark(glyph: .ok, word: "Connected")
            }
        }
    }

    private var headerDetail: String {
        guard let status else { return "For people who use the 1Password CLI" }
        if status.connected {
            let vault = status.vaultName ?? "1Password vault"
            if let version = status.opVersion {
                return "\(vault) · op \(version)"
            }
            return vault
        }
        if !status.opFound {
            return "1Password CLI (op) not installed on your computer"
        }
        if !status.opSupported {
            return status.opVersion.map { "1Password CLI \($0) is too old" }
                ?? "Couldn’t check the 1Password CLI on your computer"
        }
        return "Not connected"
    }

    @ViewBuilder private func content(for status: VaultOnePassword.Status) -> some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.m) {
            if status.connected {
                Text(
                    "Life reads only the vault you granted to this service account. Disconnecting deletes the token from your computer and closes any active 1Password sign-in."
                )
                .font(.line)
                .foregroundStyle(Palette.muted)
                .fixedSize(horizontal: false, vertical: true)
                Button(action: disconnect) {
                    if isSaving { Spinner(size: .small) } else { Text("Disconnect") }
                }
                .buttonStyle(.pill(.quiet, size: .compact))
                .disabled(isSaving || life.isOutOfReach)
                .accessibilityIdentifier(AID.vaultDisconnect)
            } else if !status.opFound {
                Text(
                    "Install the 1Password CLI (op 2.18 or later) on your computer with Homebrew (brew install --cask 1password-cli) or 1Password’s installer. One-time sign-in works without 1Password."
                )
                .font(.line)
                .foregroundStyle(Palette.muted)
                .fixedSize(horizontal: false, vertical: true)
                if let url = URL(string: Self.cliDocsURL) {
                    Link("Install 1Password CLI", destination: url)
                        .font(.line)
                        .foregroundStyle(Palette.ai)
                }
                Button("Check again", action: refreshTapped)
                    .buttonStyle(.pill(.quiet, size: .compact))
                    .disabled(isLoading || life.isOutOfReach)
            } else if !status.opSupported {
                Text(
                    "Update 1Password CLI (op) on your computer to 2.18 or later. One-time sign-in works without 1Password."
                )
                .font(.line)
                .foregroundStyle(Palette.muted)
                .fixedSize(horizontal: false, vertical: true)
                if let url = URL(string: Self.cliDocsURL) {
                    Link("Update 1Password CLI", destination: url)
                        .font(.line)
                        .foregroundStyle(Palette.ai)
                }
                Button("Check again", action: refreshTapped)
                    .buttonStyle(.pill(.quiet, size: .compact))
                    .disabled(isLoading || life.isOutOfReach)
            } else {
                ForEach(Array(Self.connectSteps.enumerated()), id: \.offset) { index, step in
                    Text("\(index + 1). \(step)")
                        .font(.line)
                        .foregroundStyle(Palette.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let url = URL(string: Self.serviceAccountDocsURL) {
                    Link("Create a service account", destination: url)
                        .font(.line)
                        .foregroundStyle(Palette.ai)
                }
                SecureField(
                    "Service account token",
                    text: $token,
                    prompt: Text("Service account token").foregroundStyle(Palette.muted)
                )
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .font(.body15)
                .foregroundStyle(Palette.fg)
                .tint(Palette.fg)
                .padding(.horizontal, Metrics.gutter)
                .frame(minHeight: Metrics.askDisc)
                .pillFill(Palette.tint)
                .onSubmit(connect)
                .accessibilityIdentifier(AID.vaultToken)
                Button(action: connect) {
                    if isSaving { Spinner(size: .small) } else { Text("Connect") }
                }
                .buttonStyle(.pill(.filled, size: .compact))
                .disabled(!canConnect)
                .accessibilityIdentifier(AID.vaultConnect)
            }
        }
        .padding(.horizontal, Metrics.Spacing.l)
        .padding(.bottom, Metrics.Spacing.l)
    }

    private var trimmedToken: String { token.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var canConnect: Bool { !isSaving && !trimmedToken.isEmpty && !life.isOutOfReach }

    private func refreshTapped() {
        Task { await refresh() }
    }

    private func refresh() async {
        isLoading = true
        failure = nil
        defer { isLoading = false }
        do {
            status = try await life.readOnePasswordStatus()
        } catch {
            let reason = MCPError.of(error)
            if reason != .cancelled { failure = reason.reason }
        }
    }

    private func connect() {
        guard canConnect else { return }
        let submitted = trimmedToken
        token = ""
        isSaving = true
        failure = nil
        Task {
            defer { isSaving = false }
            do {
                status = try await life.connectOnePassword(token: submitted)
            } catch {
                failure = MCPError.of(error).reason
            }
        }
    }

    private func disconnect() {
        guard !isSaving, !life.isOutOfReach else { return }
        token = ""
        isSaving = true
        failure = nil
        Task {
            defer { isSaving = false }
            do {
                status = try await life.disconnectOnePassword()
            } catch {
                failure = MCPError.of(error).reason
            }
        }
    }
}
