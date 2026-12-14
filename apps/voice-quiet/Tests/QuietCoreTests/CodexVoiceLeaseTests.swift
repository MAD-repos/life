import Foundation
import Testing

@testable import QuietCore

internal struct CodexVoiceLeaseTests {
    @Test internal func voiceLeaseProtectsAnActiveCallAndRefusesAnOngoingSwitch() throws {
        let root: URL = try CodexTrustTests.TestMachO.makeTempDir("quiet-lease-")
        defer { try? FileManager.default.removeItem(at: root) }
        let lease: URL = try CodexTrust.acquireVoiceLease(root: root.path)
        let record: String = try String(contentsOf: lease, encoding: .utf8)
        #expect(record.hasPrefix("\(getpid())\n"))
        try Data(record.utf8).write(to: root.appending(path: "switch.lock"))
        #expect(throws: CocoaError.self) { try CodexTrust.acquireVoiceLease(root: root.path) }
        let entries: [String] = try FileManager.default.contentsOfDirectory(atPath: root.path)
        #expect(entries.sorted() == ["switch.lock", lease.lastPathComponent])
    }
}
