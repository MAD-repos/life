import CaptureTypes
import Foundation
import Glance
import Incidents
import Testing

/// Whether the Pendant may record what the phone plays aloud.
struct PendantHearingTests {
    @Test("Recording counts however far it is; a pause doesn't; no report counts only while connected")
    func mayBeRecording() {
        func may(_ microphone: PendantSnapshot.Microphone?, _ link: PendantSnapshot.Link) -> Bool {
            PendantSnapshot(link: link, microphone: microphone.map { Observed($0, at: .distantPast) }).mayBeRecording
        }
        #expect(may(.recording, .connected) && may(.recording, .notConnected))
        #expect(may(.unrecognized, .connected))
        #expect(!may(.paused, .connected) && !may(.paused, .notConnected))
        #expect(may(nil, .connected) && !may(nil, .notConnected))
    }
}
