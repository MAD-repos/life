import Foundation

/// Use only the selected executable's offline model metadata, never its tool overrides or a logged-in home.
internal enum CodexCatalog {
    internal enum Failure: LocalizedError {
        case invalid
        case timeout
        case unavailable
        internal var errorDescription: String? {
            switch self {
            case .unavailable: "This Codex version lacks the selected voice model. Update Life or Codex."
            case .invalid: "Cannot verify the Codex model catalog. Update Life or Codex."
            case .timeout: "Codex catalog read timed out. Retry the voice request."
            }
        }
    }

    private static let maxSeconds: TimeInterval = 5

    internal static func path(_ directory: String) -> URL {
        URL(filePath: directory).appending(path: "restricted.json")
    }

    internal static func prepare(binary: String, model: String, directory: URL, timeout: TimeInterval) throws {
        let files: FileManager = .default
        let home: URL = directory.appending(path: UUID().uuidString)
        try files.createDirectory(at: home, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { do { try files.removeItem(at: home) } catch { /* Enclosing call also removes its directory. */  } }
        let raw: URL = home.appending(path: "models.json")
        try Data().write(to: raw)
        let output: FileHandle = try FileHandle(forWritingTo: raw)
        let process: Process = .init()
        process.executableURL = URL(filePath: binary)
        process.arguments = ["debug", "models", "--bundled"]
        process.environment = ["HOME": home.path, "CODEX_HOME": home.path, "PATH": "/usr/bin:/bin"]
        process.currentDirectoryURL = home
        process.standardInput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        process.standardOutput = output
        let done: DispatchSemaphore = .init(value: 0)
        process.terminationHandler = { _ in done.signal() }
        try process.run()
        if done.wait(timeout: .now() + min(timeout, Self.maxSeconds)) == .timedOut {
            CLI.stop(process, grace: 0)
            throw Failure.timeout
        }
        try output.close()
        guard process.terminationStatus == 0 else { throw Failure.invalid }
        let data: Data = try restricted(Data(contentsOf: raw), model: model)
        try data.write(to: path(directory.path), options: .withoutOverwriting)
    }

    private static func restricted(_ data: Data, model: String) throws -> Data {
        guard let catalog = try JSONSerialization.jsonObject(with: data) as? [String: Any],
            let entries = catalog["models"] as? [[String: Any]], !entries.isEmpty,
            entries.allSatisfy({ ($0["slug"] as? String)?.isEmpty == false && $0["base_instructions"] is String })
        else { throw Failure.invalid }
        let matches: [[String: Any]] = entries.filter { $0["slug"] as? String == model }
        guard let entry = matches.first else { throw Failure.unavailable }
        guard matches.count == 1 else { throw Failure.invalid }
        var safe: [String: Any] = entry.filter { key, _ in
            !key.contains("tool") && !key.hasPrefix("multi_agent") && key != "shell_type"
        }
        safe["shell_type"] = "disabled"
        safe["supports_search_tool"] = false
        safe["experimental_supported_tools"] = [String]()
        return try JSONSerialization.data(withJSONObject: ["models": [safe]])
    }
}
