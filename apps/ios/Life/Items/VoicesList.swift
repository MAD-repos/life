import LifeThreadState
import LifeWire
import LifeUI
import SwiftUI

/// The voices page's way in (his pick of 18 Dec 2026): every voice waiting, each row Life's question about it and one
/// line of why, or where and when it was heard. Nothing ticked, nothing answered here: a row opens that voice, and
/// "One by one" goes through them all. Under them, what he named since the app started.
struct VoicesList: View {
    /// The voices he answered that no longer wait, oldest first.
    let named: [ThreadRequests.NamedVoice]
    /// When a moment was heard ("Wed at 16:24").
    let heard: (RequestForOwner.Clip) -> String?
    let open: (String) -> Void
    let oneByOne: () -> Void
    @Environment(LifeStore.self) private var life
    @Environment(\.dismiss) private var dismiss

    private var waiting: [RequestForOwner] { life.cards.voiceAsks.compactMap(\.requestForOwner) }

    var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.l) {
            if waiting.isEmpty {
                NoticeBlock(
                    title: "All voices named",
                    message: named.isEmpty ? "Nothing left to name right now." : nil,
                    isSettled: true,
                    mark: .tick
                )
            } else {
                VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
                    Text(waiting.count == 1 ? "Name one voice" : "Name \(waiting.count) voices")
                        .font(.header)
                        .foregroundStyle(Palette.fg)
                    Text(waiting.count == 1 ? "Tap it to listen" : "Tap one, or go one by one")
                        .font(.line)
                        .foregroundStyle(Palette.muted)
                }
                VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
                    ForEach(waiting, id: \.ref) { voice in
                        ChatLinkRow(
                            title: voice.question.isEmpty ? "Who is this?" : voice.question,
                            face: .mark(.wave),
                            detail: detail(voice),
                            accessibilityID: AID.voicesListRow(voice.ref)
                        ) { open(voice.ref) }
                    }
                }
            }

            if waiting.count > 1 {
                Button("One by one", action: oneByOne)
                    .buttonStyle(.pill(.filled))
                    .identified(AID.voicesOneByOne)
            } else if waiting.isEmpty {
                Button(PhoneCopy.backToChat) { dismiss() }
                    .buttonStyle(.pill(.quiet))
            }

            if !named.isEmpty {
                VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
                    Text("Named just now").font(.line).foregroundStyle(Palette.muted)
                    ForEach(named, id: \.ref) { voice in namedRow(voice) }
                }
                .padding(.top, Metrics.Spacing.xl - Metrics.Spacing.l)  // a section apart, not under the button
            }
        }
    }

    /// Life's reason for its guess, else the conversation it was heard in, then when.
    private func detail(_ voice: RequestForOwner) -> String? {
        let latest = voice.clips.max { ($0.at ?? .distantPast) < ($1.at ?? .distantPast) }
        let guess = voice.suggestedParty.flatMap { party in
            voice.voiceGuesses?.first { $0.person.ref == party.ref }?.why
        }.map { $0.hasSuffix(".") ? String($0.dropLast()) : $0 }
        let line = [guess ?? latest?.conversation, latest.flatMap(heard)].compactMap(\.self)
        return line.isEmpty ? nil : line.joined(separator: " · ")
    }

    /// A voice he answered: a sage tick, who he said it is, and when it was heard.
    private func namedRow(_ voice: ThreadRequests.NamedVoice) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Metrics.Spacing.s) {
            Glyph(.tick, size: 14).foregroundStyle(Palette.ok).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Metrics.Spacing.optical) {
                Text(voice.who).font(.threadBody).foregroundStyle(Palette.fg)
                if let when = voice.heard.flatMap(heard) {
                    Text([voice.heard?.conversation, when].compactMap(\.self).joined(separator: " · "))
                        .font(.line).foregroundStyle(Palette.muted)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(AID.voicesNamed(voice.ref))
    }
}
