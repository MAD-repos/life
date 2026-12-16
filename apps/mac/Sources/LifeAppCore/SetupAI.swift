import Foundation
import LifeAppWire
import LifeWire

/// Step 3, how Life thinks: his pick, the command it starts with and the flow's lines. Its state lives on `Setup`
/// (`Setup.swift`).
extension Setup {
    public var aiAnswer: String? { flows["ai"]?.done == true && !isCodexBusy ? "Continue" : nil }
    public var isAIRunning: Bool { flows["ai"]?.running == true }
    /// Whether the AI step should show Codex update, removal and model controls.
    public var showsCodexControls: Bool {
        (ai == .codexCLI || (ai == nil && configuredEngine == "codex")) && !isAIRunning
    }
    /// Whether a managed Codex update, removal or model operation is running.
    public var isCodexBusy: Bool { codexAction != nil }
    /// Existing `settings.updateChecks` switch, surfaced from `life app`.
    public var codexUpdateChecksEnabled: Bool { supervisor.info?.updateChecks ?? true }
    /// The Mac's own language, named in English: Life writes his memory in it.
    private var memoryLanguage: String? {
        let code = Locale.current.language.languageCode?.identifier
        return code.flatMap { Locale(identifier: "en").localizedString(forLanguageCode: $0) }
            ?? catalog?.languages.first { $0.code == "en" }?.name
    }

    /// He picked how Life thinks: the flow's lines, then the command it starts with. A tap while the flow runs changes
    /// nothing, since two commands would race for the same settings.
    public func pick(_ pick: AIPick) async {
        guard !isAIRunning, !isCodexBusy else { return }
        ai = pick
        needsAICommand = true
        if pick == .codexCLI {
            codexStatus = nil
            codexWhy = nil
            lastFailedCodexAction = nil
        }
        // Every pick can be cancelled: a sign-in left in a browser, or credits he won't add, never holds the cards.
        flows["ai"] = Flow(lines: aiLines(pick), cancellable: true)
        await runFlow("ai")
    }

    public var hasInvalidPhone: Bool { PhoneNumber.isInvalid(phone) }

    /// The command a pick runs, from what the helper says now: `ai` once Life runs, else `init` with his name,
    /// his email, optional phone and the Mac's language.
    public var aiCommand: [String]? {
        guard let ai else { return nil }
        if supervisor.info?.started == true { return ["ai", ai.rawValue] }
        guard let memoryLanguage else { return nil }
        let normalized = PhoneNumber.cleaned(phone)
        let phoneArgs = !normalized.isEmpty && !hasInvalidPhone ? ["--phone", normalized] : []
        return ["init", "--name", name, "--engine", ai.rawValue, "--language", memoryLanguage]
            + (email.trimmed.isEmpty ? [] : ["--email", email.trimmed])
            + phoneArgs
    }

    /// Step 3's lines, in the design's order: Claude found or installed and signed in, then OpenRouter's key, its credits
    /// and a first word with DeepSeek. A failed line stops the flow until its fix runs it again.
    private func aiLines(_ pick: AIPick) -> [FlowLine] {
        if pick == .codexCLI {
            return [
                FlowLine(
                    text: "Install and sign in to Codex", wait: "Checking Codex…",
                    why: "Codex couldn’t finish setup.", fix: "Try again"
                ) { [weak self, host] in
                    self?.reword("ai", at: 0, text: "Install and sign in to Codex", wait: "Checking Codex…")
                    let code: Int32 = await host.stream(["sign-in", "codex"]) { line in
                        if line == "installing" {
                            self?.reword("ai", at: 0, text: "Install and sign in to Codex", wait: "Installing Codex…")
                        } else if line == "signing-in" {
                            self?.reword(
                                "ai", at: 0, text: "Install and sign in to Codex", wait: "Waiting for sign-in…")
                        } else if line == "signing-in-again" {
                            // Life's memory keeps a Codex sign-in of its own, apart from his: one more page opens.
                            self?.reword(
                                "ai", at: 0, text: "Install and sign in to Codex",
                                wait: "One more sign-in, for Life’s memory…")
                        }
                    }
                    if Task.isCancelled { return .failed("Cancelled.") }
                    guard code == 0 else { return .failed(nil) }
                    await self?.loadCodexModels(quietOnEmpty: true)
                    return .done
                }
            ]
        }
        var lines: [FlowLine] = []
        if pick != .openrouter { lines += claudeLines() }
        if pick != .claude { lines += openRouterLines() }
        return lines
    }

    /// Claude Code, on this Mac or installed here, then his own sign-in: the helper's `sign-in` commands do both, so the
    /// app only reads their lines.
    private func claudeLines() -> [FlowLine] {
        [
            FlowLine(
                text: "Claude Code, found on this Mac", wait: "Checking…", why: "Claude Code didn't install.",
                fix: "Try again"
            ) { [weak self, host] in
                let code = await host.stream(["sign-in", "claude", "install"]) { line in
                    if line == "installing" {
                        self?.reword("ai", at: 0, text: "Install Claude Code", wait: "Installing…")
                    }
                }
                return code == 0 ? .done : .failed(nil)
            },
            FlowLine(
                text: "Sign in to Claude", wait: "Waiting for you to sign in…",
                why: "You didn't finish signing in to Claude.", fix: "Try again"
            ) { [weak self, host] in
                // Claude Code's own sign-in page, handed on by the helper: Life opens it, and again on his tap.
                let code = await host.stream(["sign-in", "claude"]) { line in
                    guard line.hasPrefix("open: "), let page = URL(string: String(line.dropFirst(6))) else { return }
                    self?.open(page, in: "ai")
                }
                if code == 0 { self?.host.activate() }
                return code == 0 ? .done : .failed(nil)
            },
        ]
    }

    /// OpenRouter's key and its $10 of credits, then the first word DeepSeek answers: the flow that makes a memory possible.
    private func openRouterLines() -> [FlowLine] {
        [
            FlowLine(
                text: "Sign in to OpenRouter, or make an account",
                wait: "Waiting for you to allow Life…",
                why: "You didn't allow Life on OpenRouter.", fix: "Try again"
            ) { [weak self] in
                guard let self else { return .failed(nil) }
                let code = await self.host.stream(["sign-in", "openrouter"]) { line in
                    guard line.hasPrefix("open: "), let page = URL(string: String(line.dropFirst(6))) else { return }
                    self.open(page, in: "ai")
                }
                guard code == 0 else { return .failed(nil) }
                // Back he comes, from the browser he allowed Life in.
                self.host.activate()
                await self.supervisor.restart()
                return .done
            },
            FlowLine(
                text: "Add $10 of credits to start", wait: "Waiting for your credits…",
                why: "No credits yet: the payment didn't go through.", fix: "Open the payment again"
            ) { [weak self] in
                guard let self else { return .failed(nil) }
                self.open(Setup.page("https://openrouter.ai/settings/credits"), in: "ai")
                // The balance decides, read every few seconds for ten minutes; Life comes back to the front once it's in.
                for _ in 0..<200 {
                    await self.supervisor.refresh()
                    if self.creditsDone {
                        self.host.activate()
                        return .done
                    }
                    do { try await self.host.sleep(.seconds(3)) } catch { return .failed(nil) }
                }
                return .failed(nil)
            },
            FlowLine(
                text: "A first word with DeepSeek", wait: "Asking…", why: "DeepSeek didn't answer yet.",
                fix: "Try again"
            ) { [weak self] in
                guard let self else { return .failed(nil) }
                for _ in 0..<40 {
                    await self.supervisor.refreshIntegrations()
                    if self.aiIntegration?.state == .working { return .done }
                    do { try await self.host.sleep(.seconds(3)) } catch { return .failed(nil) }
                }
                return .failed(nil)
            },
        ]
    }

    /// A page a line waits on, in his default browser; the flow keeps it for the link to his other browsers.
    private func open(_ page: URL, in flow: String) {
        flows[flow]?.opened = page
        host.open(page)
    }

    /// Whether OpenRouter's credits reached Life: the AI integration's own `credits` requirement is done.
    private var creditsDone: Bool {
        aiIntegration?.requirements.contains { $0.kind == "credits" && $0.done == true } == true
    }

    /// A line whose words depend on what it found (Claude Code, there or not) says so before it goes on.
    private func reword(_ key: String, at index: Int, text: String, wait: String) {
        guard let flow = flows[key], flow.lines.indices.contains(index) else { return }
        flow.lines[index].text = text
        flow.lines[index].wait = wait
    }

    internal func executeFlow(_ key: String, flow: Flow) async {
        // The AI's pick is a command of its own, run before the first line and again by that line's fix: what the helper says
        // now decides it, not what it said when he tapped.
        if key == "ai", needsAICommand, let command = aiCommand {
            let started: SetupHost.Ran = await host.run(command)
            // A cancel can't stop `init` once it runs: when it succeeded, "Try again" must not run it a second time.
            if started.code == 0 { needsAICommand = false }
            if Task.isCancelled {
                flow.why = "Cancelled."
                flow.running = false
                return
            }
            guard started.code == 0 else {
                flow.why = started.err.trimmed.isEmpty ? "Life couldn’t start on this Mac." : started.err.trimmed
                flow.running = false
                return
            }
            needsAICommand = false
            await supervisor.restart()
            await refresh()
        }
        while flow.at < flow.lines.count {
            if Task.isCancelled {
                flow.opened = nil
                flow.why = "Cancelled."
                flow.running = false
                return
            }
            let line: FlowLine = flow.lines[flow.at]
            let outcome: FlowLine.Outcome = await line.run()
            flow.opened = nil
            if Task.isCancelled {
                flow.why = "Cancelled."
                flow.running = false
                return
            }
            if case .failed(let why) = outcome {
                flow.why = why ?? line.why
                flow.running = false
                return
            }
            flow.at += 1
        }
        flow.running = false
    }

    /// Cancels an active managed Codex update, removal or model operation.
    public func cancelCodexAction() {
        codexTask?.cancel()
    }

    /// Loads available models from the managed Codex installation.
    public func loadCodexModels(quietOnEmpty: Bool = false) async {
        guard !isCodexBusy else { return }
        await runCodexAction(.loadingModels) { [weak self, host] in
            guard let self else { return }
            let answer: SetupHost.Ran = await host.run(["sign-in", "codex", "models"])
            if Task.isCancelled {
                failCodex(.loadingModels, why: "Cancelled.")
                return
            }
            if quietOnEmpty, answer.code == 0, answer.out.trimmed.isEmpty {
                codexModels = []
                lastFailedCodexAction = nil
                return
            }
            switch HelperRead.parse([String].self, code: answer.code, out: answer.out) {
            case .success(let models):
                codexModels = models
                if let current = selectedCodexModel, !models.contains(current) {
                    selectedCodexModel = nil
                }
                codexWhy = nil
                lastFailedCodexAction = nil
            case .failure:
                let reason: String = answer.err.trimmed
                failCodex(
                    .loadingModels,
                    why: reason.isEmpty ? "Couldn’t load supported Codex models." : reason
                )
            }
        }
    }

    /// Selects a supported Codex model via the CLI; preserves the prior pick on failure.
    public func selectCodexModel(_ model: String) async {
        guard !isCodexBusy, !model.trimmed.isEmpty else { return }
        let picked: String = model.trimmed
        await runCodexAction(.selectingModel(picked)) { [weak self, host] in
            guard let self else { return }
            let answer: SetupHost.Ran = await host.run(["sign-in", "codex", "model", picked])
            if Task.isCancelled {
                failCodex(.selectingModel(picked), why: "Cancelled.")
                return
            }
            guard answer.code == 0 else {
                let reason: String = answer.err.trimmed
                failCodex(
                    .selectingModel(picked),
                    why: reason.isEmpty ? "Couldn’t select \(picked)." : reason
                )
                return
            }
            selectedCodexModel = picked
            codexStatus = "Model set to \(picked)."
            codexWhy = nil
            lastFailedCodexAction = nil
        }
    }

    /// Updates the managed Codex installation and refreshes available models on success.
    public func updateCodex() async {
        guard !isCodexBusy else { return }
        var succeeded: Bool = false
        await runCodexAction(.updating) { [weak self, host] in
            guard let self else { return }
            var version: String = ""
            let code: Int32 = await host.stream(["sign-in", "codex", "update"]) { line in
                if line.hasPrefix("updated: ") {
                    version = String(line.dropFirst("updated: ".count)).trimmed
                }
            }
            if Task.isCancelled {
                failCodex(.updating, why: "Cancelled.")
                return
            }
            guard code == 0 else {
                failCodex(.updating, why: "Codex couldn’t update.")
                return
            }
            codexStatus = version.isEmpty ? "Codex is up to date." : "Updated Codex to \(version)."
            codexWhy = nil
            lastFailedCodexAction = nil
            succeeded = true
            await refresh()
        }
        if succeeded {
            await loadCodexModels(quietOnEmpty: true)
        }
    }

    /// Voice keeps its ChatGPT credentials separate from memory and agents.
    public func signInForVoice() async {
        guard showsCodexControls, !isCodexBusy else { return }
        await runCodexAction(.signingInForVoice) { [weak self, host] in
            guard let self else { return }
            let code: Int32 = await host.stream(["voice", "sign-in-chatgpt"]) { _ in () }
            guard !Task.isCancelled, code == 0 else {
                failCodex(
                    .signingInForVoice,
                    why: Task.isCancelled ? "Cancelled." : "Couldn’t sign in to ChatGPT for voice summaries."
                )
                return
            }
            codexStatus = "Signed in to ChatGPT for voice summaries."
            lastFailedCodexAction = nil
            await refresh()
        }
    }

    /// Removes managed Codex binaries while preserving login and pending work.
    public func removeCodex() async {
        guard !isCodexBusy else { return }
        await runCodexAction(.removing) { [weak self, host] in
            guard let self else { return }
            let code: Int32 = await host.stream(["sign-in", "codex", "remove"]) { _ in () }
            if Task.isCancelled {
                failCodex(.removing, why: "Cancelled.")
                return
            }
            guard code == 0 else {
                failCodex(.removing, why: "Codex couldn’t be removed.")
                return
            }
            codexModels = []
            selectedCodexModel = nil
            flows["ai"] = nil
            codexStatus = "Codex removed. Your sign-in and pending work were kept."
            codexWhy = nil
            lastFailedCodexAction = nil
            await refresh()
        }
    }

    /// Retries the most recent failed or cancelled managed Codex action.
    public func retryCodexAction() async {
        guard let action = lastFailedCodexAction else { return }
        switch action {
        case .signingInForVoice: await signInForVoice()
        case .updating: await updateCodex()
        case .removing: await removeCodex()
        case .loadingModels: await loadCodexModels()
        case .selectingModel(let model): await selectCodexModel(model)
        }
    }

    private func runCodexAction(_ action: CodexAction, work: @escaping @MainActor () async -> Void) async {
        codexAction = action
        codexWhy = nil
        if action != .loadingModels { codexStatus = nil }
        let task: Task<Void, Never> = Task { @MainActor in
            await work()
        }
        codexTask = task
        await task.value
        codexTask = nil
        codexAction = nil
    }

    private func failCodex(_ action: CodexAction, why: String) {
        codexWhy = why
        lastFailedCodexAction = action
    }
}
