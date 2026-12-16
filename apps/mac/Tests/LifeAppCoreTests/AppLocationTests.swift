import Testing

@testable import LifeAppCore

@Suite internal struct AppLocationTests {
    private static let image: String = "/Volumes/Life/Life.app"
    private static let translocated: String = "/private/var/folders/x1/abc/T/AppTranslocation/0A1B2C3D/d/Life.app"

    /// `original` defaults to the bundle's own path; `.some(nil)` is macOS unable to say where a translocated copy lives.
    private static func plan(
        _ path: String = image, original: String?? = .none, installed: AppLocation.Installed? = nil
    ) -> AppLocation.Plan {
        AppLocation.plan(
            bundlePath: path, originalPath: original ?? path, ownIdentifier: "app.life.mac", ownVersion: "0.9.0",
            installed: installed)
    }

    @Test(
        "app-location-move: a copy run from its disk image or a translocated path moves to Applications",
        arguments: ["/Volumes/Life/Life.app", "/Volumes/Life 0.9.0/Life.app", translocated])
    internal func movesFromDiskImageOrTranslocation(path: String) {
        #expect(AppLocation.shouldMove(bundlePath: path))
        #expect(Self.plan(path) == .install)
    }

    @Test(
        "app-location-stay: Applications, a home folder and a checkout's dist/ never move, even on another volume",
        arguments: [
            "/Applications/Life.app",
            "/Users/ana/Applications/Life.app",
            "/Users/ana/code/life/dist/Life.app",
            "/Volumes/Work/life/dist/Life.app",
        ])
    internal func staysWhereItIs(path: String) {
        #expect(!AppLocation.shouldMove(bundlePath: path))
        #expect(Self.plan(path) == .stay)
    }

    @Test("app-location-original: a quarantined copy already at Applications is opened there, never trashed or copied")
    internal func translocatedFromApplicationsOpensItsOriginal() {
        let installed: AppLocation.Installed = .init(identifier: "app.life.mac", version: "0.8.0")
        #expect(Self.plan(Self.translocated, original: "/Applications/Life.app", installed: installed) == .openOriginal)
    }

    @Test("app-location-version: an older Life is replaced; the same or a newer one is opened, never downgraded")
    internal func replacesOnlyAnOlderLife() {
        let life: (String?) -> AppLocation.Installed = { .init(identifier: "app.life.mac", version: $0) }
        #expect(Self.plan(installed: life("0.8.9")) == .replaceInstalled)
        #expect(Self.plan(installed: life("0.9.0")) == .openInstalled)
        #expect(Self.plan(installed: life("0.10.0")) == .openInstalled)
        #expect(Self.plan(installed: life(nil)) == .openInstalled)
    }

    @Test("app-location-other: something else at Applications is never replaced")
    internal func neverReplacesAnotherApp() {
        #expect(Self.plan(installed: .init(identifier: "com.example.other", version: "1.0")) == .moveByHand)
        #expect(Self.plan(installed: .init(identifier: nil, version: nil)) == .moveByHand)
    }

    @Test("app-location-unknown-original: a translocated copy macOS can't trace opens the same Life at Applications")
    internal func unknownOriginalOpensInstalled() {
        let installed: AppLocation.Installed = .init(identifier: "app.life.mac", version: "0.9.0")
        #expect(Self.plan(Self.translocated, original: .some(nil), installed: installed) == .openInstalled)
    }
}
