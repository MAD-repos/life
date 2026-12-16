import AppKit
import LifeAppCore
import os

/// Life opened from its disk image or a translocated copy (`AppLocation.plan`): before anything starts, it opens the
/// Life already at Applications when that one is its original or as new, else offers to copy itself there, opens that
/// copy and quits. A copy that can't be made says how to do it by hand.
@MainActor internal enum MoveToApplications {
    /// Passed to the Life this launch opens: a launch that carries it and still isn't where it belongs moves no further.
    internal static let relaunched: String = "--life-relaunched"

    private static let log: Logger = .init(subsystem: "app.life.mac", category: "move")

    /// This launch's plan, read from the bundle, macOS's translocation and what sits at Applications.
    internal static func plan() -> AppLocation.Plan {
        let bundle = Bundle.main
        let destination = URL(filePath: AppLocation.applications)
        let installed: AppLocation.Installed? =
            FileManager.default.fileExists(atPath: destination.path)
            ? installedLife(at: destination) : nil
        return AppLocation.plan(
            bundlePath: bundle.bundlePath, originalPath: originalPath(of: bundle.bundleURL),
            ownIdentifier: bundle.bundleIdentifier,
            ownVersion: bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String, installed: installed)
    }

    /// The bundle at Applications, read; unreadable, it is something Life won't replace.
    private static func installedLife(at app: URL) -> AppLocation.Installed {
        guard let found = Bundle(url: app) else { return AppLocation.Installed(identifier: nil, version: nil) }
        return AppLocation.Installed(
            identifier: found.bundleIdentifier,
            version: found.object(forInfoDictionaryKey: "CFBundleVersion") as? String)
    }

    /// Carries out `plan`, never `.stay`: Life never runs on from a place that vanishes.
    internal static func follow(_ plan: AppLocation.Plan) {
        let destination = URL(filePath: AppLocation.applications)
        switch plan {
        case .stay:
            return
        case .openOriginal:
            removeQuarantine(destination)
            openAndQuit(destination)
        case .openInstalled:
            openAndQuit(destination)
        case .moveByHand:
            showMoveByHand()
        case .install, .replaceInstalled:
            guard askToMove() else {
                NSApp.terminate(nil)
                return
            }
            do {
                try copyBundle(from: Bundle.main.bundleURL, to: destination, replacing: plan == .replaceInstalled)
            } catch {
                log.error("Could not copy Life to Applications: \(error.localizedDescription, privacy: .public)")
                showMoveByHand()
                return
            }
            openAndQuit(destination)
        }
    }

    private static func askToMove() -> Bool {
        NSApp.activate()
        let ask = NSAlert()
        ask.messageText = "Move Life to Applications?"
        ask.informativeText = "Life needs to be in your Applications folder to keep working."
        ask.addButton(withTitle: "Move to Applications")
        ask.addButton(withTitle: "Quit")
        return ask.runModal() == .alertFirstButtonReturn
    }

    internal static func showMoveByHand() {
        NSApp.activate()
        let howTo = NSAlert()
        howTo.messageText = "Life couldn't move itself"
        howTo.informativeText = "Drag Life to Applications, then open it there."
        howTo.addButton(withTitle: "Quit")
        howTo.runModal()
        NSApp.terminate(nil)
    }

    private static func openAndQuit(_ app: URL) {
        Task {
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.createsNewApplicationInstance = true
            configuration.arguments = [relaunched]
            do {
                _ = try await NSWorkspace.shared.openApplication(at: app, configuration: configuration)
            } catch {
                log.error("Could not open Life at Applications: \(error.localizedDescription, privacy: .public)")
            }
            NSApp.terminate(nil)
        }
    }

    /// Copies the bundle to Applications, an older Life there quit and moved to the Trash first.
    private static func copyBundle(from source: URL, to destination: URL, replacing: Bool) throws {
        let files = FileManager.default
        if replacing, let own = Bundle.main.bundleIdentifier {
            for app in NSRunningApplication.runningApplications(withBundleIdentifier: own)
            where app != NSRunningApplication.current {
                app.terminate()
            }
            try files.trashItem(at: destination, resultingItemURL: nil)
        }
        try files.copyItem(at: source, to: destination)
        removeQuarantine(destination)
    }

    /// Lifts the quarantine mark, or macOS would hide the copy away again on open (macOS already checked this signed
    /// copy when it opened). A copy never marked answers non-zero: nothing to undo either way.
    private static func removeQuarantine(_ app: URL) {
        let unmark = Process()
        unmark.executableURL = URL(filePath: "/usr/bin/xattr")
        unmark.arguments = ["-dr", "com.apple.quarantine", app.path]
        do {
            try unmark.run()
            unmark.waitUntilExit()
            if unmark.terminationStatus != 0 {
                log.info("xattr answered \(unmark.terminationStatus, privacy: .public) for the quarantine mark")
            }
        } catch {
            log.error("Could not run xattr: \(error.localizedDescription, privacy: .public)")
        }
    }

    /// Where a translocated bundle really lives, macOS's own answer (`SecTranslocateCreateOriginalPathForURL`, looked up
    /// at run time); the bundle's own path when it isn't translocated, nil when macOS can't say.
    private static func originalPath(of bundle: URL) -> String? {
        guard bundle.path.contains("/AppTranslocation/") else { return bundle.path }
        typealias Original = @convention(c) (CFURL, UnsafeMutablePointer<Unmanaged<CFError>?>?) -> Unmanaged<CFURL>?
        guard
            let security = dlopen("/System/Library/Frameworks/Security.framework/Security", RTLD_LAZY),
            let symbol = dlsym(security, "SecTranslocateCreateOriginalPathForURL")
        else { return nil }
        let original = unsafeBitCast(symbol, to: Original.self)
        return (original(bundle as CFURL, nil)?.takeRetainedValue() as URL?)?.path
    }
}
