import Foundation
import Wire

public enum AgentStatus: String, UnknownTolerant, Sendable {
    case running, waiting, stopped, ended
    case handedOver = "handed_over"
    case unknown
}

/// A T3 option's value (`ModelSelection.options[].value`): one of its choices' ids, or on or off.
public enum SelectionValue: Codable, Sendable, Equatable, Hashable {
    case string(String)
    case bool(Bool)

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let isOn = try? c.decode(Bool.self) {
            self = .bool(isOn)
        } else {
            self = .string(try c.decode(String.self))
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let value): try c.encode(value)
        case .bool(let isOn): try c.encode(isOn)
        }
    }

    /// The value as a choice's id (`on` or `off` for a switch).
    public var id: String {
        switch self {
        case .string(let value): value
        case .bool(let isOn): isOn ? "on" : "off"
        }
    }
}

/// One option of a T3 selection, as T3 names it: its id and its value.
public struct SelectionOption: Codable, Sendable, Equatable, Hashable {
    public let id: String
    public let value: SelectionValue

    public init(id: String, value: SelectionValue) {
        self.id = id
        self.value = value
    }
}

/// What an agent can run on now, as T3 offers it (`read_registered_agents`' `choices`): an instance, its models and
/// their options. Life names no provider: the phone shows these as they come.
public struct AgentChoice: Decodable, Sendable, Equatable {
    public struct Option: Decodable, Sendable, Equatable {
        public struct Value: Decodable, Sendable, Equatable {
            public let id, label: String
            public let isDefault: Bool?
        }

        public let id, label, type: String
        /// `reasoning` or `mode` when T3 says what the option is for.
        public let role: String?
        public let values: [Value]?
    }

    public struct Model: Decodable, Sendable, Equatable {
        public let id, name: String
        public let isDefault: Bool?
        public let options: [Option]

        /// Its reasoning option with its values, the one an agent's page offers as pills.
        public var reasoning: Option? { options.first { $0.role == "reasoning" && !($0.values ?? []).isEmpty } }
    }

    public let instanceId, label: String
    public let models: [Model]
}

extension [AgentChoice] {
    /// Instance `instanceId`'s words, else the id itself (an instance T3 no longer offers).
    public func label(of instanceId: String) -> String { first { $0.instanceId == instanceId }?.label ?? instanceId }
}

public struct RegisteredAgent: Decodable, Sendable, Equatable, Identifiable {
    public struct Wait: Decodable, Sendable, Equatable {
        public let reason: String
        public let until: Date
        public let isDefault: Bool
    }

    public enum Role: String, UnknownTolerant, Sendable {
        case main
        case siri
        case unknown
    }

    public struct Matter: Decodable, Sendable, Equatable {
        public let id: String
        public let name: String
        public let status: MatterStatus
    }

    public struct RuntimeSwitch: Decodable, Sendable, Equatable {
        public enum Phase: String, UnknownTolerant, Sendable {
            case starting, waiting, done, failed
            case unknown
        }

        public let ask, to: String
        public let phase: Phase
        public let reason: String?
        public let at: Date?
    }

    public enum RuntimeSwitchStatus: Equatable, Sendable {
        case idle, moving
        case failed(String)
    }

    public let id, title: String
    public let status: AgentStatus
    public let runtime: String
    public let link: String?
    public let notes: String
    public let outcome: String?
    /// Why its first turn never began (it was ended); nil when it began.
    public let notStarted: String?
    /// Its standing role (`main`), or nil for any worker.
    public let role: Role?
    /// The matter its first anchor finds, when its subject is one (not in a matter's own `agents`).
    public let matter: Matter?
    public let wait: Wait?
    public let statusSince: Date?
    public let wakesOn: [WakeLine]
    public let amber: [String]
    /// Whether it does its job, in plain words (`agentHealthOf`); nil from an older Life.
    public let health: AgentHealth?
    public let name, model: String?
    /// The T3 options it runs with (`ModelSelection.options`); nil when it takes its instance's own.
    public let options: [SelectionOption]?
    /// The branch its folder has checked out (a coding worker's worktree), whatever its runtime; nil when none.
    public let branch: String?
    public let runtimeSwitch: RuntimeSwitch?

    private enum CodingKeys: String, CodingKey {
        case id, title, status, runtime, link, notes, outcome, notStarted, role, matter, wait, statusSince, wakesOn,
            amber, health, name, model, options, branch
        case runtimeSwitch = "switch"
    }

    /// Ended or handed over: it holds nothing, and its matter can start another.
    public var isOver: Bool { status == .ended || status == .handedOver }
    /// Stopped by him: his Settings reads it "Stopped", anything else not over "Active".
    public var isStopped: Bool { status == .stopped }

    /// Ignore stale receipts and fail pending switches when the helper stops.
    public func switchStatus(pendingAsk: String?, isAgentServiceAvailable: Bool = true)
        -> (status: RuntimeSwitchStatus, clearPending: Bool)
    {
        if !isAgentServiceAvailable {
            let wasMoving: Bool = pendingAsk != nil || runtimeSwitch?.phase == .starting
            return (wasMoving ? .failed("Life isn’t running your agents.") : .idle, pendingAsk != nil)
        }
        if let pendingAsk {
            guard let sw = runtimeSwitch, sw.ask == pendingAsk else { return (.moving, false) }
            switch sw.phase {
            case .starting: return (.moving, false)
            case .waiting, .done, .unknown: return (.idle, true)
            case .failed: return (.failed(sw.reason ?? "Could not switch runtime."), true)
            }
        }
        return (runtimeSwitch?.phase == .starting ? .moving : .idle, false)
    }
}

public struct RegisteredAgents: Decodable, Sendable, Equatable, VersionedRead {
    public let version: String?

    private enum CodingKeys: String, CodingKey {
        case version = "version", agents = "agents", health = "health", helper = "helper", why = "why"
        case agentServiceState = "agentService", choices = "choices"
    }
    public enum AgentServiceState: String, UnknownTolerant, Sendable {
        case ok, off, unreadable
        case unknown
    }

    public enum Helper: String, UnknownTolerant, Sendable {
        case running
        case notRunning = "not running"
        case unknown
    }

    public let agents: [RegisteredAgent]
    public let agentServiceState: AgentServiceState
    public let health: AgentHealth?
    public let helper: Helper
    public let why: String?
    /// What his agents can run on now, from T3's catalog; empty before Life first read it.
    public let choices: [AgentChoice]
}

/// Agent or service problems, most urgent first.
public struct AgentHealth: Decodable, Sendable, Equatable {
    public enum Verdict: String, UnknownTolerant, Sendable {
        case fine, attention, broken
        case unknown
    }

    public let verdict: Verdict
    public let why: [String]
}
