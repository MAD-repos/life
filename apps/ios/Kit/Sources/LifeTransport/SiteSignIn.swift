import Wire
import Foundation

/// His card's sign-in form (his ruling D1 of 17 Dec 2026): `POST /sign-in` with the card, the version his form showed,
/// the account and his password; `POST /sign-in/code` with a one-use code when the site asks one. Both go to his Mac
/// alone, which hands them to Life's sign-in browser for the card's site and keeps nothing. The answer is what the site
/// showed; Life answers the card itself once it shows him signed in.
public enum SiteSignIn {
    /// The form as he sends it. Never logged, never kept: it lives only for the one request.
    public struct Form: Encodable, Sendable {
        public let ref: String
        public let cardVersion: String
        public let account: String?
        public let password: String

        public init(ref: String, cardVersion: String, account: String?, password: String) {
            (self.ref, self.cardVersion, self.account, self.password) = (ref, cardVersion, account, password)
        }
    }

    /// A one-use code for a sign-in waiting on one.
    public struct Code: Encodable, Sendable {
        public let ref: String
        public let code: String

        public init(ref: String, code: String) { (self.ref, self.code) = (ref, code) }
    }

    /// What the site showed after it: signed in, a code asked, refused, or a page Life can't read.
    public enum Outcome: String, UnknownTolerant, Sendable {
        case signedIn, codeNeeded, failed
        case unknown
    }

    /// The Mac's answer: the outcome and why, in Life's words with no secret in them.
    public struct Answer: Decodable, Sendable, Equatable {
        public let outcome: Outcome
        public let why: String

        public init(outcome: Outcome, why: String) { (self.outcome, self.why) = (outcome, why) }
    }
}
