import Foundation

extension ServerClient {
    /// One turn's clip, so a cited sentence plays; 404 when no live conversation holds it.
    public func turnClip(job: UUID, turn: Int) async throws -> TurnClip {
        var request = try request("turns/clip")
        request.url?.append(queryItems: [
            URLQueryItem(name: "jobId", value: lower(job)), URLQueryItem(name: "turnIndex", value: "\(turn)"),
        ])
        return try decode(TurnClip.self, try await send(request))
    }

    /// One recorded conversation, so a cited one plays whole; 404 for an id the voice server doesn't hold (an
    /// imported conversation's).
    public func recordedConversation(_ id: UUID) async throws -> RecordedConversation {
        try decode(RecordedConversation.self, try await send(try request("conversations/\(lower(id))")))
    }
}
