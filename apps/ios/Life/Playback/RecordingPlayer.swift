import LifeUI
import LifeWire
import ServerAPI
import SwiftUI

/// A cited recording's Play, above what Life says of it (an answer's `life:` link, unfolded or opened): a turn plays as
/// a read-along of its words (`ReadAlong`), a recorded conversation whole, its jobs one after another, with its length
/// and speed. Both come from the paired voice server (`PlaybackStore.turnClip`, `conversationSpans`); while that is
/// unpaired, unreachable or holds no audio for it, nothing shows and the words stay as they are.
struct RecordingPlayer: View {
    let recording: RecordingRef

    private enum Loaded: Equatable {
        case loading, none
        case turn(ReadAlongSource)
        case conversation([RecordingSpan])
    }

    @Environment(PlaybackStore.self) private var playback
    @AppStorage(SpeedPill.key) private var speed: Double = 1
    @State private var loaded = Loaded.loading
    @State private var isFetching = false
    @State private var failed = false
    @State private var fetch: Task<Void, Never>?

    private var id: String {
        switch recording {
        case .turn(let job, let index): "turn-\(job.uuidString)-\(index)"
        case .conversation(let conversation): "conversation-\(conversation.uuidString)"
        }
    }
    private var isCurrent: Bool { playback.playingID == id }
    private var isPlaying: Bool { isCurrent && playback.isPlaying }

    var body: some View {
        // A stack, never a bare `Group`: its task runs while nothing has loaded yet (an empty view runs none).
        VStack(alignment: .leading, spacing: Metrics.Spacing.zero) {
            switch loaded {
            case .loading, .none: EmptyView()
            case .turn(let source): ReadAlong(source: source).padding(.bottom, Metrics.Spacing.m)
            case .conversation(let spans): conversation(spans).padding(.bottom, Metrics.Spacing.m)
            }
        }
        .task(id: recording) { await load() }
        .onDisappear {
            fetch?.cancel()
            if isCurrent { playback.stop() }
        }
    }

    private func load() async {
        switch recording {
        case .turn(let job, let index):
            loaded = await playback.turnClip(job: job, turn: index).map(Loaded.turn) ?? .none
        case .conversation(let conversation):
            loaded = await playback.conversationSpans(conversation).map(Loaded.conversation) ?? .none
        }
    }

    private func conversation(_ spans: [RecordingSpan]) -> some View {
        let seconds = spans.reduce(0) { $0 + $1.to - $1.from }
        return HStack(alignment: .center, spacing: Metrics.Spacing.m) {
            Button {
                if isPlaying {
                    playback.pause()
                } else if isCurrent {
                    playback.resume()
                } else {
                    begin(spans)
                }
            } label: {
                Group {
                    if isFetching {
                        Spinner(size: .small)
                    } else if failed {
                        Image(systemName: "exclamationmark").font(.lineStrong)
                    } else {
                        Image(systemName: isPlaying ? "pause.fill" : "play.fill").font(.lineStrong)
                    }
                }
                .foregroundStyle(failed ? Palette.flag : Palette.fg)
                .frame(width: Metrics.Spacing.xl, height: Metrics.ratingMark)
                .frame(minWidth: Metrics.tapTarget, minHeight: Metrics.tapTarget)
            }
            .buttonStyle(.plain).disabled(isFetching)
            .accessibilityLabel(
                isFetching
                    ? "Loading the recording"
                    : failed ? "Couldn’t load it. Try again" : isPlaying ? GlanceCopy.pause : GlanceCopy.play)
            VStack(alignment: .leading, spacing: Metrics.Spacing.zero) {
                Text("The recording").font(.line).fontWeight(.semibold).foregroundStyle(Palette.fg)
                Text(
                    Duration.seconds(seconds).formatted(
                        .time(pattern: seconds >= 3600 ? .hourMinuteSecond : .minuteSecond))
                )
                .font(.meta).monospacedDigit().foregroundStyle(Palette.muted)
            }
            Spacer(minLength: Metrics.Spacing.zero)
            SpeedPill(speed: $speed) { if isCurrent { playback.setRate(Float($0)) } }
        }
        .padding(.horizontal, Metrics.Spacing.s)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(Palette.tint)
    }

    private func begin(_ spans: [RecordingSpan]) {
        guard !isFetching else { return }
        isFetching = true
        failed = false
        fetch = Task {
            let played = await playback.play(spans, id: id)
            isFetching = false
            guard !Task.isCancelled else {
                // Folded away while it loaded: nothing plays with no control on screen.
                if played, isCurrent { playback.stop() }
                return
            }
            if played { playback.setRate(Float(speed)) } else { failed = true }
        }
    }
}
