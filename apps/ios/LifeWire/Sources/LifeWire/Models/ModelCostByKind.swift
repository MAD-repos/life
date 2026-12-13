public struct ModelCostByKind: Decodable, Sendable, Equatable {
    public let kind: SpendKind
    public let meteredUsageCost, estimatedListPriceCost: SpendAmount?
    public let tokens: Int?
}
