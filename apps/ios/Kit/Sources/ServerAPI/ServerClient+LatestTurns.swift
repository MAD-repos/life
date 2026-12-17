import Foundation

extension ServerClient {
    /// What was heard last and how far it got, for the Pendant's page: a passing view, read again while it is on screen
    /// and kept nowhere. Gives up soon, so a computer out of reach shows as one.
    public func latestTurns() async throws -> LatestTurns {
        var request = try request("turns/latest")
        request.timeoutInterval = 8
        return try decode(LatestTurns.self, try await send(request))
    }
}
