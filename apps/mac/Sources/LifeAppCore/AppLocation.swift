import Foundation

/// Where Life.app runs from. Opened straight from its disk image, or from where macOS hid a downloaded copy (App
/// Translocation), the bundle's path vanishes on eject or restart, and Full Disk Access and Life's launchd jobs with it.
public enum AppLocation {
    /// Where a moved copy goes.
    public static let applications = "/Applications/Life.app"

    /// Whether the bundle at `bundlePath` should be moved to Applications: on a mounted volume (a disk image) or
    /// translocated. A development build run from a checkout's `dist/` never moves, wherever the checkout is.
    public static func shouldMove(bundlePath: String) -> Bool {
        let path = URL(filePath: bundlePath).standardized.path
        if path.hasSuffix("/dist/Life.app") { return false }
        return path.hasPrefix("/Volumes/") || path.contains("/AppTranslocation/")
    }

    /// Whether a bundle already at Applications may be replaced: only an older Life, by its bundle identifier.
    public static func mayReplace(existingIdentifier: String?, ownIdentifier: String?) -> Bool {
        guard let existingIdentifier, let ownIdentifier else { return false }
        return existingIdentifier == ownIdentifier
    }
}
