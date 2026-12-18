import Foundation

/// Where a draft's answer bar stands (`DraftAnswerBar`), the one state machine every surface shares: from his tap (the
/// option he picked), the card's answer action, whether Life is redrafting it and whether its Later holds it.
public enum DraftBarState: Sendable, Equatable {
    /// Every answer: Send, Later, I'll handle it, Edit, •••; `failure` says why his last tap didn't go.
    case open(failure: String?)
    /// They wrote again: a non-tappable "Updating reply…" in Send's place; Later and I'll handle it stay.
    case redrafting
    /// His Later holds it: when it comes back, and no answer until then.
    case later(until: Date?)
    /// His tap on an answer that sends nothing, under way: its pill spins, the others wait.
    case busy(option: String)
    /// His Send, under way: the draft says each step (`DraftView`'s line); nothing to tap.
    case sending
    /// His answer is done: sent (bare "✓ Sent" under the draft), or settled with no send. Nothing to tap.
    case done
    /// His Send may have gone: never a second Send, only looking or copying (the draft's line offers them).
    case mayHaveGone

    /// The bar's state: `tapped` is the option he tapped on this screen (nil: none yet), `send` the card's outgoing
    /// option, `action` the card's answer action as it stands.
    public static func of(
        action: ActionState<ActionProof>, tapped: String?, send: String?, isRedrafting: Bool,
        laterUntil: Date? = nil, isAnswerable: Bool = true
    ) -> Self {
        let isSend = tapped != nil && tapped == send
        if let tapped {
            switch action {
            case .running: return isSend ? .sending : .busy(option: tapped)
            case .idle: return isSend ? .sending : .busy(option: tapped)
            case .succeeded:
                if isSend { return DraftDelivery(action) == .sent ? .done : .mayHaveGone }
                return tapped == OwnerRequestNotification.later ? .later(until: laterUntil) : .done
            case .failed(let failure, _):
                if isSend {
                    switch DraftDelivery(action) {
                    case .sent: return .done
                    case .mayHaveGone: return .mayHaveGone
                    case .partlySent, .handed, .notSent: break
                    }
                }
                if failure.wrote != nil, failure.stopped == nil, isRedrafting { return .redrafting }
                return .open(failure: failure.reason)
            }
        }
        if let laterUntil { return .later(until: laterUntil) }
        if !isAnswerable { return .done }
        return isRedrafting ? .redrafting : .open(failure: nil)
    }

    /// Whether Send shows and can be tapped.
    public var canSend: Bool { if case .open = self { true } else { false } }
    /// Whether Later and "I'll handle it" show.
    public var showsAnswers: Bool {
        switch self {
        case .open, .redrafting, .busy: true
        case .later, .sending, .done, .mayHaveGone: false
        }
    }
}

/// When a Later brings a card back, in his words: "today 18:00", "tomorrow 9:00", "Mon 9:00" (or "9:00 AM" where his
/// phone uses a 12-hour clock). The one formatter of every "Back …" line: under Later, the put-off draft, the card.
public enum LaterWords {
    public static func back(
        _ until: Date, now: Date, calendar: Calendar = .autoupdatingCurrent, locale: Locale = .autoupdatingCurrent
    ) -> String {
        let time = until.formatted(Date.FormatStyle(locale: locale, timeZone: calendar.timeZone).hour().minute())
        if calendar.isDate(until, inSameDayAs: now) { return "today \(time)" }
        if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now),
            calendar.isDate(until, inSameDayAs: tomorrow)
        {
            return "tomorrow \(time)"
        }
        let day = until.formatted(Date.FormatStyle(locale: locale, timeZone: calendar.timeZone).weekday(.abbreviated))
        return "\(day) \(time)"
    }

    /// The whole line: "Back tomorrow 9:00".
    public static func backLine(
        _ until: Date, now: Date, calendar: Calendar = .autoupdatingCurrent, locale: Locale = .autoupdatingCurrent
    ) -> String {
        "Back \(back(until, now: now, calendar: calendar, locale: locale))"
    }
}
