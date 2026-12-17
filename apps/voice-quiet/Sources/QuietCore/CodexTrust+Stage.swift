import CryptoKit
import Darwin
import Foundation
import Security
import Synchronization

extension CodexTrust {
    private struct TempCopySpec {
        let realSource: String
        let stagingRoot: String
        let tmpDir: String
        let tmpPath: String
    }

    private static let hashChunkBytes: Int = 1_048_576
    private static let configDigestPrefixBytes: Int = 8
    private static let privateDirPermissions: Int = 0o700
    private static let readOnlyExecPermissions: Int = 0o500

    private static func isWorldWritable(_ path: String) -> Bool {
        var fileStat: stat = .init()
        guard lstat(path, &fileStat) == 0 else { return true }
        return (fileStat.st_mode & S_IWOTH) != 0
    }

    private static func sha256Hex(at path: String) -> String? {
        if let mapped: Data = try? Data(contentsOf: URL(filePath: path), options: .mappedIfSafe) {
            return SHA256.hash(data: mapped).map { byte in String(format: "%02x", byte) }.joined()
        }
        guard let handle: FileHandle = .init(forReadingAtPath: path) else { return nil }
        defer {
            do { try handle.close() } catch { /* Best-effort close on read handle. */  }
        }
        var hasher: SHA256 = .init()
        do {
            while let chunk: Data = try handle.read(upToCount: Self.hashChunkBytes), !chunk.isEmpty {
                hasher.update(data: chunk)
            }
        } catch {
            return nil
        }
        return hasher.finalize().map { byte in String(format: "%02x", byte) }.joined()
    }

    private static func isRegularFileNoFollow(_ path: String) -> Bool {
        var fileStat: stat = .init()
        return lstat(path, &fileStat) == 0 && (fileStat.st_mode & S_IFMT) == S_IFREG
    }

    private static func identityOf(path: String) -> BinaryIdentity? {
        var fileStat: stat = .init()
        guard lstat(path, &fileStat) == 0, (fileStat.st_mode & S_IFMT) == S_IFREG else { return nil }
        guard let digest: String = sha256Hex(at: path) else { return nil }
        return BinaryIdentity(
            path: path,
            sha256: digest,
            dev: UInt64(fileStat.st_dev),
            ino: UInt64(fileStat.st_ino),
            size: fileStat.st_size,
            mtimeSec: fileStat.st_mtimespec.tv_sec,
            mtimeNsec: fileStat.st_mtimespec.tv_nsec,
            ctimeSec: fileStat.st_ctimespec.tv_sec,
            ctimeNsec: fileStat.st_ctimespec.tv_nsec
        )
    }

    /// Verifies Apple-anchored OpenAI Developer ID signature directly via Security.framework.
    public static func verifyAppleSignature(at path: String) -> SignatureResult {
        var staticCode: SecStaticCode?
        let createStatus: OSStatus = SecStaticCodeCreateWithPath(URL(filePath: path) as CFURL, [], &staticCode)
        guard createStatus == errSecSuccess, let code: SecStaticCode = staticCode else {
            return SignatureResult(isValid: false, detail: "SecStaticCodeCreateWithPath failed (\(createStatus))")
        }
        var requirement: SecRequirement?
        let reqStatus: OSStatus = SecRequirementCreateWithString(appleRequirement as CFString, [], &requirement)
        guard reqStatus == errSecSuccess, let req: SecRequirement = requirement else {
            return SignatureResult(isValid: false, detail: "SecRequirementCreateWithString failed (\(reqStatus))")
        }
        let flags: SecCSFlags = .init(rawValue: kSecCSCheckAllArchitectures | kSecCSStrictValidate)
        var cfError: Unmanaged<CFError>?
        let status: OSStatus = SecStaticCodeCheckValidityWithErrors(code, flags, req, &cfError)
        if status == errSecSuccess {
            return SignatureResult(isValid: true)
        }
        let detail: String =
            (cfError?.takeRetainedValue() as (any Error)?)?.localizedDescription
            ?? "OSStatus \(status)"
        return SignatureResult(isValid: false, detail: detail)
    }

    private static func validateSourcePath(
        _ sourcePath: String,
        arch: Architecture
    ) -> Result<String, Rejection> {
        guard let realPtr: UnsafeMutablePointer<CChar> = realpath(sourcePath, nil) else {
            return .failure(Rejection(candidate: sourcePath, code: .missing, detail: "unreadable path"))
        }
        defer { free(realPtr) }
        let realSource: String = .init(cString: realPtr)
        var fileStat: stat = .init()
        guard stat(realSource, &fileStat) == 0, (fileStat.st_mode & S_IFMT) == S_IFREG else {
            return .failure(Rejection(candidate: realSource, code: .wrongFormat, detail: "not a regular file"))
        }
        let parent: String = URL(filePath: realSource).deletingLastPathComponent().path
        if isWorldWritable(realSource) || isWorldWritable(parent) {
            return .failure(
                Rejection(candidate: realSource, code: .worldWritable, detail: "world-writable file or parent"))
        }
        if let err: Rejection = checkMachO(at: realSource, arch: arch) { return .failure(err) }
        return .success(realSource)
    }

    private static func copyIntoPrivateTemp(
        spec: TempCopySpec,
        files: FileManager,
        copyItem: ((String, String) throws -> Void)?
    ) -> Rejection? {
        do {
            try files.createDirectory(
                atPath: spec.stagingRoot,
                withIntermediateDirectories: true,
                attributes: [.posixPermissions: Self.privateDirPermissions]
            )
            try files.createDirectory(
                atPath: spec.tmpDir,
                withIntermediateDirectories: true,
                attributes: [.posixPermissions: Self.privateDirPermissions]
            )
            if let copyItem {
                try copyItem(spec.realSource, spec.tmpPath)
            } else {
                try files.copyItem(atPath: spec.realSource, toPath: spec.tmpPath)
            }
            guard isRegularFileNoFollow(spec.tmpPath) else {
                return Rejection(
                    candidate: spec.realSource, code: .stageFailed, detail: "staged temp copy is not a regular file")
            }
            try files.setAttributes([.posixPermissions: Self.readOnlyExecPermissions], ofItemAtPath: spec.tmpPath)
            return nil
        } catch {
            return Rejection(candidate: spec.realSource, code: .stageFailed, detail: error.localizedDescription)
        }
    }

    private static func publishVerifiedTemp(
        realSource: String,
        tmpPath: String,
        tmpSha256: String,
        finalPath: String,
        files: FileManager
    ) -> Result<BinaryIdentity, Rejection> {
        let finalDir: String = URL(filePath: finalPath).deletingLastPathComponent().path
        do {
            try files.createDirectory(
                atPath: finalDir,
                withIntermediateDirectories: true,
                attributes: [.posixPermissions: Self.privateDirPermissions]
            )
            if files.fileExists(atPath: finalPath) {
                do {
                    try files.setAttributes([.posixPermissions: Self.privateDirPermissions], ofItemAtPath: finalPath)
                } catch {
                    // Best-effort permission relaxation before overwrite.
                }
                try files.removeItem(atPath: finalPath)
            }
            try files.moveItem(atPath: tmpPath, toPath: finalPath)
            guard isRegularFileNoFollow(finalPath) else {
                return .failure(
                    Rejection(candidate: realSource, code: .stageFailed, detail: "published file is not a regular file")
                )
            }
            try files.setAttributes([.posixPermissions: Self.readOnlyExecPermissions], ofItemAtPath: finalPath)
        } catch {
            return .failure(
                Rejection(candidate: realSource, code: .stageFailed, detail: error.localizedDescription))
        }
        guard let finalId: BinaryIdentity = identityOf(path: finalPath), finalId.sha256 == tmpSha256 else {
            return .failure(
                Rejection(candidate: realSource, code: .stageFailed, detail: "staged digest changed after publish"))
        }
        return .success(finalId)
    }

    private static func verifyAndPublishTemp(
        spec: TempCopySpec,
        tmpSha256: String,
        files: FileManager,
        verifySignature: (String) -> SignatureResult
    ) -> Result<StagedBinary, Rejection> {
        let cacheKey: String = "\(spec.stagingRoot):\(tmpSha256)"
        let finalDir: String = URL(filePath: spec.stagingRoot).appending(path: tmpSha256).path
        let finalPath: String = URL(filePath: finalDir).appending(path: "codex").path
        let cached: StagedBinary? = cache.withLock { state in state.publisher[cacheKey] }
        if let cached, cached.stagedPath == finalPath,
            let live: BinaryIdentity = identityOf(path: finalPath), live == cached.identity
        {
            return .success(StagedBinary(sourcePath: spec.realSource, stagedPath: finalPath, identity: live))
        }
        cache.withLock { state in state.publisher[cacheKey] = nil }
        let sig: SignatureResult = verifySignature(spec.tmpPath)
        guard sig.isValid else {
            return .failure(Rejection(candidate: spec.realSource, code: .untrustedSignature, detail: sig.detail))
        }
        return publishVerifiedTemp(
            realSource: spec.realSource,
            tmpPath: spec.tmpPath,
            tmpSha256: tmpSha256,
            finalPath: finalPath,
            files: files
        ).map { finalId in
            let staged: StagedBinary = .init(sourcePath: spec.realSource, stagedPath: finalPath, identity: finalId)
            cache.withLock { state in state.publisher[cacheKey] = staged }
            return staged
        }
    }

    /// Clones/copies `sourcePath` into a private 0700 staging directory (`0500` executable), verifies
    /// format, optional expected SHA-256 digest, and Apple publisher signature ON THE STAGED FILE, and caches
    /// publisher trust by (sha256 + inode).
    public static func stageAndVerify(
        sourcePath: String,
        stagingRoot: String? = nil,
        expectedSha256: String? = nil,
        arch: Architecture = .current,
        verifySignature: (String) -> SignatureResult = verifyAppleSignature,
        copyItem: ((String, String) throws -> Void)? = nil
    ) -> Result<StagedBinary, Rejection> {
        let files: FileManager = .init()
        let resolvedRoot: String = stagingRoot ?? Summaries.folder.appending(path: "codex-verified").path
        let realSource: String
        switch validateSourcePath(sourcePath, arch: arch) {
        case let .success(path): realSource = path
        case let .failure(err): return .failure(err)
        }
        let tmpDir: String = URL(filePath: resolvedRoot)
            .appending(path: ".tmp-\(ProcessInfo.processInfo.processIdentifier)-\(UUID().uuidString)").path
        let tmpPath: String = URL(filePath: tmpDir).appending(path: "codex").path
        defer {
            do { try files.removeItem(atPath: tmpDir) } catch { /* Best-effort temp cleanup. */  }
        }
        let copySpec: TempCopySpec = .init(
            realSource: realSource, stagingRoot: resolvedRoot, tmpDir: tmpDir, tmpPath: tmpPath)
        if let err: Rejection = copyIntoPrivateTemp(spec: copySpec, files: files, copyItem: copyItem) {
            return .failure(err)
        }
        if let err: Rejection = checkMachO(at: tmpPath, arch: arch) { return .failure(err) }
        guard let tmpId: BinaryIdentity = identityOf(path: tmpPath) else {
            return .failure(Rejection(candidate: realSource, code: .stageFailed, detail: "failed hashing staged file"))
        }
        if let expectedSha256, tmpId.sha256 != expectedSha256 {
            return .failure(
                Rejection(
                    candidate: realSource,
                    code: .digestMismatch,
                    detail: "expected \(expectedSha256), got \(tmpId.sha256)"
                )
            )
        }
        return verifyAndPublishTemp(
            spec: copySpec, tmpSha256: tmpId.sha256, files: files, verifySignature: verifySignature)
    }

    /// Computes a stable digest of the effective voice Codex request flags (effort + hardened feature set).
    public static func voiceConfigDigest(effort: String?) -> String {
        let effortField: String = effort.map { value in #","effort":"\#(value)""# } ?? ""
        let json: String =
            #"{"type":"llm","id":"probe","engine":"codex","model":"__model__"\#(effortField),"system":"__sys__","prompt":"","schema":{},"maxTokens":1,"timeoutMs":1000}"#
        let args: [String] =
            LLMRequest(message: json)?
            .codexArguments(schema: "__schema__", output: "__out__", directory: "__dir__") ?? []
        let digest: SHA256.Digest = SHA256.hash(data: Data(args.joined(separator: "\0").utf8))
        return digest.prefix(Self.configDigestPrefixBytes).map { byte in String(format: "%02x", byte) }.joined()
    }

    private static func isTransientProbeFailure(_ report: VerificationReport) -> Bool {
        report.detail.contains("probe timed out")
            || report.detail.contains("launch failed:")
            || report.detail.contains("failed creating probe workspace")
            || report.detail.contains("failed starting loopback probe server")
    }

    /// Standalone Swift isolation gate cached strictly by `(sha256, "voice", model, configDigest)`.
    /// Never inherits TypeScript's process cache; a passing model/config cannot authorize another.
    public static func verifyIsolation(
        staged: StagedBinary,
        model: String,
        effort: String? = nil,
        configDigest: String? = nil,
        runner: (StagedBinary, String, String?) -> VerificationReport = probeIsolation
    ) -> VerificationReport {
        let cfg: String = configDigest ?? voiceConfigDigest(effort: effort)
        let key: String = "\(staged.identity.sha256)|voice|\(model)|\(cfg)"
        if let hit: VerificationReport = cache.withLock({ state in state.isolation[key] }) { return hit }
        let report: VerificationReport = runner(staged, model, effort)
        if !isTransientProbeFailure(report) {
            cache.withLock { state in state.isolation[key] = report }
        }
        return report
    }
}
