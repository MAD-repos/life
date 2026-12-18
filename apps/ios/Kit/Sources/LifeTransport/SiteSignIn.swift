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

    /// Request to list saved logins matching an open sign-in card (`POST /sign-in/matches`).
    public struct MatchesRequest: Encodable, Sendable {
        public let ref: String
        public let refresh: Bool?

        public init(ref: String, refresh: Bool? = nil) { (self.ref, self.refresh) = (ref, refresh) }
    }

    /// Which Vault source holds a matched login.
    public enum MatchSource: String, UnknownTolerant, Sendable {
        case onePassword = "1password"
        case unknown
    }

    /// One saved login matching the sign-in card's exact origin. Never cached on disk.
    public struct Match: Decodable, Sendable, Equatable, Identifiable {
        public let source: MatchSource
        public let vaultId: String
        public let itemId: String
        public let itemVersion: String
        public let title: String
        public let username: String?

        public var id: String { "\(source.rawValue):\(vaultId):\(itemId)" }

        /// Label shown on the sign-in card: "Sign in with 1Password · <item> · <username>".
        public var buttonLabel: String {
            let trimmedUser = username?.trimmingCharacters(in: .whitespacesAndNewlines)
            if let trimmedUser, !trimmedUser.isEmpty {
                return "Sign in with 1Password · \(title) · \(trimmedUser)"
            }
            return "Sign in with 1Password · \(title)"
        }

        public init(
            source: MatchSource, vaultId: String, itemId: String, itemVersion: String, title: String,
            username: String?
        ) {
            (self.source, self.vaultId, self.itemId, self.itemVersion, self.title, self.username) = (
                source, vaultId, itemId, itemVersion, title, username
            )
        }
    }

    /// Matching logins for a sign-in card, plus any named provider failure so the form stays offered.
    public struct MatchesAnswer: Decodable, Sendable, Equatable {
        public let matches: [Match]
        public let error: String?

        public init(matches: [Match], error: String? = nil) { (self.matches, self.error) = (matches, error) }
    }

    /// His tap on one matched 1Password login (`POST /sign-in/1password`).
    public struct OnePasswordSignIn: Encodable, Sendable {
        public let ref: String
        public let cardVersion: String
        public let vaultId: String
        public let itemId: String
        public let itemVersion: String

        public init(ref: String, cardVersion: String, vaultId: String, itemId: String, itemVersion: String) {
            (self.ref, self.cardVersion, self.vaultId, self.itemId, self.itemVersion) = (
                ref, cardVersion, vaultId, itemId, itemVersion
            )
        }
    }
}

/// Settings → Vault 1Password connection status and connect payload (`GET /vault/1password`,
/// `POST /vault/1password/connect`, `POST /vault/1password/disconnect`). Never in `read_settings`.
public enum VaultOnePassword {
    public struct Status: Decodable, Sendable, Equatable {
        public let connected: Bool
        public let opFound: Bool
        public let opSupported: Bool
        public let opVersion: String?
        public let vaultName: String?

        public init(
            connected: Bool, opFound: Bool, opSupported: Bool, opVersion: String? = nil, vaultName: String? = nil
        ) {
            (self.connected, self.opFound, self.opSupported, self.opVersion, self.vaultName) = (
                connected, opFound, opSupported, opVersion, vaultName
            )
        }
    }

    /// Service account token sent once over the Mac link on Connect (his ruling D4). Never logged or cached.
    public struct Connect: Encodable, Sendable {
        public let token: String

        public init(token: String) { self.token = token }
    }
}
