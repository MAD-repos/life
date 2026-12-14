/// A decoded array that defaults to `[]` when the wire key is absent or `null` (e.g. from an older server).
@propertyWrapper
public struct DefaultEmpty<Element: Decodable & Sendable>: Decodable, Sendable {
    /// The decoded elements, or `[]` when absent or `null`.
    public var wrappedValue: [Element]

    /// Creates a wrapper holding `wrappedValue`.
    public init(wrappedValue: [Element] = []) { self.wrappedValue = wrappedValue }

    /// Decodes an array or defaults to `[]` when the value is `null`.
    public init(from decoder: any Decoder) throws {
        let container: any SingleValueDecodingContainer = try decoder.singleValueContainer()
        wrappedValue = container.decodeNil() ? [] : try container.decode([Element].self)
    }
}

extension DefaultEmpty: Equatable where Element: Equatable {}

extension KeyedDecodingContainer {
    // periphery:ignore - called by compiler-synthesized Decodable for @DefaultEmpty properties
    /// Decodes a `DefaultEmpty` property, defaulting to `[]` when the key is absent or `null`.
    public func decode<Element: Decodable & Sendable>(
        _ type: DefaultEmpty<Element>.Type, forKey key: Key
    ) throws -> DefaultEmpty<Element> {
        try decodeIfPresent(type, forKey: key) ?? DefaultEmpty()
    }
}
