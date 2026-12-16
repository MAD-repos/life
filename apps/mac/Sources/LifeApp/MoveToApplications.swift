import AppKit
import LifeAppCore
import os

/// Life opened from its disk image or a translocated copy (`AppLocation.shouldMove`): before anything starts, it offers
/// to copy itself to Applications, opens that copy and quits. A copy that fails says how to do it by hand.
@MainActor internal enum MoveToApplications {
    private static let log = Logger(subsystem: "app.life.mac", category: "move")

    /// Asks, then moves or quits: Life never runs on from a place that vanishes.
    internal static func offer() {
        NSApp.activate()
        let ask = NSAlert()
        ask.messageText = "Move Life to Applications?"
        ask.informativeText = "Life needs to be in your Applications folder to keep working."
        ask.addButton(withTitle: "Move to Applications")
        ask.addButton(withTitle: "Quit")
        guard ask.runModal() == .alertFirstButtonReturn else {
            NSApp.terminate(nil)
            return
        }
        let copy = URL(filePath: AppLocation.applications)
        do {
            try copyBundle(from: Bundle.main.bundleURL, to: copy)
        } catch {
            log.error("Could not copy Life to Applications: \(error.localizedDescription, privacy: .public)")
            let howTo = NSAlert()
            howTo.messageText = "Life couldn't move itself"
            howTo.informativeText = "Drag Life to Applications, then open it there."
            howTo.addButton(withTitle: "Quit")
            howTo.runModal()
            NSApp.terminate(nil)
            return
        }
        Task {
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.createsNewApplicationInstance = true
            do {
                _ = try await NSWorkspace.shared.openApplication(at: copy, configuration: configuration)
            } catch {
                log.error("Could not open the moved copy: \(error.localizedDescription, privacy: .public)")
            }
            NSApp.terminate(nil)
        }
    }

    /// Copies the bundle to Applications. An older Life there is quit and moved to the Trash first; anything else there
    /// stops the copy. The copy loses its quarantine mark (macOS already checked this signed copy on open), or macOS would hide it away again on open.
    private static func copyBundle(from source: URL, to destination: URL) throws {
        let files = FileManager.default
        if files.fileExists(atPath: destination.path) {
            let own = Bundle.main.bundleIdentifier
            guard
                AppLocation.mayReplace(
                    existingIdentifier: Bundle(url: destination)?.bundleIdentifier, ownIdentifier: own),
                let own
            else { throw CocoaError(.fileWriteFileExists) }
            for app in NSRunningApplication.runningApplications(withBundleIdentifier: own)
            where app != NSRunningApplication.current {
                app.terminate()
            }
            try files.trashItem(at: destination, resultingItemURL: nil)
        }
        try files.copyItem(at: source, to: destination)
        let unmark = Process()
        unmark.executableURL = URL(filePath: "/usr/bin/xattr")
        unmark.arguments = ["-dr", "com.apple.quarantine", destination.path]
        try unmark.run()
        unmark.waitUntilExit()
        // A copy that was never marked answers non-zero too: nothing to undo either way.
        if unmark.terminationStatus != 0 { log.info("xattr found no quarantine mark to remove") }
    }
}
