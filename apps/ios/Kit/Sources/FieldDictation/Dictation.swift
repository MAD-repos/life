import Foundation
import Observation
import ServerAPI

/// One microphone run. Closing it returns the complete PCM or Ogg Opus recording.
public struct DictationRun: Sendable {
    public let level: @MainActor () -> Float
    public let finish: @MainActor () async throws -> Data
    public let previewAudio: (@MainActor () throws -> Data?)?
    public let incrementalPreviewAudio: (@MainActor () throws -> Data?)?
    public let recoveryID: UUID?

    public init(
        level: @escaping @MainActor () -> Float,
        previewAudio: (@MainActor () throws -> Data?)? = nil,
        incrementalPreviewAudio: (@MainActor () throws -> Data?)? = nil,
        recoveryID: UUID? = nil,
        finish: @escaping @MainActor () async throws -> Data
    ) {
        (self.level, self.finish, self.previewAudio, self.incrementalPreviewAudio, self.recoveryID) = (
            level, finish, previewAudio, incrementalPreviewAudio, recoveryID
        )
    }
}

/// One recording per run. Composer previews stay separate from the complete transcript at pause.
/// Recovery audio stays on disk until `confirmLanded(_:)` confirms insertion into the destination draft or the user
/// explicitly cancels/discards.
@MainActor @Observable
public final class Dictation {
    public enum Phase: Equatable { case rest, starting, listening, writing }
    public enum PreviewStrategy: Equatable, Sendable { case none, accumulated, incremental }

    /// Words that came back, once each: the field puts them at its caret, then sends when the run was paused by a
    /// Send (the field's Send, or a hold slid up from its microphone).
    public struct Landed: Equatable {
        public let id = UUID()
        public let words: String
        public let recoveryID: UUID?
        internal let sends: Bool

        internal init(words: String, recoveryID: UUID? = nil, sends: Bool) {
            (self.words, self.recoveryID, self.sends) = (words, recoveryID, sends)
        }

        /// Empty composer dictation must never submit an existing draft.
        public func shouldSend(to target: ServerClient.DictationTarget) -> Bool {
            sends && (target == .field || !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
    }

    /// Opens one microphone run and reports interruptions through its callback.
    public typealias Begin = @MainActor (_ ended: @escaping @MainActor () -> Void) async throws -> DictationRun

    /// The stream draws one bar per sample.
    public static let sampleEvery = Duration.milliseconds(60)
    /// Hard cap on incremental remote preview chunks per run to bound remote billing.
    public static let maxIncrementalPreviews = 40
    /// How long the spinner may last: the Mac's answer, or the recording's close, past this is a failure (`notReached`
    /// for the answer, its recording kept for Try again). Under the request's 300 s, over a normal hearing.
    var waitForAnswerTimeout: @Sendable () async throws -> Void = { try await Task.sleep(for: .seconds(120)) }
    static let samplesKept = 120

    /// Current microphone or transcription state.
    public private(set) var phase = Phase.rest
    /// Recoverable error for this field, cleared on explicit cancel/discard.
    public private(set) var problem: Problem?
    /// Last completed result, identified separately even when words repeat.
    public private(set) var landed: Landed?
    /// Display only. The draft, selection, typing indicators and Send never read provisional words.
    public private(set) var preview = ""
    /// Live streaming words with per-word arrival timestamps for left-to-right glyph reveal.
    public private(set) var liveWords: [LiveWord] = []
    public var previewStrategy: PreviewStrategy?
    var previewEvery: Duration = .milliseconds(600)
    private var previewing: Task<Void, Never>?
    private var hearingPreview = false
    var target = ServerClient.DictationTarget.field
    /// The run's loudness, 0 to 1, one per `sampleEvery`, newest last; `sampledAt` is the newest's time.
    public private(set) var levels: [Double] = []
    /// Time of the last microphone sample.
    public private(set) var sampledAt = Date.now
    /// Time of the most recent start request.
    public private(set) var runStarted = Date.now
    /// Whether recording permission was denied.
    public private(set) var isRefused: Bool
    /// Whether this run sends once its words land (stopped by Send, or a slide up from the microphone).
    public private(set) var isSending = false
    /// Active or pending on-disk recovery ID, retained until confirmed insertion or explicit discard.
    public private(set) var activeRecoveryID: UUID?

    /// Opens the microphone, asking for it the first time; the field sets it once its environment is known.
    public var begin: Begin
    /// Transcribes a completed run's audio into final text; the field sets it with `begin`.
    public var words: @Sendable (Data) async throws -> String
    /// Transcribes streaming preview windows/chunks; defaults to `words`.
    public var previewWords: (@Sendable (Data) async throws -> String)?
    /// True when `words` runs on-device Apple Speech (never surfaces host reachability errors).
    public var isLocal: Bool = false
    /// Optional crash-safe on-disk recovery store; called only on confirmed insertion or explicit discard.
    public var recoveryStore: DictationRecoveryStore?
    /// Converts raw 16 kHz mono PCM from a recovered journal into the current destination's audio bytes.
    public var prepareRecoveredAudio: (@Sendable (Data) throws -> Data)?
    private let refused: @MainActor () -> Bool
    /// The current run; a task of any other changes nothing.
    private var run = 0
    private var starting: Task<Void, Never>?
    /// The current run's open microphone, held here alone until its pause or cancel takes it to close it.
    private var opened: DictationRun?
    private var sampling: Task<Void, Never>?
    private var writing: Task<Void, Never>?

    /// `words` uses the selected transcriber; `refused` reads whether the microphone was refused.
    public init(
        begin: @escaping Begin, words: @escaping @Sendable (Data) async throws -> String,
        refused: @escaping @MainActor () -> Bool
    ) {
        (self.begin, self.words, self.refused) = (begin, words, refused)
        isRefused = refused()
    }

    /// A tap: starts a run at rest, pauses the one under way; nothing while its words are written.
    public func tap() {
        switch phase {
        case .rest: start()
        case .starting, .listening: pause()
        case .writing: break
        }
    }

    /// Begin recording if the field is idle and recording is permitted.
    public func start() {
        guard phase == .rest else { return }
        run += 1
        let current = run
        (problem, levels, runStarted, sampledAt, isRefused, isSending) = (nil, [], .now, .now, refused(), false)
        preview = ""
        liveWords = []
        guard !isRefused else {
            problem = .refused
            return
        }
        hearingPreview = false
        phase = .starting
        // The recording holds this: weak, so a field that went away isn't kept by its microphone.
        let ended: @MainActor () -> Void = { [weak self] in
            if self?.run == current { self?.pause() }
        }
        let begin = begin
        starting = Task {
            do {
                let run = try await begin(ended)
                guard self.run == current else {
                    _ = try? await run.finish()
                    return
                }
                opened = run
                if let id = run.recoveryID {
                    activeRecoveryID = id
                }
                if phase == .starting {
                    phase = .listening
                    sample()
                    startPreviewIfEnabled(run, current: current)
                }
            } catch {
                guard run == current else { return }
                isRefused = refused()
                (problem, phase, isSending) = ((error as? StartFailure).map(Problem.init) ?? .notStarted, .rest, false)
            }
        }
    }

    /// Ends the run (also before the microphone opened: it closes as soon as it does): its words are asked once.
    public func pause() {
        guard phase == .starting || phase == .listening else { return }
        let current = run
        phase = .writing
        // Stop capture immediately; let an already submitted non-local preview finish before sending the final.
        if isLocal || !hearingPreview { previewing?.cancel(); previewing = nil }
        sampling?.cancel()
        let starting = starting
        writing = Task {
            await starting?.value
            guard let audio = await closed(current) else { return }
            if run == current { await write(audio, current) }
        }
    }

    /// Closes the microphone and returns the complete recording, or nil when
    /// the run is no longer current or its recording has a hole (never sent). Nothing keeps the run once this returns.
    private func closed(_ current: Int) async -> Data? {
        guard run == current, let run = opened else { return nil }
        opened = nil
        do {
            let audio = try await bounded { try await run.finish() }
            return self.run == current ? audio : nil
        } catch {
            if self.run == current {
                // If the progressive PCM journal captured audio before close failed, keep it for Try again.
                if let id = activeRecoveryID, let pcm = try? recoveryStore?.loadPCM(id: id), !pcm.isEmpty {
                    fail(.notWrittenRetry(pcm))
                } else {
                    fail(.notWritten)
                }
            }
            return nil
        }
    }

    /// Send while a run is under way (the field's Send, or a slide up from the microphone): stop, and its words land
    /// with `sends`.
    public func send() {
        guard phase == .starting || phase == .listening else { return }
        isSending = true
        pause()
    }

    /// Explicit user cancel or discard: closes any active microphone, clears the problem, and deletes the active
    /// recovery file from disk.
    public func cancel() {
        if let id = activeRecoveryID {
            recoveryStore?.delete(id: id)
            activeRecoveryID = nil
        }
        problem = nil
        stopTasks()
    }

    /// Suspends active recording/tasks on navigation or routing change WITHOUT deleting unlanded recovery audio on disk.
    public func suspend(clearProblem: Bool = false) {
        if clearProblem { problem = nil }
        stopTasks()
    }

    private func stopTasks() {
        previewing?.cancel()
        previewing = nil
        hearingPreview = false
        preview = ""
        liveWords = []
        guard phase != .rest else { return }
        run += 1
        sampling?.cancel()
        writing?.cancel()
        starting?.cancel()
        if let opened { Task { _ = try? await opened.finish() } }
        (starting, opened, phase, isSending) = (nil, nil, .rest, false)
    }

    /// Called by the field ONLY after `landed.words` has actually been inserted into the destination draft.
    public func confirmLanded(_ recoveryID: UUID?) {
        guard let recoveryID else { return }
        recoveryStore?.delete(id: recoveryID)
        if activeRecoveryID == recoveryID {
            activeRecoveryID = nil
        }
    }

    /// Surfaces an unlanded on-disk recovery recording (e.g. after app relaunch) with Try again and Discard, without
    /// ever auto-uploading it.
    public func restorePendingRecovery(id: UUID, pcm: Data) {
        guard phase == .rest, problem == nil, !pcm.isEmpty else { return }
        activeRecoveryID = id
        problem = .notWrittenRetry(pcm)
    }

    /// The problem line's link.
    public func fix(openSettings: () -> Void) {
        switch problem {
        case .notReached(let audio), .localUnavailable(let audio), .notWrittenRetry(let audio):
            guard phase == .rest else { return }
            run += 1
            let current = run
            (problem, phase) = (nil, .writing)
            writing = Task {
                let payload: Data
                if let id = activeRecoveryID, let pcm = try? recoveryStore?.loadPCM(id: id), !pcm.isEmpty,
                    let prepare = prepareRecoveredAudio, let prepared = try? prepare(pcm), !prepared.isEmpty
                {
                    payload = prepared
                } else {
                    payload = audio
                }
                await write(payload, current)
            }
        case .notWritten: start()
        case .refused: openSettings()
        case .busy, .notStarted, .unsupportedDevice, .unsupportedLanguage, nil: break
        }
    }

    private func write(_ audio: Data, _ current: Int) async {
        guard run == current, !Task.isCancelled else { return }
        let words = words
        let localRun: Bool = isLocal
        let pending = previewing
        do {
            let text = try await bounded {
                if let pending {
                    await withTaskCancellationHandler {
                        await pending.value
                    } onCancel: {
                        pending.cancel()
                    }
                }
                try Task.checkCancellation()
                return try await words(audio)
            }
            guard run == current, !Task.isCancelled else { return }
            land(text, audio: audio)
        } catch {
            guard run == current, !Task.isCancelled else { return }
            fail(Problem.forFailure(error, audio: audio, isLocal: localRun))
        }
    }

    private func land(_ words: String, audio: Data) {
        let isComposer = target == .composer || target == .composerRemote
        guard !isComposer || !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            fail(audio.isEmpty ? .notWritten : .notWrittenRetry(audio))
            return
        }
        preview = ""
        liveWords = []
        let recoveryID = activeRecoveryID
        (phase, landed, isSending) = (
            .rest, Landed(words: words, recoveryID: recoveryID, sends: isSending), false
        )
    }

    private func fail(_ problem: Problem) {
        preview = ""
        liveWords = []
        (self.problem, phase, isSending) = (problem, .rest, false)
    }
}

/// What a run draws while it listens, and the deadline on its waits.
extension Dictation {
    private var resolvedPreviewStrategy: PreviewStrategy {
        if let previewStrategy { return previewStrategy }
        guard !isLocal else { return .none }
        switch target {
        case .composer: return .accumulated
        case .composerRemote: return .incremental
        case .field: return .none
        }
    }

    private func startPreviewIfEnabled(_ activeRun: DictationRun, current: Int) {
        guard target == .composer || target == .composerRemote else { return }
        switch resolvedPreviewStrategy {
        case .none:
            return
        case .accumulated:
            guard let audio = activeRun.previewAudio else { return }
            previewWhileListening(audio, incremental: false, current: current)
        case .incremental:
            guard let audio = activeRun.incrementalPreviewAudio ?? activeRun.previewAudio else { return }
            previewWhileListening(audio, incremental: true, current: current)
        }
    }

    /// One preview at a time. Sample again only after the previous answer. Superseded recordings
    /// and late replies after Stop can never paint the next run or become its final words.
    private func previewWhileListening(
        _ audio: @escaping @MainActor () throws -> Data?, incremental: Bool, current: Int
    ) {
        let hear = previewWords ?? words
        let interval = previewEvery
        let maxChunks = Self.maxIncrementalPreviews
        previewing = Task { [weak self] in
            var sentCount = 0
            while !Task.isCancelled {
                if incremental, sentCount >= maxChunks { return }
                let next = ContinuousClock.now.advanced(by: interval)
                do { try await Task.sleep(until: next, clock: .continuous) } catch { return }
                guard self?.run == current, self?.phase == .listening else { return }
                guard let window = try? audio() else { continue }
                self?.hearingPreview = true
                sentCount += 1
                let text = try? await hear(window)
                guard self?.run == current else { return }
                self?.hearingPreview = false
                guard !Task.isCancelled, self?.phase == .listening else { return }
                let heard = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                guard !heard.isEmpty, let self else { continue }
                let now = Date.now
                if incremental {
                    self.liveWords = LiveWord.appended(self.liveWords, chunk: heard, at: now)
                    self.preview = self.liveWords.map(\.text).joined(separator: " ")
                } else {
                    self.liveWords = LiveWord.merged(self.liveWords, with: heard, at: now)
                    self.preview = heard
                }
            }
        }
    }

    /// `work`'s result, or a timeout once the deadline has passed (the work is cancelled).
    private func bounded<T: Sendable>(_ work: @escaping @Sendable () async throws -> T) async throws -> T {
        let waitForAnswerTimeout = waitForAnswerTimeout
        return try await withThrowingTaskGroup(of: T.self) { group in
            group.addTask { try await work() }
            group.addTask {
                try await waitForAnswerTimeout()
                throw URLError(.timedOut)
            }
            defer { group.cancelAll() }
            guard let first = try await group.next() else { throw URLError(.timedOut) }
            return first
        }
    }

    /// One bar, 0 to 1, from a moment's loudness (root mean square) on a log scale: the microphone is unprocessed
    /// (`.measurement`, no gain control), so a quiet room sits near -60 dB and speech close to the phone near -20.
    /// A bar rises at once and falls by half a bar at most: each syllable a peak, a pause a short slope to the dots.
    // ponytail: -60 and -20 are set from the session's mode, not measured on his iPhone; move them if bars sit low.
    nonisolated static func bar(_ level: Float, after last: Double) -> Double {
        let heard = min(max((20 * log10(max(Double(level), 1e-6)) + 60) / 40, 0), 1)
        return max(heard, last / 2)
    }

    /// The run's loudness every 60 ms, one bar each (`bar`).
    private func sample() {
        sampling = Task {
            var last = 0.0
            while !Task.isCancelled, let level = opened?.level() {
                last = Self.bar(level, after: last)
                levels = Array((levels + [last]).suffix(Self.samplesKept))
                sampledAt = .now
                try? await Task.sleep(for: Self.sampleEvery)
            }
        }
    }
}

#if DEBUG
    extension Dictation {
        /// Inert runs for the component catalog's listening and progress controls.
        public static func catalogSample(_ phase: Phase, sends: Bool = false) -> Dictation {
            let sample = Dictation(
                begin: { _ in throw StartFailure.notStarted }, words: { _ in "" }, refused: { false })
            sample.phase = phase
            sample.isSending = sends
            sample.levels = [0.15, 0.4, 0.65, 0.8, 0.5, 0.3, 0.6, 0.2]
            return sample
        }
    }
#endif
