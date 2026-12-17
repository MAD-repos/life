import Foundation
import LifeWire

/// Outcome of opening an appointment notification in Calendar: opens its exact date, or reports why with a fallback.
public enum AppointmentOpenResult: Sendable, Equatable {
    case fallback(title: String, message: String, calendarURL: URL?), open(URL)

    public static func of(
        _ read: Result<Appointment, MCPError>, zone: TimeZone = .current, fallbackDate: Date? = nil
    ) -> Self {
        if case .success(let appointment) = read, let url = appointment.calendarURL(in: zone) { return .open(url) }
        let suffix: String = fallbackDate.map { "\(Int($0.timeIntervalSinceReferenceDate))" } ?? ""
        let reason: String =
            if case .failure(let error) = read { error.reason } else { "This appointment has no valid start time." }
        return .fallback(
            title: "Couldn’t open appointment", message: reason, calendarURL: URL(string: "calshow:\(suffix)"))
    }
}
