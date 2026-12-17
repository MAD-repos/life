import CaptureTypes
import Foundation
import Glance

extension PendantSnapshot {
    /// Whether the Pendant may be recording what this phone plays aloud. Out of reach it records on, so its last report
    /// counts however old; connected with no report yet, it may be. A Pendant never heard from isn't there.
    public var mayBeRecording: Bool {
        switch microphone?.value {
        case .recording, .unrecognized: true
        case .paused: false
        case nil: link == .connected
        }
    }
}
