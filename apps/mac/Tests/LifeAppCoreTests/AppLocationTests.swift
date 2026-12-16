import Testing

@testable import LifeAppCore

@Suite internal struct AppLocationTests {
    @Test(
        "app-location-move: a copy run from its disk image or a translocated path moves to Applications",
        arguments: [
            "/Volumes/Life/Life.app",
            "/Volumes/Life 0.9.0/Life.app",
            "/private/var/folders/x1/abc/T/AppTranslocation/0A1B2C3D/d/Life.app",
        ])
    internal func movesFromDiskImageOrTranslocation(path: String) {
        #expect(AppLocation.shouldMove(bundlePath: path))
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
    }

    @Test("app-location-replace: only an older Life at Applications is replaced")
    internal func replacesOnlyLife() {
        #expect(AppLocation.mayReplace(existingIdentifier: "app.life.mac", ownIdentifier: "app.life.mac"))
        #expect(!AppLocation.mayReplace(existingIdentifier: "com.example.other", ownIdentifier: "app.life.mac"))
        #expect(!AppLocation.mayReplace(existingIdentifier: nil, ownIdentifier: "app.life.mac"))
        #expect(!AppLocation.mayReplace(existingIdentifier: "app.life.mac", ownIdentifier: nil))
    }
}
