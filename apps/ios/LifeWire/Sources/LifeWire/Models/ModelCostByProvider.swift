public struct ModelCostByProvider: Decodable, Sendable, Equatable {
    public let provider: SpendProvider
    public let meteredUsageCost, estimatedListPriceCost: SpendAmount?
    public let tokens: Int?
    public let hasCompleteCostData: Bool
}
