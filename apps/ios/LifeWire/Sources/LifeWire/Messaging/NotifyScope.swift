/// Notification precedence is chat, person, then network.
public enum NotifyScope: Hashable, Sendable {
    /// A `person:` ref.
    case person(String)
    /// A network, by its source name.
    case source(String)

    /// The scope a change of marks names it by.
    public var marksScope: ChatMarksChange.Scope {
        switch self {
        case .person(let person): .person(person)
        case .source(let source): .source(source)
        }
    }
}
