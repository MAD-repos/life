import Foundation

/// The subscription the summaries run on, and the helper's sign-in to it: ChatGPT through Codex, or Claude through
/// Claude Code. Shared by the helper (its calls and its `--setup-*` flags).
public enum Summaries {
    /// Resolution mode for selecting the Codex executable in the Mac voice helper.
    /// Production stays on `.bundledDefault` until M4; `.verifiedLocal` exercises `CodexTrust` end-to-end.
    public enum CodexCallMode: Sendable {
        /// Preserves existing bundled / PATH executable discovery (`Summaries.codexBinary()`).
        case bundledDefault
        /// Discovers, stages into a private 0700/0500 directory, verifies Apple OpenAI signature,
        /// and (for model calls) runs the standalone Swift loopback isolation probe.
        case verifiedLocal(stagingRoot: String? = nil)
    }

    /// Typed resolution outcome for Mac voice Codex calls and sign-in.
    public enum CodexCallResolution: Error, Equatable, Sendable {
        /// No Codex installation found.
        case missingCli(String)
        /// Executable ready to launch (staged path when verified).
        case ready(String)
        /// Staging into Life's private directory failed.
        case stageFailed(String)
        /// Binary failed standalone Swift zero-tool isolation verification for the requested model/config.
        case unsupportedCli(String)
        /// Binary failed native format, permissions, or Apple Developer ID signature verification.
        case untrustedCli(String)
    }

    static let folder = FileManager.default.homeDirectoryForCurrentUser
        .appending(path: "Library/Application Support/Life/voice-quiet")

    /// A dedicated ChatGPT login, with none of the owner's everyday rules or skills.
    public static let codexHome = folder.appending(path: "codex")

    /// `codex login` with `codexLoginEnvironment` signed the helper's own Codex login in.
    public static var codexSignedIn: Bool {
        FileManager.default.fileExists(atPath: codexHome.appending(path: "auth.json").path)
    }

    /// `codex login` in the browser, into the helper's own home: the subscription's login, never an API key's.
    public static let codexLogin = ["login"]
    public static var codexLoginEnvironment: [String: String] { ["CODEX_HOME": codexHome.path] }

    /// The login's home, the owner's only.
    public static func makeCodexHome() throws {
        try FileManager.default.createDirectory(
            at: codexHome, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    }

    /// The token `claude setup-token` printed, as pasted: one word, or nil.
    public static func claudeToken(_ pasted: String) -> String? {
        let token = pasted.trimmingCharacters(in: .whitespacesAndNewlines)
        return token.isEmpty || token.contains(where: \.isWhitespace) ? nil : token
    }

    /// The LaunchAgent's PATH is minimal, so the CLI is looked for where its installers put it.
    public static func claudeBinary() -> String? {
        [
            FileManager.default.homeDirectoryForCurrentUser.appending(path: ".local/bin/claude").path,
            "/opt/homebrew/bin/claude", "/usr/local/bin/claude",
        ].first(where: FileManager.default.isExecutableFile(atPath:))
    }

    private static func mapCodexFailure(_ rejections: [CodexTrust.Rejection]) -> CodexCallResolution {
        if let stageErr: CodexTrust.Rejection = rejections.first(where: { rej in rej.code == .stageFailed }) {
            return .stageFailed("Codex staging failed: \(stageErr.detail)")
        }
        let hasUntrusted: Bool = rejections.contains { rej in
            rej.code == .untrustedSignature || rej.code == .worldWritable || rej.code == .wrongArch
                || rej.code == .wrongFormat || rej.code == .wrapperUnresolved
        }
        if hasUntrusted {
            return .untrustedCli(
                "Found a Codex binary, but it failed OpenAI signature or native executable verification.")
        }
        return .missingCli("codex CLI not found")
    }

    private static func stageFirstTrustedCodex(
        stagingRoot: String?,
        discover: (() -> CodexTrust.DiscoveryResult)? = nil,
        stageCandidate: ((String, String?) -> Result<CodexTrust.StagedBinary, CodexTrust.Rejection>)? = nil
    ) -> Result<CodexTrust.StagedBinary, CodexCallResolution> {
        let discovery: CodexTrust.DiscoveryResult = discover?() ?? CodexTrust.discoverNativeCandidates()
        var rejections: [CodexTrust.Rejection] = discovery.rejections
        for candidate in discovery.candidates {
            let result: Result<CodexTrust.StagedBinary, CodexTrust.Rejection> =
                stageCandidate?(candidate, stagingRoot)
                ?? CodexTrust.stageAndVerify(sourcePath: candidate, stagingRoot: stagingRoot)
            switch result {
            case let .success(staged):
                return .success(staged)
            case let .failure(rejection):
                rejections.append(rejection)
            }
        }
        return .failure(mapCodexFailure(rejections))
    }

    /// Resolves the Codex executable for browser login (`--setup-codex`).
    public static func resolveCodexForLogin(
        mode: CodexCallMode = .bundledDefault,
        discover: (() -> CodexTrust.DiscoveryResult)? = nil,
        stageCandidate: ((String, String?) -> Result<CodexTrust.StagedBinary, CodexTrust.Rejection>)? = nil
    ) -> CodexCallResolution {
        switch mode {
        case .bundledDefault:
            if let binary: String = codexBinary() { return .ready(binary) }
            return .missingCli("codex CLI not found")
        case let .verifiedLocal(stagingRoot):
            switch stageFirstTrustedCodex(
                stagingRoot: stagingRoot, discover: discover, stageCandidate: stageCandidate)
            {
            case let .success(staged): return .ready(staged.stagedPath)
            case let .failure(resolution): return resolution
            }
        }
    }

    /// Resolves and verifies the Codex executable for a voice model call (D01, D02, D05).
    public static func resolveCodexForCall(
        model: String,
        effort: String?,
        mode: CodexCallMode = .bundledDefault,
        stage: ((String?) -> Result<CodexTrust.StagedBinary, CodexCallResolution>)? = nil,
        verify: ((CodexTrust.StagedBinary, String, String?) -> CodexTrust.VerificationReport)? = nil
    ) -> CodexCallResolution {
        switch mode {
        case .bundledDefault:
            if let binary: String = codexBinary() { return .ready(binary) }
            return .missingCli("codex CLI not found")
        case let .verifiedLocal(stagingRoot):
            let stageResult: Result<CodexTrust.StagedBinary, CodexCallResolution> =
                stage?(stagingRoot) ?? stageFirstTrustedCodex(stagingRoot: stagingRoot)
            switch stageResult {
            case let .failure(resolution):
                return resolution
            case let .success(staged):
                let report: CodexTrust.VerificationReport =
                    verify?(staged, model, effort)
                    ?? CodexTrust.verifyIsolation(staged: staged, model: model, effort: effort)
                if report.isPassed { return .ready(staged.stagedPath) }
                return .unsupportedCli("Codex CLI failed isolation verification for \(model): \(report.detail)")
            }
        }
    }

    /// `VOICE_CODEX` (Life.app's `codex`, `host/voice.ts`), else the native binary in the helper's own runtime (README), found
    /// by name so a new package layout still works, else the usual install places. The LaunchAgent has no Node, so
    /// npm's `codex` script won't do.
    public static func codexBinary() -> String? {
        let files = FileManager.default
        let home = files.homeDirectoryForCurrentUser
        let runtime = folder.appending(path: "codex-runtime/node_modules")
        let vendored = (files.enumerator(at: runtime, includingPropertiesForKeys: nil)?.allObjects as? [URL] ?? [])
            .filter { $0.lastPathComponent == "codex" && $0.path.contains("/vendor/") }.map(\.path)
        let candidates =
            [ProcessInfo.processInfo.environment["VOICE_CODEX"]].compactMap(\.self) + vendored + [
                home.appending(path: ".local/bin/codex").path, "/opt/homebrew/bin/codex", "/usr/local/bin/codex",
            ]
        return candidates.first(where: files.isExecutableFile(atPath:))
    }
}
