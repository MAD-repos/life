import LifeNavigation
import LifeWire
import Foundation

extension DraftLanding where Landing == NotifiedDraft {
    /// Where the tap goes on now; nil while it resolves or waits for reach (spec §9.1: a card out of reach waits too).
    /// A card the read couldn't give, gone or ended, opens as every notified card does, whose page says why.
    public var end: NotifiedDraft? {
        switch state {
        case .landed(let to): to
        case .gone, .ended: .card
        case .resolving, .outOfReach: nil
        }
    }
}
