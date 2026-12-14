import Darwin
import Foundation
import Wire

extension CodexTrust {
    private static let maxManifestBytes: Int = 65_536
    private static let readChunkBytes: Int = 4096
    private static let sha256HexLength: Int = 64
    private static let asciiZero: UInt8 = 0x30
    private static let asciiNine: UInt8 = 0x39
    private static let asciiLowerA: UInt8 = 0x61
    private static let asciiLowerF: UInt8 = 0x66

    private static func isValidSha256Hex(_ value: String) -> Bool {
        let bytes: String.UTF8View = value.utf8
        guard bytes.count == Self.sha256HexLength else { return false }
        return bytes.allSatisfy { byte in
            (byte >= Self.asciiZero && byte <= Self.asciiNine)
                || (byte >= Self.asciiLowerA && byte <= Self.asciiLowerF)
        }
    }

    private static func validateDirectoryNoFollow(
        _ path: String,
        missingDetail: String,
        invalidDetail: String
    ) -> Rejection? {
        var fileStat: stat = .init()
        guard lstat(path, &fileStat) == 0 else {
            let code: RejectionCode = errno == ENOENT ? .missing : .invalidManifest
            return Rejection(candidate: path, code: code, detail: missingDetail)
        }
        guard (fileStat.st_mode & S_IFMT) == S_IFDIR else {
            return Rejection(candidate: path, code: .invalidManifest, detail: invalidDetail)
        }
        if (fileStat.st_mode & S_IWOTH) != 0 {
            return Rejection(candidate: path, code: .worldWritable, detail: "world-writable directory")
        }
        return nil
    }

    private static func resolveManagedRoot(_ root: String?) -> Result<String, Rejection> {
        guard let root, !root.isEmpty else {
            return .failure(Rejection(candidate: "", code: .missing, detail: "VOICE_CODEX_ROOT is not set"))
        }
        guard root.hasPrefix("/") else {
            return .failure(
                Rejection(candidate: root, code: .invalidManifest, detail: "VOICE_CODEX_ROOT must be absolute"))
        }
        if let err: Rejection = validateDirectoryNoFollow(
            root,
            missingDetail: "managed Codex root does not exist",
            invalidDetail: "managed Codex root must be a directory"
        ) {
            return .failure(err)
        }
        guard let realPtr: UnsafeMutablePointer<CChar> = realpath(root, nil) else {
            return .failure(Rejection(candidate: root, code: .missing, detail: "managed Codex root is unreadable"))
        }
        defer { free(realPtr) }
        return .success(String(cString: realPtr))
    }

    private static func readBoundedFileBytes(fileDescriptor: Int32, path: String) -> Result<Data, Rejection> {
        var data: Data = .init()
        var buffer: [UInt8] = .init(repeating: 0, count: Self.readChunkBytes)
        while true {
            let count: Int = buffer.withUnsafeMutableBytes { rawBuffer in
                guard let base: UnsafeMutableRawPointer = rawBuffer.baseAddress else { return -1 }
                return Darwin.read(fileDescriptor, base, rawBuffer.count)
            }
            if count < 0 {
                if errno == EINTR { continue }
                return .failure(Rejection(candidate: path, code: .invalidManifest, detail: "active.json read failed"))
            }
            if count == 0 { break }
            data.append(buffer, count: count)
            if data.count > Self.maxManifestBytes {
                return .failure(Rejection(candidate: path, code: .invalidManifest, detail: "active.json exceeds limit"))
            }
        }
        guard !data.isEmpty else {
            return .failure(Rejection(candidate: path, code: .invalidManifest, detail: "active.json is empty"))
        }
        return .success(data)
    }

    private static func readManifestData(at path: String) -> Result<Data, Rejection> {
        let fileDescriptor: Int32 = open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
        if fileDescriptor < 0 {
            let err: Int32 = errno
            if err == ENOENT {
                return .failure(Rejection(candidate: path, code: .missing, detail: "active.json not found"))
            }
            if err == ELOOP {
                return .failure(
                    Rejection(candidate: path, code: .invalidManifest, detail: "active.json must not be a symlink"))
            }
            return .failure(Rejection(candidate: path, code: .invalidManifest, detail: "active.json unreadable"))
        }
        defer { close(fileDescriptor) }
        var fileStat: stat = .init()
        guard fstat(fileDescriptor, &fileStat) == 0 else {
            return .failure(Rejection(candidate: path, code: .invalidManifest, detail: "active.json stat failed"))
        }
        guard (fileStat.st_mode & S_IFMT) == S_IFREG else {
            return .failure(
                Rejection(candidate: path, code: .invalidManifest, detail: "active.json must be a regular file"))
        }
        if (fileStat.st_mode & S_IWOTH) != 0 {
            return .failure(Rejection(candidate: path, code: .worldWritable, detail: "active.json is world-writable"))
        }
        guard fileStat.st_size > 0, fileStat.st_size <= Self.maxManifestBytes else {
            return .failure(
                Rejection(candidate: path, code: .invalidManifest, detail: "active.json size out of bounds"))
        }
        return readBoundedFileBytes(fileDescriptor: fileDescriptor, path: path)
    }

    /// Reads and validates `<root>/active.json` without following symlinks.
    public static func readManagedManifest(in root: String) -> Result<ManagedManifest, Rejection> {
        let realRoot: String
        switch resolveManagedRoot(root) {
        case let .success(resolved): realRoot = resolved
        case let .failure(err): return .failure(err)
        }
        let manifestPath: String = URL(filePath: realRoot).appending(path: "active.json").path
        let data: Data
        switch readManifestData(at: manifestPath) {
        case let .success(bytes): data = bytes
        case let .failure(err): return .failure(err)
        }
        let manifest: ManagedManifest
        do {
            manifest = try JSONDecoder.json().decode(ManagedManifest.self, from: data)
        } catch {
            return .failure(Rejection(candidate: manifestPath, code: .invalidManifest, detail: "malformed active.json"))
        }
        let version: String = manifest.active.version.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !version.isEmpty else {
            return .failure(
                Rejection(candidate: manifestPath, code: .invalidManifest, detail: "active.version is empty"))
        }
        guard isValidSha256Hex(manifest.active.sha256) else {
            return .failure(
                Rejection(
                    candidate: manifestPath, code: .invalidManifest,
                    detail: "active.sha256 must be 64 lowercase hex characters"))
        }
        return .success(manifest)
    }

    private static func validateManagedBinaryPath(
        realRoot: String,
        sha256: String
    ) -> Result<String, Rejection> {
        let versionsDir: String = URL(filePath: realRoot).appending(path: "versions").path
        if let err: Rejection = validateDirectoryNoFollow(
            versionsDir,
            missingDetail: "managed Codex versions directory missing",
            invalidDetail: "managed Codex versions entry must be a directory"
        ) {
            return .failure(err)
        }
        let versionDir: String = URL(filePath: versionsDir).appending(path: sha256).path
        if let err: Rejection = validateDirectoryNoFollow(
            versionDir,
            missingDetail: "managed Codex version directory missing",
            invalidDetail: "managed Codex version entry must be a directory"
        ) {
            return .failure(err)
        }
        let binaryPath: String = URL(filePath: versionDir).appending(path: "codex").path
        var fileStat: stat = .init()
        guard lstat(binaryPath, &fileStat) == 0 else {
            let code: RejectionCode = errno == ENOENT ? .missing : .wrongFormat
            return .failure(Rejection(candidate: binaryPath, code: code, detail: "managed Codex binary missing"))
        }
        guard (fileStat.st_mode & S_IFMT) == S_IFREG else {
            return .failure(
                Rejection(
                    candidate: binaryPath, code: .wrongFormat,
                    detail: "managed Codex binary must be a regular file"))
        }
        if (fileStat.st_mode & S_IWOTH) != 0 {
            return .failure(
                Rejection(candidate: binaryPath, code: .worldWritable, detail: "managed Codex binary is world-writable")
            )
        }
        guard let realPtr: UnsafeMutablePointer<CChar> = realpath(binaryPath, nil) else {
            return .failure(Rejection(candidate: binaryPath, code: .missing, detail: "managed Codex binary unreadable"))
        }
        defer { free(realPtr) }
        let resolvedBinary: String = .init(cString: realPtr)
        guard resolvedBinary == binaryPath else {
            return .failure(
                Rejection(candidate: binaryPath, code: .wrongFormat, detail: "managed Codex binary escaped root"))
        }
        return .success(resolvedBinary)
    }

    /// Resolves `<root>/active.json` -> `<root>/versions/<sha256>/codex`, stages the binary privately,
    /// and independently verifies Mach-O architecture, SHA-256 digest, and Apple OpenAI Developer ID signature.
    public static func stageManagedBinary(
        root: String?,
        stagingRoot: String? = nil,
        arch: Architecture = .current,
        verifySignature: (String) -> SignatureResult = verifyAppleSignature
    ) -> Result<StagedBinary, Rejection> {
        let realRoot: String
        switch resolveManagedRoot(root) {
        case let .success(resolved): realRoot = resolved
        case let .failure(err): return .failure(err)
        }
        let manifest: ManagedManifest
        switch readManagedManifest(in: realRoot) {
        case let .success(parsed): manifest = parsed
        case let .failure(err): return .failure(err)
        }
        let binaryPath: String
        switch validateManagedBinaryPath(realRoot: realRoot, sha256: manifest.active.sha256) {
        case let .success(path): binaryPath = path
        case let .failure(err): return .failure(err)
        }
        return stageAndVerify(
            sourcePath: binaryPath,
            stagingRoot: stagingRoot ?? URL(filePath: realRoot).appending(path: "voice").path,
            expectedSha256: manifest.active.sha256,
            arch: arch,
            verifySignature: verifySignature
        )
    }

    /// Publish the same PID record Life checks before switching or removing a version.
    /// If a writer already has the gate, do not resolve an executable from a changing selection.
    internal static func acquireVoiceLease(root: String?) throws -> URL {
        guard case let .success(path) = resolveManagedRoot(root) else { throw CocoaError(.fileNoSuchFile) }
        let folder: URL = .init(filePath: path)
        let lease: URL = folder.appending(path: "use-\(UUID().uuidString).lock")
        let record: Data = .init("\(getpid())\nvoice\n\(UUID().uuidString)".utf8)
        try record.write(to: lease, options: .atomic)
        let gate: URL = folder.appending(path: "switch.lock")
        do {
            let text: String = try String(contentsOf: gate, encoding: .utf8)
            if let first = text.split(separator: "\n").first, let pid = Int32(first), pid > 0, kill(pid, 0) == 0 {
                throw CocoaError(.fileWriteNoPermission)
            }
        } catch CocoaError.fileReadNoSuchFile {
            return lease
        } catch {
            releaseVoiceLease(lease)
            throw error
        }
        return lease
    }
    internal static func releaseVoiceLease(_ lease: URL) {
        // Only our unique name. A dead helper's PID is ignored by the host.
        _ = unlink(lease.path)
    }
}
