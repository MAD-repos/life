import AVFAudio
import Accessibility
import FieldDictation
import LifeUI
import SwiftUI

struct DictationKeys: View {
    let dictation: Dictation
    let hasWords: Bool
    let send: (() -> Void)?
    let start: () -> Void
    var isCard = false
    var stop: (() -> Void)?

    @State private var press: DictationPress

    init(
        dictation: Dictation, hasWords: Bool, send: (() -> Void)?, start: @escaping () -> Void, isCard: Bool = false,
        stop: (() -> Void)? = nil
    ) {
        (self.dictation, self.hasWords, self.send, self.start) = (dictation, hasWords, send, start)
        self.isCard = isCard
        self.stop = stop
        _press = State(initialValue: DictationPress(canSend: send != nil))
    }

    var body: some View {
        let gap: CGFloat = isCard ? Metrics.Spacing.xs : Metrics.Spacing.s
        GlassEffectContainer(spacing: gap) {
            HStack(spacing: gap) {
                DictationMic(dictation: dictation, press: $press, start: start, isCard: isCard)
                if let stop, dictation.phase == .rest {
                    StopKey(stop: stop)
                } else if let send {
                    // Off while a run's words are written: they land first.
                    SendKey(
                        dictation: dictation,
                        isLit: (isRunning || hasWords && dictation.phase == .rest) && !press.isArmed,
                        send: send, isCard: isCard)
                }
            }
        }
    }

    private var isRunning: Bool { dictation.phase == .starting || dictation.phase == .listening }
}

/// Stop, while Life works: one solid `fg` disc with a square in it, in the place of the keys.
private struct StopKey: View {
    let stop: () -> Void

    var body: some View {
        Button(action: stop) {
            Glyph(.stop, size: 14).foregroundStyle(Palette.on).frame(
                width: Metrics.ratingMark, height: Metrics.ratingMark
            )
            .background(Palette.fg, in: .circle)
            .frame(minWidth: Metrics.tapTarget, minHeight: Metrics.tapTarget)
            .contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityLabel(GlanceCopy.stop)
    }
}
