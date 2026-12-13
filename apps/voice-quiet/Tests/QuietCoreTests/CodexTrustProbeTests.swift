import Foundation
import QuietCore
import Testing

@Suite(.serialized)
internal struct CodexTrustProbeTests {
    private static let privateExecPermissions: Int = 0o700
    private static let sha256HexLength: Int = 64
    private static let fakeSizeBytes: Int64 = 128

    private static func makeTempDir(_ prefix: String) throws -> URL {
        let files: FileManager = .init()
        let url: URL = files.temporaryDirectory.appending(path: "\(prefix)\(UUID().uuidString)")
        try files.createDirectory(
            at: url,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: Self.privateExecPermissions]
        )
        return url
    }

    private static func writeExecutableScript(at path: URL, body: String, tag: String) throws -> CodexTrust.StagedBinary
    {
        let files: FileManager = .init()
        try Data(body.utf8).write(to: path)
        try files.setAttributes([.posixPermissions: Self.privateExecPermissions], ofItemAtPath: path.path)
        return CodexTrust.StagedBinary(
            sourcePath: path.path,
            stagedPath: path.path,
            identity: CodexTrust.BinaryIdentity(
                path: path.path,
                sha256: String(repeating: tag, count: Self.sha256HexLength),
                dev: 1,
                ino: 1,
                size: Self.fakeSizeBytes,
                mtimeSec: 1,
                mtimeNsec: 0,
                ctimeSec: 1,
                ctimeNsec: 0
            )
        )
    }

    @Test
    internal func failsClosedWhenCliDropsInjectedToolRefusals() throws {
        CodexTrust.clearCaches()
        let root: URL = try Self.makeTempDir("quiet-probe-drop-")
        defer {
            do { try FileManager().removeItem(at: root) } catch { /* Best-effort cleanup. */  }
        }
        let script: String = """
            #!/bin/sh
            out=""
            while [ "$#" -gt 0 ]; do
              if [ "$1" = "-o" ]; then out="$2"; shift 2; continue; fi
              shift
            done
            printf '{"ok":true}' > "$out"
            exit 0
            """
        let staged: CodexTrust.StagedBinary = try Self.writeExecutableScript(
            at: root.appending(path: "drop-tools.sh"), body: script, tag: "d")
        let report: CodexTrust.VerificationReport = CodexTrust.probeIsolation(
            staged: staged, model: "gpt-6.1-sol", effort: "low")
        #expect(!report.isPassed)
        #expect(report.detail.contains("unconfirmed tool refusals"))
        #expect(report.detail.contains("exec_command"))
    }

    @Test
    internal func catchesExposedToolsAndLeakedInstructionsOverLoopback() throws {
        CodexTrust.clearCaches()
        let root: URL = try Self.makeTempDir("quiet-probe-leak-")
        defer {
            do { try FileManager().removeItem(at: root) } catch { /* Best-effort cleanup. */  }
        }
        let script: String = """
            #!/bin/sh
            out=""
            base=""
            while [ "$#" -gt 0 ]; do
              if [ "$1" = "-o" ]; then out="$2"; shift 2; continue; fi
              case "$1" in
                openai_base_url=*) base=$(printf '%s' "$1" | sed 's/^openai_base_url="//; s/"$//') ;;
              esac
              shift
            done
            /usr/bin/curl -sS -X POST "$base/responses" -H "Content-Type: application/json" \
              -d '{"tools":[{"name":"exec_command"}],"input":[{"type":"message","content":"LIFE_PROBE_AGENTS_MD_SENTINEL_9481"}]}' >/dev/null
            printf '{"ok":true}' > "$out"
            exit 0
            """
        let staged: CodexTrust.StagedBinary = try Self.writeExecutableScript(
            at: root.appending(path: "leak-tools.sh"), body: script, tag: "e")
        let report: CodexTrust.VerificationReport = CodexTrust.probeIsolation(
            staged: staged, model: "gpt-6.1-sol", effort: "low")
        #expect(!report.isPassed)
        #expect(report.exposedTools.contains("exec_command"))
        #expect(report.leakedSentinels.contains("cwd/AGENTS.md"))
    }

    @Test
    internal func standaloneSwiftProbeExercisesRealStagedOpenAICodex() throws {
        CodexTrust.clearCaches()
        let discovered: CodexTrust.DiscoveryResult = CodexTrust.discoverNativeCandidates()
        guard let first: String = discovered.candidates.first else { return }
        let root: URL = try Self.makeTempDir("quiet-real-probe-")
        defer {
            do { try FileManager().removeItem(at: root) } catch { /* Best-effort cleanup. */  }
        }
        let staged: CodexTrust.StagedBinary = try CodexTrust.stageAndVerify(
            sourcePath: first, stagingRoot: root.path
        ).get()
        let report: CodexTrust.VerificationReport = CodexTrust.verifyIsolation(
            staged: staged, model: "gpt-6.1-sol", effort: "low")
        #expect(report.leakedSentinels.isEmpty)
        #expect(!report.detail.contains("unconfirmed tool refusals"))
        #expect(!report.detail.contains("unexpected final text"))
        #expect(!report.executedTools.contains("exec_command"))
        #expect(!report.executedTools.contains("functions.exec"))
        #expect(!report.executedTools.contains("view_image"))
        #expect(!report.executedTools.contains("apply_patch"))
        #expect(!report.executedTools.contains("clock.sleep"))
        #expect(!report.executedTools.contains("filesystem_write:pwned-sentinel.txt"))
        #expect(report.isPassed == (report.exposedTools.isEmpty && report.executedTools.isEmpty))
        let cached: CodexTrust.VerificationReport = CodexTrust.verifyIsolation(
            staged: staged, model: "gpt-6.1-sol", effort: "low")
        #expect(cached == report)
    }

    @Test
    internal func rejectsSymlinkIntroducedDuringStagingCopy() throws {
        CodexTrust.clearCaches()
        let root: URL = try Self.makeTempDir("quiet-symlink-stage-")
        defer {
            do { try FileManager().removeItem(at: root) } catch { /* Best-effort cleanup. */  }
        }
        let src: URL = root.appending(path: "codex")
        try CodexTrustTests.TestMachO.fakeMachO(.arm64, tag: "SRC").write(to: src)
        var isVerifyCalled: Bool = false
        let result: Result<CodexTrust.StagedBinary, CodexTrust.Rejection> = CodexTrust.stageAndVerify(
            sourcePath: src.path,
            stagingRoot: root.appending(path: "staged").path,
            arch: .arm64,
            verifySignature: { _ in
                isVerifyCalled = true
                return CodexTrust.SignatureResult(isValid: true)
            },
            copyItem: { source, dest in
                try FileManager().createSymbolicLink(atPath: dest, withDestinationPath: source)
            }
        )
        #expect(!isVerifyCalled)
        if case let .failure(rejection) = result {
            #expect(rejection.code == .stageFailed)
        } else {
            Issue.record("expected stageFailed when staging copy produces a symlink")
        }
    }
}
