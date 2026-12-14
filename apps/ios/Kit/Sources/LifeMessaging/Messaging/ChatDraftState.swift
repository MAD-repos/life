import LifeWire

/// Only an outgoing answer draws sent bubbles. Dismissals and edits settle without a send.
public enum ChatDraftState: Equatable, Sendable {
    case open(busyOption: String? = nil, blockedOption: String? = nil, failureLine: String? = nil)
    case sending(DraftDelivery, isRunning: Bool)
    case settled

    public static func of(
        draft: ChatPage.Draft, action: ActionState<ActionProof>, running: AnswerRequest?,
        lastTappedOption: String?, networkName: String?
    ) -> Self {
        let tapped: RequestForOwner.Option? = draft.options?.first { $0.id == lastTappedOption }
        switch action {
        case .idle: return .open(failureLine: draft.notSent.map { "Not sent: \($0)" })
        case .running:
            if running.map(draft.isOutgoing) ?? (tapped?.outgoing == true) {
                return .sending(DraftDelivery(action), isRunning: true)
            }
            return .open(busyOption: running?.edit == nil ? running?.options.first ?? lastTappedOption : nil)
        case .succeeded(let proof, _):
            if proof.isSent { return .sending(.sent, isRunning: false) }
            // The same ref comes back after Later expires or Undo. The server decides when it is visible.
            if case .answered(let result) = proof,
                result.leavesOpen || result.changed?.answer == "later" || result.changed?.state == "open"
            {
                return .open()
            }
            return .settled
        case .failed(let failure, _):
            // A cross-tab failure has no local tap. Use the send proof to block a blind retry.
            let inferred: Bool = failure.wrote != nil || failure.stopped != nil || failure.mayHaveHappened
            let isSend: Bool = tapped.map { $0.outgoing == true } ?? inferred
            let once: Bool = tapped.map(ChatPage.Draft.isOnce) ?? isSend
            return .open(
                blockedOption: once && !failure.canTryAgain ? tapped?.id ?? draft.sendOption : nil,
                failureLine: failure.line(sends: isSend, checking: networkName))
        }
    }
}
