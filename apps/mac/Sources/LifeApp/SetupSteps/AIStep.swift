import AppKit
import LifeAppCore
import LifeAppWire
import SwiftUI

/// Step 3, how Life thinks: cards that each say where his words go, then the lines that make the choice real.
struct AIStep: View {
    private static let codexPartIndex: Int = 4

    let setup: Setup

    var body: some View {
        SetupPage(setup: setup, answer: setup.aiAnswer, act: { setup.advance() }) {
            Part(at: 0) { Question("Which AI should Life think with?") }
            Part(at: 1) {
                Lead(
                    "Life sends it your words to understand them, on your own account. You can switch later by asking Life."
                )
            }
            Part(at: 2) { cards }
            if let flow = setup.flows["ai"] {
                Part(at: 3) {
                    Tile {
                        FlowLinesView(
                            flow: flow,
                            cancel: flow.cancellable ? { setup.cancelFlow("ai") } : nil
                        ) { runFlow() }
                    }
                }
            }
            if setup.showsCodexControls {
                Part(at: Self.codexPartIndex) { codexTile }
            }
            if setup.ai == .openrouter || setup.ai == .both {
                Part(at: 4) {
                    PrivacyLine(
                        "OpenRouter keeps no copy, and Life only uses providers that promise to keep nothing (zero data retention). Life caps your key at $20; change it on OpenRouter any time."
                    )
                }
            }
        }
    }

    /// The answers, dimmed and taking no tap while the flow starts the one already picked.
    private var cards: some View {
        let running = setup.isAIRunning || setup.isCodexBusy
        return VStack(spacing: Brand.Spacing.s) {
            ForEach(setup.catalog?.aiPicks ?? [], id: \.id) { card in
                OptionCard(
                    title: card.name, small: card.line, fig: card.fig.isEmpty ? nil : card.fig,
                    figSmall: card.figSmall, chosen: setup.ai?.rawValue == card.id
                ) {
                    guard let choice = AIPick(rawValue: card.id) else { return }
                    pick(choice)
                }
            }
        }
        .disabled(running)
        .opacity(running ? Brand.Opacity.running : Brand.Opacity.opaque)
    }

    private var codexTile: some View {
        Tile {
            codexBody
            codexFeedback
            PrivacyLine(
                setup.codexUpdateChecksEnabled
                    ? "Automatic update checks follow Settings."
                    : "Automatic update checks are off in Settings."
            )
        }
    }

    @ViewBuilder private var codexBody: some View {
        if let action = setup.codexAction {
            HStack(spacing: Brand.Spacing.row) {
                Spinner()
                Text(busyWords(for: action))
                    .font(Brand.sans(Brand.TextSize.line))
                    .foregroundStyle(Brand.muted)
                Spacer(minLength: Brand.Size.none)
                Chip(words: "Cancel", small: true) { setup.cancelCodexAction() }
            }
        } else {
            GroupHeading(words: "Available models")
            if setup.codexModels.isEmpty {
                Sentence("No available models loaded yet.")
            } else {
                WrapLayout(spacing: Brand.Spacing.s) {
                    ForEach(setup.codexModels, id: \.self) { model in
                        LanguagePill(language: model, on: setup.selectedCodexModel == model) {
                            selectCodexModel(model)
                        }
                    }
                }
            }
            HStack(spacing: Brand.Spacing.s) {
                Chip(words: "Update Codex", small: true) { updateCodex() }
                Chip(words: "Remove Codex", small: true) { removeCodex() }
                Chip(words: "Refresh models", small: true) { loadCodexModels() }
            }
            PrivacyLine("Voice summaries use a separate ChatGPT sign-in.")
            Chip(words: "Sign in for voice summaries", small: true) { signInForVoice() }
        }
    }

    @ViewBuilder private var codexFeedback: some View {
        if let status = setup.codexStatus {
            Text(status).font(Brand.sans(Brand.TextSize.line)).foregroundStyle(Brand.ok)
        }
        if let why = setup.codexWhy {
            HStack(spacing: Brand.Spacing.row) {
                Text(why).font(Brand.sans(Brand.TextSize.line)).foregroundStyle(Brand.flag)
                if setup.lastFailedCodexAction != nil {
                    Chip(words: "Try again", small: true) { retryCodexAction() }
                }
            }
        }
    }

    private func runFlow() { Task { await setup.runFlow("ai") } }
    private func pick(_ pick: AIPick) { Task { await setup.pick(pick) } }
    private func loadCodexModels() { Task { await setup.loadCodexModels() } }
    private func selectCodexModel(_ model: String) { Task { await setup.selectCodexModel(model) } }
    private func updateCodex() { Task { await setup.updateCodex() } }
    private func signInForVoice() { Task { await setup.signInForVoice() } }
    private func removeCodex() { Task { await setup.removeCodex() } }
    private func retryCodexAction() { Task { await setup.retryCodexAction() } }

    private func busyWords(for action: CodexAction) -> String {
        switch action {
        case .signingInForVoice: "Waiting for ChatGPT sign-in…"
        case .updating: "Updating Codex…"
        case .removing: "Removing Codex…"
        case .loadingModels: "Loading available models…"
        case .selectingModel: "Saving model…"
        }
    }
}
