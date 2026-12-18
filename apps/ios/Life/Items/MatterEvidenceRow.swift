import LifeWire
import LifeUI
import SwiftUI

struct MatterEvidenceRow: View {
    let source: Matter.EvidenceSource
    let formatTime: (Date) -> String

    private var sourceMeta: String {
        let speaker = source.isFromOwner ? "You" : nil
        let channel = source.channel.map { NetworkName.name($0) }
        return [speaker, channel, formatTime(source.at)].compactMap(\.self).joined(separator: " · ")
    }

    var body: some View {
        HStack(alignment: .top, spacing: Metrics.Spacing.m) {
            Capsule()
                .fill(Palette.muted)
                .frame(width: Metrics.Spacing.xs / 2)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
                if let quote = source.quote?.trimmingCharacters(in: .whitespacesAndNewlines), !quote.isEmpty {
                    Text("“\(quote)”")
                        .font(.body15)
                        .foregroundStyle(Palette.fg)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    Text(source.ref)
                        .font(.codeInline)
                        .foregroundStyle(Palette.fg)
                }
                if !sourceMeta.isEmpty {
                    Text(sourceMeta)
                        .font(.meta)
                        .foregroundStyle(Palette.muted)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
