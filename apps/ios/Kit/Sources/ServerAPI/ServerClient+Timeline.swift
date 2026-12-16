import Foundation

extension ServerClient {
    /// Timeline spans and how far the phone has heard (`FactsBuilder`). A span replaces the one with its first page.
    public func putTimeline(source: String, _ timeline: some Encodable & Sendable) async throws {
        _ = try await send("sources/\(source)/timeline", method: "PUT", timeline)
    }

    private struct PressBody: Encodable, Sendable {
        let id: String
        let pressedAt: Date
    }

    /// Records a live short button press on the voice server so Mac ordered proof and block closure accelerate.
    public func postPress(source: String, id: String, pressedAt: Date) async throws {
        _ = try await send("sources/\(source)/presses", method: "POST", PressBody(id: id, pressedAt: pressedAt))
    }
}
