import LifeWire
import SwiftUI

/// A card's body, the same in the app and the expanded notification, which differ only by their slots: `people` (the
/// app's read-along clips, voice chips, network identity and person cards), `link` (the app's `LinkCard`, the
/// notification's rows) and `bankApp` (the app's, which opens it). One order: people, the card's words (`cardWords`),
/// its needs (`needParts`), its bank app, what a tap leads to (`needsFoot`), its plan.
public struct RequestCard<People: View, Link: View, Bank: View>: View {
    let requestForOwner: RequestForOwner
    let people: People
    let link: (RequestForOwner.Need) -> Link
    let bankApp: (BankApp) -> Bank

    public init(
        requestForOwner: RequestForOwner, @ViewBuilder people: () -> People,
        @ViewBuilder link: @escaping (RequestForOwner.Need) -> Link, @ViewBuilder bankApp: @escaping (BankApp) -> Bank
    ) {
        (self.requestForOwner, self.people, self.link, self.bankApp) = (requestForOwner, people(), link, bankApp)
    }

    public var body: some View {
        // Nothing to show takes no room: an empty stack would still take its gap on the page.
        Group(subviews: parts) { parts in
            if !parts.isEmpty { VStack(alignment: .leading, spacing: Metrics.Spacing.m) { parts } }
        }
    }

    @ViewBuilder private var parts: some View {
        people
        ForEach(Array(requestForOwner.cardWords.enumerated()), id: \.offset) { _, word in
            switch word {
            case .goal(let goal): MarkdownView(text: goal, paragraph: .body15, tone: Palette.fg)
            case .sentence(let markdown): AskSentence(markdown: markdown)
            case .said(let said): SaidMessage(text: said.text, line: said.line().nilIfEmpty)
            }
        }
        ForEach(Array(requestForOwner.needParts.enumerated()), id: \.offset) { _, part in
            switch part {
            case .payCode(let code, let rows):
                PayCodeBox(code: code)
                if !rows.isEmpty { NeedRows(rows: rows) }
            case .link(let need): link(need)
            case .event(let rows): EventBox(rows: rows)
            case .spend(let line): SpendLine(line: line)
            case .amount(let row):
                if case .copy(let figure, _)? = row.action {
                    AmountBox(text: row.text, copy: figure)
                } else {
                    AmountBox(text: row.text)
                }
            case .rows(let rows): NeedRows(rows: rows)
            }
        }
        if let app = requestForOwner.bankApp { bankApp(app) }
        if let foot = requestForOwner.needsFoot { AskFoot(text: foot) }
        if requestForOwner.isPlan == true, !requestForOwner.planSteps.isEmpty {
            PlanSentence(steps: requestForOwner.planSteps)
        }
    }
}

extension RequestCard where People == EmptyView, Link == NeedRows, Bank == EmptyView {
    /// The notification's body: its links as rows, no people to pick, no bank app (an extension opens no app).
    public init(requestForOwner: RequestForOwner) {
        self.init(
            requestForOwner: requestForOwner, people: { EmptyView() }, link: { NeedRows(rows: $0.rows) },
            bankApp: { _ in EmptyView() })
    }
}
