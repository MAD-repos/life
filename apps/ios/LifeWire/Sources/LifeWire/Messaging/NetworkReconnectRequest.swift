import Foundation

/// Request to `reconnect_messaging_network`: start a bridge sign-in on the phone (`network`, optional `flow`), or
/// advance one non-secret `user_input` or `display_and_wait` step.
public struct NetworkReconnectRequest: Encodable, Sendable, Equatable {
    private struct StartWire: Encodable {
        let network: String
        let flow: String?
        let loginId: String?
        let stepId: String?
        let type: String?
    }

    private struct AnswerWire: Encodable {
        let network: String
        let flow: String?
        let loginId: String?
        let stepId: String?
        let type: String?
        let answers: [String: String]
    }

    /// Network source id (for example `"whatsapp"`).
    public var network: String
    /// Optional requested login flow (`"phone"` or `"qr"`).
    public var flow: String?
    /// Active bridge login identifier when advancing a step.
    public var loginId: String?
    /// Active bridge step identifier when advancing a step.
    public var stepId: String?
    /// Active step kind (`"user_input"` or `"display_and_wait"`).
    public var type: String?
    /// Non-secret answers for a `user_input` step; omitted on the wire when empty.
    public var answers: [String: String]

    /// Creates a reconnect request payload.
    public init(
        network: String,
        flow: String? = nil,
        loginId: String? = nil,
        stepId: String? = nil,
        type: String? = nil,
        answers: [String: String] = [:]
    ) {
        self.network = network
        self.flow = flow
        self.loginId = loginId
        self.stepId = stepId
        self.type = type
        self.answers = answers
    }

    /// Builds a request that starts signing in to `network`.
    public static func start(_ network: String, flow: String? = nil) -> Self {
        Self(network: network, flow: flow)
    }

    /// Builds a request that advances `step` of `network`, optionally carrying `answers`.
    public static func answering(
        _ step: NetworkReconnectStep,
        of network: String,
        with answers: [String: String] = [:]
    ) -> Self {
        Self(
            network: network,
            loginId: step.loginId,
            stepId: step.stepId,
            type: step.type.rawValue,
            answers: answers
        )
    }

    /// Encodes only non-empty fields so strict server schema validation never sees an empty `answers` on start.
    public func encode(to encoder: any Encoder) throws {
        if answers.isEmpty {
            try StartWire(network: network, flow: flow, loginId: loginId, stepId: stepId, type: type)
                .encode(to: encoder)
        } else {
            try AnswerWire(
                network: network, flow: flow, loginId: loginId, stepId: stepId, type: type, answers: answers
            )
            .encode(to: encoder)
        }
    }
}
