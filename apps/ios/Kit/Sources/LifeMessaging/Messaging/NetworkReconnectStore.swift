import Foundation
import LifeTransport
import LifeWire
import Observation

/// Drives one messaging bridge reconnect step by step against `reconnect_messaging_network`.
@preconcurrency @MainActor @Observable
public final class NetworkReconnectStore {
    /// Current stage of the phone-side bridge reconnect flow.
    public enum Phase: Equatable, Sendable {
        case done
        case failed(String)
        case idle
        case sending(NetworkReconnectStep)
        case starting
        case step(NetworkReconnectStep)
        case waiting(NetworkReconnectStep)
    }

    private static let needsNoSignIn: String = #"doesn't need signing in now."#
    private static let needsNoSignInCurly: String = "doesn’t need signing in now."

    /// Network source id being reconnected (for example `"whatsapp"`).
    public let network: String
    /// Current UI phase of the reconnect flow.
    public private(set) var phase: Phase = .idle

    /// Deep link to open the messenger app on this phone after copying a pairing code or PIN.
    public var appOpenURL: URL? {
        switch network {
        case "whatsapp": URL(string: "whatsapp://")
        case "telegram": URL(string: "tg://")
        case "line": URL(string: "line://")
        default: nil
        }
    }

    private let call: @Sendable (NetworkReconnectRequest) async throws -> NetworkReconnectReply
    private let onDone: (@Sendable () async -> Void)?
    private var task: Task<Void, Never>?
    private var isStopped: Bool = false

    /// Creates a store for reconnecting `network` via `call`, invoking `onDone` once linked.
    @preconcurrency
    public init(
        network: String,
        onDone: (@Sendable () async -> Void)? = nil,
        call: @escaping @Sendable (NetworkReconnectRequest) async throws -> NetworkReconnectReply
    ) {
        self.network = network
        self.onDone = onDone
        self.call = call
    }

    /// Maps a reconnect error to its resting phase, treating an already-signed-in refusal as `.done`.
    public static func ending(_ error: any Error) -> Phase {
        switch MCPError.of(error) {
        case .refused(let why):
            let words: String = why.hasPrefix("Not done: ") ? String(why.dropFirst("Not done: ".count)) : why
            if words.hasSuffix(needsNoSignIn) || words.hasSuffix(needsNoSignInCurly) {
                return .done
            }
            return .failed(words)
        case .offline:
            return .failed("This iPhone has no internet connection.")
        case .unreachable, .timedOut, .streamDropped:
            return .failed("Your computer isn’t answering right now. Try again.")
        case .notPaired:
            return .failed("This phone isn’t paired with your computer.")
        case .wrongCode:
            return .failed("That code didn’t match, or it expired. Try again.")
        case .failed(let why):
            return .failed(why)
        case .gone:
            return .failed("That sign-in expired. Try again.")
        case .cancelled:
            return .idle
        }
    }

    /// Starts (or restarts) a sign-in flow for `network`, optionally overriding `flow` (`"phone"` or `"qr"`).
    public func start(flow: String? = nil) {
        task?.cancel()
        isStopped = false
        phase = .starting
        task = Task { await run(.start(network, flow: flow)) }
    }

    /// Submits non-secret form answers for the active `user_input` step.
    public func submit(_ answers: [String: String]) {
        guard case .step(let step) = phase else { return }
        task?.cancel()
        isStopped = false
        phase = .sending(step)
        task = Task { await run(.answering(step, of: network, with: answers)) }
    }

    /// Cancels any active request or `display_and_wait` poll when the user leaves the page.
    public func stop() {
        isStopped = true
        task?.cancel()
        task = nil
    }

    /// Runs one exchange (and any follow-up `display_and_wait` polls) to a resting state.
    public func run(_ first: NetworkReconnectRequest) async {
        var request: NetworkReconnectRequest = first
        var retriedStreamDrop: Bool = false
        while !isStopped, !Task.isCancelled {
            do {
                let reply: NetworkReconnectReply = try await call(request)
                retriedStreamDrop = false
                if isStopped || Task.isCancelled { return }
                guard let next: NetworkReconnectRequest = await apply(reply) else { return }
                request = next
            } catch {
                if isStopped || Task.isCancelled { return }
                if shouldRetry(error, alreadyRetried: retriedStreamDrop) {
                    retriedStreamDrop = true
                    continue
                }
                await finishWith(error)
                return
            }
        }
    }

    /// Instructions tailored for reconnecting from this phone.
    public func waitingInstructions(for step: NetworkReconnectStep) -> String? {
        if let display = step.display {
            switch (network, display.type) {
            case ("whatsapp", .code):
                return
                    "Copy this code, then open WhatsApp → Settings → Linked Devices → Link a Device → Link with phone number instead."
            case ("whatsapp", .qrCode):
                return "Scan this code from WhatsApp on another device (Settings → Linked Devices → Link a Device)."
            case ("telegram", .qrCode):
                return "Scan this code from Telegram on another device (Settings → Devices → Link Desktop Device)."
            default:
                break
            }
        }
        return step.instructions
    }

    /// Label for switching between supported phone flows (`phone` <-> `qr`).
    public func alternateFlowLabel(for flow: String) -> String {
        switch flow {
        case "qr": "Use QR code instead"
        case "phone": "Use phone number instead"
        default: "Try another way"
        }
    }

    private func shouldRetry(_ error: any Error, alreadyRetried: Bool) -> Bool {
        if case .waiting = phase, MCPError.of(error) == .streamDropped, !alreadyRetried {
            return true
        }
        return false
    }

    private func finishWith(_ error: any Error) async {
        phase = Self.ending(error)
        if phase == .done {
            await onDone?()
        }
    }

    private func apply(_ reply: NetworkReconnectReply) async -> NetworkReconnectRequest? {
        switch reply {
        case .done:
            phase = .done
            await onDone?()
            return nil
        case .step(let step) where step.type == .displayAndWait:
            phase = .waiting(step)
            return .answering(step, of: network)
        case .step(let step) where step.type == .unknown:
            phase = .failed("This sign-in step needs a newer Life app. Update Life, then try again.")
            return nil
        case .step(let step):
            phase = .step(step)
            return nil
        case .waiting:
            guard case .waiting(let step) = phase else {
                phase = .failed("Life’s sign-in response couldn’t be read.")
                return nil
            }
            return .answering(step, of: network)
        }
    }

    deinit {
        // Explicit deinitializer for SwiftLint `required_deinit`.
    }
}
