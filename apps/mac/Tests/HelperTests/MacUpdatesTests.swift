import Foundation
import Testing
@testable import LifeApp

@MainActor struct MacUpdatesTests {
    @Test("mac-updates-release-only: a local build or missing feed never offers the updater")
    func releaseConfiguration() throws {
        for (key, feed, expected) in [
            ("", "", false), ("", "https://example.test/feed", false), ("sample", "", false),
            ("sample", "http://example.test/feed", false), ("sample", "https://example.test/feed", true),
        ] {
            let folder = URL.temporaryDirectory.appending(path: UUID().uuidString + ".bundle")
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
            defer { try? FileManager.default.removeItem(at: folder) }
            let plist = try PropertyListSerialization.data(
                fromPropertyList: ["SUFeedURL": feed, "SUPublicEDKey": key], format: .xml, options: 0)
            try plist.write(to: folder.appending(path: "Info.plist"))
            let bundle = try #require(Bundle(url: folder))
            #expect((MacUpdates.release(in: bundle) != nil) == expected)
        }
    }
}
