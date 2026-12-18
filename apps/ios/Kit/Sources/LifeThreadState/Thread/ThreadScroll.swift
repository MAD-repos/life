import Foundation
import Observation

/// The latest navigation intent, independent of when answers or notification reads finish.
public struct ThreadScroll: Equatable, Sendable {
    public enum Target: Equatable, Sendable {
        case follow(UUID?), pendingFocus, focus(String), row(UUID), resumeFollowing
    }
    public enum Destination: Equatable, Sendable { case bottom, offset(Double) }
    public struct Frame: Equatable, Sendable {
        public let top, height: Double
        public init(top: Double, height: Double) { (self.top, self.height) = (top, height) }
    }
    public struct Move: Equatable, Sendable {
        public let request: UUID
        public let destination: Destination
    }
    /// A single-use scroll jump (such as collapsing a section back to its header) that clears as soon as it lands
    /// without dropping the thread's underlying `target`.
    public struct OneShot: Equatable, Sendable {
        public let request: UUID
        public let id: String
    }

    public private(set) var request = UUID()
    public private(set) var target: Target = .follow(nil)
    public private(set) var oneShot: OneShot?
    public var paused = false

    public init() {}

    public mutating func go(_ target: Target) {
        self = Self()
        self.target = target
    }

    /// Requests a single scroll to `id` without replacing `target`; clears once `didRequest(_:)` reports the scroll
    /// was requested or when the owner drags (`pause()`).
    public mutating func scrollOnce(to id: String) {
        oneShot = OneShot(request: UUID(), id: id)
    }

    /// The owner started dragging: pause auto-follow and drop any pending one-shot jump so a lost frame can never
    /// freeze following or jump later.
    public mutating func pause() {
        paused = true
        oneShot = nil
    }

    /// Clears a one-shot scroll once the scroll view requests it so subsequent layout changes never jump back.
    public mutating func didRequest(_ move: Move) {
        guard oneShot?.request == move.request else { return }
        oneShot = nil
        paused = true
    }

    /// A notification read may resolve only the request that started it.
    public mutating func resolve(_ ref: String?, request: UUID) {
        guard self.request == request, target == .pendingFocus else { return }
        target = ref.map(Target.focus) ?? .resumeFollowing
    }

    public func answerID(latest: UUID?) -> UUID? {
        switch target {
        case .follow(let id): id ?? latest
        case .pendingFocus, .resumeFollowing: latest
        default: nil
        }
    }

    public func move(latest: UUID?, frame: Frame?, viewport: Double) -> Move? {
        if let oneShot {
            guard let frame else { return nil }
            return Move(request: oneShot.request, destination: .offset(frame.top))
        }
        guard !paused else { return nil }
        let destination: Destination
        switch target {
        case .pendingFocus: return nil
        case .focus, .row:
            guard let frame else { return nil }
            destination = .offset(frame.top)
        case .follow, .resumeFollowing:
            let id = answerID(latest: latest)
            if let frame, viewport > 0, frame.height >= viewport {
                destination = .offset(frame.top)
            } else if let id, id != latest {
                guard let frame else { return nil }
                destination = .offset(max(0, (frame.top + frame.height) - viewport))
            } else {
                destination = .bottom
            }
        }
        return Move(request: request, destination: destination)
    }

    /// A missed notification leaves the viewport in place; following resumes on subsequent content changes.
    public func destination(of move: Move?, after previous: Move?) -> Destination? {
        guard let move else { return nil }
        if oneShot?.request == move.request { return move.destination }
        guard target != .resumeFollowing || previous?.request == move.request else { return nil }
        return move.destination
    }
}
