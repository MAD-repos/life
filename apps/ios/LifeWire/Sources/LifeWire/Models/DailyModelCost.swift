public struct DailyModelCost: Decodable, Sendable, Equatable {
    /// `2026-11-01`, his local day.
    public let day: String
    public let meteredUsageCost: SpendAmount
}
