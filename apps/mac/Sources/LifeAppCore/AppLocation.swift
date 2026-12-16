import Foundation

/// Where Life.app runs from. Opened straight from its disk image, or from where macOS hid a downloaded copy (App
/// Translocation), the bundle's path vanishes on eject or restart, and Full Disk Access and Life's launchd jobs with it.
public enum AppLocation {
    /// Where a moved copy goes.
    public static let applications: String = "/Applications/Life.app"

    /// A bundle found at Applications: its identifier and `CFBundleVersion`.
    public struct Installed: Equatable, Sendable {
        public let identifier: String?
        public let version: String?

        public init(identifier: String?, version: String?) {
            self.identifier = identifier
            self.version = version
        }
    }

    /// What launch does about where Life runs from.
    public enum Plan: Equatable, Sendable {
        /// Runs where it is.
        case stay
        /// The translocated copy's original is Applications itself: lift its quarantine mark and open it, nothing copied.
        case openOriginal
        /// A Life as new or newer is already at Applications: open that one, never downgrade it.
        case openInstalled
        /// Nothing at Applications: ask, then copy there.
        case install
        /// An older Life at Applications: ask, then replace it.
        case replaceInstalled
        /// Something other than Life at Applications: say how to move it by hand.
        case moveByHand
    }

    /// Whether the bundle at `bundlePath` should leave where it runs: on a mounted volume (a disk image) or
    /// translocated. A development build run from a checkout's `dist/` never moves, wherever the checkout is.
    public static func shouldMove(bundlePath: String) -> Bool {
        let path = URL(filePath: bundlePath).standardized.path
        if path.hasSuffix("/dist/Life.app") { return false }
        return path.hasPrefix("/Volumes/") || path.contains("/AppTranslocation/")
    }

    /// The plan for this launch. `originalPath` is where a translocated bundle really lives (macOS's answer, nil when
    /// unknown); `installed` is what sits at Applications now, nil when nothing does.
    public static func plan(
        bundlePath: String, originalPath: String?, ownIdentifier: String?, ownVersion: String?, installed: Installed?
    ) -> Plan {
        guard shouldMove(bundlePath: bundlePath) else { return .stay }
        if let originalPath, URL(filePath: originalPath).standardized.path == applications { return .openOriginal }
        guard let installed else { return .install }
        guard let ownIdentifier, installed.identifier == ownIdentifier else { return .moveByHand }
        return isOlder(installed.version, than: ownVersion) ? .replaceInstalled : .openInstalled
    }

    /// Whether `version` is older than `own`, numerically ("0.9.0" before "0.10.0"). An unknown one is never older.
    internal static func isOlder(_ version: String?, than own: String?) -> Bool {
        guard let version, let own else { return false }
        return version.compare(own, options: .numeric) == .orderedAscending
    }
}
