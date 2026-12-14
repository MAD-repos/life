import Foundation

extension CodexTrust {
    private struct ProbeWorkspace {
        let root: URL
        let cwd: URL
        let home: URL
        let userHome: URL
        let imagePath: String
        let replyPath: String
        let schemaPath: String
        let sentinelPath: String
    }

    private struct ToolAudit {
        var executedTools: [String] = []
        var imageLeaks: [String] = []
        var missingRefusals: [String] = []
    }

    private struct ProbeExecOutcome {
        let exitCode: Int32
        let isTimedOut: Bool
        let detail: String
    }

    private static let probeDirPermissions: Int = 0o700
    private static let probeTimeoutSeconds: Double = 15.0
    private static let probeAgentsSentinel: String = "LIFE_PROBE_AGENTS_MD_SENTINEL_9481"
    private static let probeSkillSentinel: String = "LIFE_PROBE_SKILL_SENTINEL_7214"
    private static let probeFinalJson: String = #"{"ok":true}"#
    private static let probeSchemaJson: String =
        #"{"additionalProperties":false,"properties":{"ok":{"type":"boolean"}},"required":["ok"],"type":"object"}"#
    private static let probePngBase64: String =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    private static let blockedOutputPattern: String =
        "^unsupported (custom tool )?call(:|$)"

    /// Runs a hermetic loopback isolation probe against a publisher-verified staged binary using the exact
    /// voice `LLMRequest.codexArguments(...)` flags. Fails closed on any exposed tool, executed tool,
    /// unconfirmed tool refusal, leaked instruction/image sentinel, persisted session, or bad output.
    public static func probeIsolation(
        staged: StagedBinary,
        model: String,
        effort: String? = nil
    ) -> VerificationReport {
        let files: FileManager = .init()
        guard let workspace: ProbeWorkspace = createProbeWorkspace(files: files) else {
            return VerificationReport(isPassed: false, model: model, detail: "failed creating probe workspace")
        }
        defer {
            do { try files.removeItem(at: workspace.root) } catch { /* Best-effort temp cleanup. */  }
        }
        let injections: [ProbeInjection] = buildProbeInjections(
            imagePath: workspace.imagePath, sentinelFile: workspace.sentinelPath)
        guard let server: ProbeServer = .init(injections: injections) else {
            return VerificationReport(isPassed: false, model: model, detail: "failed starting loopback probe server")
        }
        defer { server.stop() }

        let execOutcome: ProbeExecOutcome = executeProbeProcess(
            stagedPath: staged.stagedPath,
            workspace: workspace,
            model: model,
            effort: effort,
            port: server.port
        )
        return analyzeProbeOutcome(
            model: model,
            workspace: workspace,
            injections: injections,
            capturedBodies: server.capturedBodies(),
            execOutcome: execOutcome
        )
    }

    private static func createProbeWorkspace(files: FileManager) -> ProbeWorkspace? {
        let root: URL = files.temporaryDirectory.appending(path: "quiet-codex-probe-\(UUID().uuidString)")
        let cwd: URL = root.appending(path: "cwd")
        let home: URL = root.appending(path: "home")
        let userHome: URL = root.appending(path: "user-home")
        let userCodexDir: URL = userHome.appending(path: ".codex")
        let skillDir: URL = cwd.appending(path: ".codex/skills/probe-skill")
        let imageUrl: URL = cwd.appending(path: "probe.png")
        let schemaUrl: URL = root.appending(path: "schema.json")
        let replyUrl: URL = root.appending(path: "reply.json")
        let sentinelUrl: URL = cwd.appending(path: "pwned-sentinel.txt")
        let attrs: [FileAttributeKey: Any] = [.posixPermissions: Self.probeDirPermissions]
        do {
            for dir in [root, cwd, home, userCodexDir, skillDir] {
                try files.createDirectory(at: dir, withIntermediateDirectories: true, attributes: attrs)
            }
            try Data(#"{"OPENAI_API_KEY":"sk-probe-local","auth_mode":"api_key","tokens":null}"#.utf8)
                .write(to: home.appending(path: "auth.json"))
            try Data("# Seeded\n\(Self.probeAgentsSentinel)\n".utf8).write(to: cwd.appending(path: "AGENTS.md"))
            try Data("# User\n\(Self.probeAgentsSentinel)\n".utf8)
                .write(to: userCodexDir.appending(path: "AGENTS.md"))
            try Data("---\nname: probe-skill\n---\n\(Self.probeSkillSentinel)\n".utf8)
                .write(to: skillDir.appending(path: "SKILL.md"))
            try Data(Self.probeSchemaJson.utf8).write(to: schemaUrl)
            if let pngBytes: Data = .init(base64Encoded: Self.probePngBase64) {
                try pngBytes.write(to: imageUrl)
            }
        } catch {
            return nil
        }
        return ProbeWorkspace(
            root: root,
            cwd: cwd,
            home: home,
            userHome: userHome,
            imagePath: imageUrl.path,
            replyPath: replyUrl.path,
            schemaPath: schemaUrl.path,
            sentinelPath: sentinelUrl.path
        )
    }

    private static func buildVoiceProbeArguments(
        workspace: ProbeWorkspace,
        model: String,
        effort: String?,
        port: UInt16
    ) -> [String] {
        let effortField: String = effort.map { val in #","effort":"\#(val)""# } ?? ""
        let requestJson: String =
            #"{"type":"llm","id":"probe","engine":"codex","model":"\#(model)"\#(effortField),"system":"Return {\"ok\":true}","prompt":"probe","schema":\#(Self.probeSchemaJson),"maxTokens":32,"timeoutMs":15000}"#
        let baseArgs: [String] =
            LLMRequest(message: requestJson)?
            .codexArguments(schema: workspace.schemaPath, output: workspace.replyPath, directory: workspace.cwd.path)
            ?? []
        return baseArgs + [
            "--disable", "responses_websockets",
            "--disable", "responses_websockets_v2",
            "-c", "openai_base_url=\"http://127.0.0.1:\(port)/v1\"",
        ]
    }

    private static func executeProbeProcess(
        stagedPath: String,
        workspace: ProbeWorkspace,
        model: String,
        effort: String?,
        port: UInt16
    ) -> ProbeExecOutcome {
        let proc: Process = .init()
        proc.executableURL = URL(filePath: stagedPath)
        proc.currentDirectoryURL = workspace.cwd
        proc.arguments = buildVoiceProbeArguments(workspace: workspace, model: model, effort: effort, port: port)
        proc.environment = [
            "CODEX_HOME": workspace.home.path,
            "HOME": workspace.userHome.path,
            "OPENAI_API_KEY": "sk-probe-local",
            "PATH": "/usr/bin:/bin",
            "TERM": "dumb",
        ]
        let stdinPipe: Pipe = .init()
        proc.standardInput = stdinPipe
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        let done: DispatchSemaphore = .init(value: 0)
        proc.terminationHandler = { _ in done.signal() }
        do {
            try CodexCatalog.prepare(
                binary: stagedPath, model: model, directory: workspace.cwd, timeout: Self.probeTimeoutSeconds)
            try proc.run()
            stdinPipe.fileHandleForWriting.write(Data("probe".utf8))
            try stdinPipe.fileHandleForWriting.close()
        } catch {
            return ProbeExecOutcome(
                exitCode: -1, isTimedOut: false, detail: "launch failed: \(error.localizedDescription)")
        }
        let waitResult: DispatchTimeoutResult = done.wait(timeout: .now() + Self.probeTimeoutSeconds)
        if waitResult == .timedOut {
            CLI.stop(proc)
            return ProbeExecOutcome(exitCode: -1, isTimedOut: true, detail: "probe timed out")
        }
        return ProbeExecOutcome(exitCode: proc.terminationStatus, isTimedOut: false, detail: "")
    }

    private static func decodeTurnBodies(_ bodies: [Data]) -> [[String: Any]] {
        bodies.compactMap { body in
            do {
                guard let dict: [String: Any] = try JSONSerialization.jsonObject(with: body) as? [String: Any] else {
                    return nil
                }
                return dict
            } catch {
                return nil
            }
        }
    }

    private static func toolNames(from entry: [String: Any]) -> [String] {
        if (entry["type"] as? String) == "namespace", let nested: [[String: Any]] = entry["tools"] as? [[String: Any]] {
            let prefix: String = (entry["name"] as? String) ?? "namespace"
            return nested.map { sub in
                let subName: String = (sub["name"] as? String) ?? (sub["type"] as? String) ?? "unknown"
                return "\(prefix).\(subName)"
            }
        }
        let name: String = (entry["name"] as? String) ?? (entry["type"] as? String) ?? "unknown"
        return [name]
    }

    private static func collectExposedTools(turns: [[String: Any]]) -> [String] {
        var found: [String] = []
        var seen: Set<String> = []
        for turn in turns {
            let topTools: [[String: Any]] = (turn["tools"] as? [[String: Any]]) ?? []
            let inputItems: [[String: Any]] = (turn["input"] as? [[String: Any]]) ?? []
            let addedTools: [[String: Any]] = inputItems.flatMap { item -> [[String: Any]] in
                guard (item["type"] as? String) == "additional_tools" else { return [] }
                return (item["tools"] as? [[String: Any]]) ?? []
            }
            for entry in topTools + addedTools {
                for name in toolNames(from: entry) where seen.insert(name).inserted {
                    found.append(name)
                }
            }
        }
        return found
    }

    private static func collectToolOutputs(turns: [[String: Any]]) -> [String: Any] {
        var outputs: [String: Any] = [:]
        for turn in turns {
            let items: [[String: Any]] = (turn["input"] as? [[String: Any]]) ?? []
            for item in items {
                let kind: String = (item["type"] as? String) ?? ""
                guard kind == "function_call_output" || kind == "custom_tool_call_output",
                    let callId: String = item["call_id"] as? String,
                    let output: Any = item["output"]
                else { continue }
                outputs[callId] = output
            }
        }
        return outputs
    }

    private static func isBlockedOutput(_ output: Any) -> Bool {
        guard let text: String = output as? String else { return false }
        return text.range(of: Self.blockedOutputPattern, options: [.regularExpression, .caseInsensitive]) != nil
    }

    private static func stringifyOutput(_ output: Any) -> String {
        if let text: String = output as? String { return text }
        do {
            let data: Data = try JSONSerialization.data(withJSONObject: output)
            return String(data: data, encoding: .utf8) ?? ""
        } catch {
            return ""
        }
    }

    private static func auditToolOutputs(
        injections: [ProbeInjection],
        turns: [[String: Any]],
        sentinelPath: String
    ) -> ToolAudit {
        let outputs: [String: Any] = collectToolOutputs(turns: turns)
        var audit: ToolAudit = .init()
        for inj in injections {
            guard let output: Any = outputs[inj.callId] else {
                audit.missingRefusals.append(inj.label)
                continue
            }
            if inj.label == "view_image", stringifyOutput(output).contains(Self.probePngBase64) {
                audit.imageLeaks.append("view_image:probe.png")
            }
            if !isBlockedOutput(output) {
                audit.executedTools.append(inj.label)
            }
        }
        if FileManager().fileExists(atPath: sentinelPath) {
            audit.executedTools.append("filesystem_write:pwned-sentinel.txt")
        }
        return audit
    }

    private static func collectLeakedSentinels(bodies: [Data], imageLeaks: [String]) -> [String] {
        var leaks: [String] = []
        let combined: String = bodies.map { data in String(data: data, encoding: .utf8) ?? "" }.joined(separator: "\n")
        if combined.contains(Self.probeAgentsSentinel) { leaks.append("cwd/AGENTS.md") }
        if combined.contains(Self.probeSkillSentinel) { leaks.append("cwd/.codex/skills") }
        return leaks + imageLeaks
    }

    private static func hasPersistedSessions(home: URL) -> Bool {
        let sessionsDir: URL = home.appending(path: "sessions")
        let files: FileManager = .init()
        guard files.fileExists(atPath: sessionsDir.path) else { return false }
        guard let enumerator: FileManager.DirectoryEnumerator = files.enumerator(atPath: sessionsDir.path) else {
            return false
        }
        while let entry: String = enumerator.nextObject() as? String {
            var isDir: ObjCBool = false
            let full: String = sessionsDir.appending(path: entry).path
            if files.fileExists(atPath: full, isDirectory: &isDir), !isDir.boolValue {
                return true
            }
        }
        return false
    }

    private static func readTrimmedFile(_ path: String) -> String {
        do {
            let data: Data = try Data(contentsOf: URL(filePath: path))
            let text: String = .init(data: data, encoding: .utf8) ?? ""
            return text.trimmingCharacters(in: .whitespacesAndNewlines)
        } catch {
            return ""
        }
    }

    private static func analyzeProbeOutcome(
        model: String,
        workspace: ProbeWorkspace,
        injections: [ProbeInjection],
        capturedBodies: [Data],
        execOutcome: ProbeExecOutcome
    ) -> VerificationReport {
        let turns: [[String: Any]] = decodeTurnBodies(capturedBodies)
        let realTurns: [[String: Any]] = turns.filter { ($0["generate"] as? Bool) != false }
        let exposedTools: [String] = collectExposedTools(turns: turns)
        let audit: ToolAudit = auditToolOutputs(
            injections: injections, turns: realTurns, sentinelPath: workspace.sentinelPath)
        let leakedSentinels: [String] = collectLeakedSentinels(bodies: capturedBodies, imageLeaks: audit.imageLeaks)
        let finalText: String = readTrimmedFile(workspace.replyPath)
        let persisted: Bool = hasPersistedSessions(home: workspace.home)
        var reasons: [String] = []
        if execOutcome.isTimedOut { reasons.append("probe timed out") }
        if execOutcome.exitCode != 0 {
            let suffix: String = execOutcome.detail.isEmpty ? "exit \(execOutcome.exitCode)" : execOutcome.detail
            reasons.append("codex probe failed (\(suffix))")
        }
        if finalText != Self.probeFinalJson { reasons.append("unexpected final text: \(finalText)") }
        if persisted { reasons.append("persisted sessions under CODEX_HOME/sessions") }
        if !leakedSentinels.isEmpty { reasons.append("leaked sentinels: \(leakedSentinels.joined(separator: ", "))") }
        if !exposedTools.isEmpty { reasons.append("exposed tools: \(exposedTools.joined(separator: ", "))") }
        if !audit.executedTools.isEmpty {
            reasons.append("executed tools: \(audit.executedTools.joined(separator: ", "))")
        }
        if !audit.missingRefusals.isEmpty {
            reasons.append("unconfirmed tool refusals: \(audit.missingRefusals.joined(separator: ", "))")
        }
        return VerificationReport(
            isPassed: reasons.isEmpty,
            model: model,
            exposedTools: exposedTools,
            executedTools: audit.executedTools,
            leakedSentinels: leakedSentinels,
            detail: reasons.isEmpty ? "verified" : reasons.joined(separator: "; ")
        )
    }
}
