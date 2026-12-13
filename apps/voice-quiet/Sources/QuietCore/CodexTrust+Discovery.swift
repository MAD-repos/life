import Darwin
import Foundation

extension CodexTrust {
    internal struct NodeVersion: Comparable {
        internal let major: Int
        internal let minor: Int
        internal let patch: Int

        internal static func < (lhs: Self, rhs: Self) -> Bool {
            if lhs.major != rhs.major { return lhs.major < rhs.major }
            if lhs.minor != rhs.minor { return lhs.minor < rhs.minor }
            return lhs.patch < rhs.patch
        }
    }

    internal struct DiscoverySources {
        internal let environment: [String: String]
        internal let home: String
        internal let arch: Architecture
        internal let systemDirs: [String]
        internal let appBinaries: [String]
    }

    private static let machOMagicLE: UInt32 = 0xCFFA_EDFE
    private static let machOMagicBE: UInt32 = 0xFEED_FACF
    private static let machOFatMagic: UInt32 = 0xCAFE_BABE
    private static let headerReadBytes: Int = 4096
    private static let minMachOHeaderBytes: Int = 32
    private static let cpuTypeOffset: Int = 4
    private static let fatHeaderOffset: Int = 8
    private static let fatEntryStride: Int = 20
    private static let versionMinorIndex: Int = 1
    private static let versionPatchIndex: Int = 2

    /// Returns whether `path` resides inside a project-local `node_modules/.bin` folder.
    public static func isProjectNodeBin(_ path: String) -> Bool {
        path.lowercased().contains("/node_modules/.bin/")
    }

    private static func existsOrSymlink(_ path: String) -> Bool {
        var fileStat: stat = .init()
        return lstat(path, &fileStat) == 0
    }

    private static func nativeVendorBinary(pkgRoot: String, arch: Architecture, files: FileManager) -> String? {
        let rel: String = "vendor/\(arch.triple)/bin/codex"
        let nested: String = URL(filePath: pkgRoot)
            .appending(path: "node_modules/@openai/\(arch.npmPackage)/\(rel)").path
        if files.fileExists(atPath: nested) { return nested }
        let hoisted: String = URL(filePath: pkgRoot).deletingLastPathComponent()
            .appending(path: "\(arch.npmPackage)/\(rel)").path
        if files.fileExists(atPath: hoisted) { return hoisted }
        return nil
    }

    private static func unwrapNpmLauncher(_ resolved: String, arch: Architecture, files: FileManager) -> String? {
        let marker: String = "/@openai/codex/bin/codex.js"
        guard let range: Range<String.Index> = resolved.range(of: marker, options: .backwards) else {
            return nil
        }
        let pkgRoot: String = String(resolved[..<range.lowerBound]) + "/@openai/codex"
        return nativeVendorBinary(pkgRoot: pkgRoot, arch: arch, files: files)
    }

    private static func nodeVersion(_ name: String) -> NodeVersion {
        let stripped: String = name.hasPrefix("v") ? String(name.dropFirst()) : name
        let parts: [Int] = stripped.split(separator: ".").compactMap { part in Int(part) }
        let major: Int = parts.first ?? 0
        let minor: Int = parts.count > Self.versionMinorIndex ? parts[Self.versionMinorIndex] : 0
        let patch: Int = parts.count > Self.versionPatchIndex ? parts[Self.versionPatchIndex] : 0
        return NodeVersion(major: major, minor: minor, patch: patch)
    }

    private static func nvmCandidates(home: String, arch: Architecture, files: FileManager) -> [String] {
        let versionsDir: String = URL(filePath: home).appending(path: ".nvm/versions/node").path
        var entries: [String]
        do {
            entries = try files.contentsOfDirectory(atPath: versionsDir)
        } catch {
            return []
        }
        entries.sort { lhs, rhs in
            let leftVer: NodeVersion = nodeVersion(lhs)
            let rightVer: NodeVersion = nodeVersion(rhs)
            if leftVer != rightVer { return leftVer > rightVer }
            return lhs < rhs
        }
        promoteDefaultNvmAlias(entries: &entries, home: home)
        return entries.compactMap { version in
            let pkgRoot: String = URL(filePath: versionsDir)
                .appending(path: "\(version)/lib/node_modules/@openai/codex").path
            return nativeVendorBinary(pkgRoot: pkgRoot, arch: arch, files: files)
        }
    }

    private static func promoteDefaultNvmAlias(entries: inout [String], home: String) {
        let aliasFile: String = URL(filePath: home).appending(path: ".nvm/alias/default").path
        let aliasRaw: String
        do {
            aliasRaw = try String(contentsOfFile: aliasFile, encoding: .utf8)
        } catch {
            return
        }
        let alias: String = aliasRaw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !alias.isEmpty else { return }
        let prefix: String = alias.hasPrefix("v") ? alias : "v\(alias)"
        if let idx: Int = entries.firstIndex(where: { entry in
            entry == alias || entry == prefix || entry.hasPrefix("\(prefix).")
        }) {
            let chosen: String = entries.remove(at: idx)
            entries.insert(chosen, at: 0)
        }
    }

    private static func collectRawCandidates(
        sources: DiscoverySources,
        files: FileManager,
        rejections: inout [Rejection]
    ) -> [String] {
        var raw: [String] = []
        if let voiceCodex: String = sources.environment["VOICE_CODEX"], !voiceCodex.isEmpty,
            existsOrSymlink(voiceCodex)
        {
            raw.append(voiceCodex)
        }
        let pathDirs: [String] = (sources.environment["PATH"] ?? "").split(separator: ":").map(String.init)
        for dir in pathDirs where !dir.isEmpty {
            let full: String = URL(filePath: dir).appending(path: "codex").path
            if isProjectNodeBin(full) {
                if existsOrSymlink(full) {
                    rejections.append(
                        Rejection(candidate: full, code: .projectBin, detail: "project node_modules/.bin"))
                }
                continue
            }
            if existsOrSymlink(full) { raw.append(full) }
        }
        let fixedPaths: [String] =
            [URL(filePath: sources.home).appending(path: ".local/bin/codex").path]
            + sources.systemDirs.map { dir in URL(filePath: dir).appending(path: "codex").path }
        for fixed in fixedPaths where existsOrSymlink(fixed) {
            raw.append(fixed)
        }
        raw += nvmCandidates(home: sources.home, arch: sources.arch, files: files)
        let bunPkg: String = URL(filePath: sources.home)
            .appending(path: ".bun/install/global/node_modules/@openai/codex").path
        if let bunNative: String = nativeVendorBinary(pkgRoot: bunPkg, arch: sources.arch, files: files) {
            raw.append(bunNative)
        }
        for appBin in sources.appBinaries where existsOrSymlink(appBin) { raw.append(appBin) }
        return raw
    }

    private static func resolveCandidate(
        _ entry: String,
        arch: Architecture,
        files: FileManager,
        rejections: inout [Rejection]
    ) -> String? {
        guard let resolvedPtr: UnsafeMutablePointer<CChar> = realpath(entry, nil) else {
            rejections.append(Rejection(candidate: entry, code: .missing, detail: "broken symlink or unreadable"))
            return nil
        }
        defer { free(resolvedPtr) }
        var resolved: String = .init(cString: resolvedPtr)
        if isProjectNodeBin(resolved) {
            rejections.append(Rejection(candidate: resolved, code: .projectBin, detail: "symlink into project bin"))
            return nil
        }
        if let unwrapped: String = unwrapNpmLauncher(resolved, arch: arch, files: files) {
            guard let unwrappedPtr: UnsafeMutablePointer<CChar> = realpath(unwrapped, nil) else {
                rejections.append(
                    Rejection(candidate: entry, code: .wrapperUnresolved, detail: "missing vendor target"))
                return nil
            }
            defer { free(unwrappedPtr) }
            resolved = String(cString: unwrappedPtr)
        } else if resolved.hasSuffix(".js") || resolved.hasSuffix(".mjs") || resolved.hasSuffix(".cjs") {
            rejections.append(
                Rejection(candidate: entry, code: .wrapperUnresolved, detail: "JS wrapper without native binary"))
            return nil
        }
        return resolved
    }

    /// Discovers native Codex CLI executables without invoking Node or a shell.
    public static func discoverNativeCandidates(
        environment: [String: String] = ProcessInfo.processInfo.environment,
        home: String? = nil,
        arch: Architecture = .current,
        systemDirs: [String] = ["/opt/homebrew/bin", "/usr/local/bin"],
        appBinaries: [String] = [
            "/Applications/Codex.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
            "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
        ]
    ) -> DiscoveryResult {
        let files: FileManager = .init()
        let resolvedHome: String = home ?? files.homeDirectoryForCurrentUser.path
        var rejections: [Rejection] = []
        let raw: [String] = collectRawCandidates(
            sources: DiscoverySources(
                environment: environment,
                home: resolvedHome,
                arch: arch,
                systemDirs: systemDirs,
                appBinaries: appBinaries
            ),
            files: files,
            rejections: &rejections
        )
        var seen: Set<String> = []
        var candidates: [String] = []
        for entry in raw {
            if let resolved: String = resolveCandidate(entry, arch: arch, files: files, rejections: &rejections),
                seen.insert(resolved).inserted
            {
                candidates.append(resolved)
            }
        }
        return DiscoveryResult(candidates: candidates, rejections: rejections)
    }

    /// Inspects Mach-O header magic and CPU slice without executing the file.
    public static func checkMachO(at path: String, arch: Architecture = .current) -> Rejection? {
        guard let handle: FileHandle = .init(forReadingAtPath: path) else {
            return Rejection(candidate: path, code: .wrongFormat, detail: "unreadable file")
        }
        defer {
            do { try handle.close() } catch { /* Best-effort close on read handle. */  }
        }
        let headerData: Data?
        do {
            headerData = try handle.read(upToCount: Self.headerReadBytes)
        } catch {
            return Rejection(candidate: path, code: .wrongFormat, detail: "unreadable file header")
        }
        guard let data: Data = headerData, data.count >= Self.minMachOHeaderBytes else {
            return Rejection(candidate: path, code: .wrongFormat, detail: "smaller than Mach-O header")
        }
        let magic: UInt32 = data.withUnsafeBytes { buffer in
            buffer.loadUnaligned(fromByteOffset: 0, as: UInt32.self).bigEndian
        }
        if magic == Self.machOMagicLE || magic == Self.machOMagicBE {
            let rawCpu: UInt32 = data.withUnsafeBytes { buffer in
                buffer.loadUnaligned(fromByteOffset: Self.cpuTypeOffset, as: UInt32.self)
            }
            let cpu: UInt32 = magic == Self.machOMagicLE ? UInt32(littleEndian: rawCpu) : UInt32(bigEndian: rawCpu)
            return cpu == arch.cpuType
                ? nil
                : Rejection(candidate: path, code: .wrongArch, detail: "Mach-O cpu mismatch")
        }
        if magic == Self.machOFatMagic {
            return checkFatMachO(data: data, path: path, arch: arch)
        }
        return Rejection(candidate: path, code: .wrongFormat, detail: "not a Mach-O executable")
    }

    private static func checkFatMachO(data: Data, path: String, arch: Architecture) -> Rejection? {
        let sliceCount: Int = .init(
            data.withUnsafeBytes { buffer in
                buffer.loadUnaligned(fromByteOffset: Self.cpuTypeOffset, as: UInt32.self).bigEndian
            }
        )
        let limit: Int = min(sliceCount, (data.count - Self.fatHeaderOffset) / Self.fatEntryStride)
        for idx in 0..<limit {
            let offset: Int = Self.fatHeaderOffset + idx * Self.fatEntryStride
            let cpu: UInt32 = data.withUnsafeBytes { buffer in
                buffer.loadUnaligned(fromByteOffset: offset, as: UInt32.self).bigEndian
            }
            if cpu == arch.cpuType { return nil }
        }
        return Rejection(candidate: path, code: .wrongArch, detail: "universal Mach-O lacks \(arch.label)")
    }
}
