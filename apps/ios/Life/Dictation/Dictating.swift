import AVFAudio
import Accessibility
import AudioPipeline
import FieldDictation
import Library
import LifeUI
import ServerAPI
import SwiftUI

struct Dictating: ViewModifier {
    let run: FieldDictationRun
    @Binding var text: String
    let listens: Bool
    let focused: FocusState<Bool>.Binding?
    let resetKey: String
    /// Stable destination key for crash-safe recovery; `nil` for ordinary `.field` inputs that have no recovery UI.
    var recoveryTarget: String? = nil
    internal let target: ServerClient.DictationTarget
    let send: ((String) -> Void)?

    @AppStorage(PhoneDictationMode.key) private var storedMode: String = ""
    @Environment(\.library) private var library
    @Environment(LifeStore.self) private var life: LifeStore?
    @Environment(SyncStore.self) private var sync

    private var pairing: PhoneDictationMode.Pairing? {
        PhoneDictationMode.Pairing(
            lifeOrigin: life?.pairedOrigin?.absoluteString,
            lifeClientID: life?.pairedClientID,
            voiceServerID: sync.pairedServerID)
    }

    private var mode: PhoneDictationMode {
        PhoneDictationMode.resolve(stored: storedMode, pairing: pairing)
    }

    private var routingKey: String {
        "\(mode.rawValue)\u{1F}\(pairing?.lifeID ?? "")\u{1F}\(pairing?.voiceServerID ?? "")"
    }

    private var effectiveTarget: ServerClient.DictationTarget {
        if target == .composer, mode == .remote { return .composerRemote }
        return target
    }

    /// Scopes composer recovery to the exact destination (Ask Life, overlay, draft edit, or a specific chat).
    /// Ordinary `.field` inputs are not journaled because they have no recovery UI.
    private var recoveryTargetKey: String? {
        guard target != .field else { return nil }
        return recoveryTarget
    }

    func body(content: Content) -> some View {
        let dictation = run.dictation
        content
            .motion(target == .composer ? nil : Motion.standard, value: dictation.phase)
            .motion(Motion.standard, value: dictation.problem)
            .sensoryFeedback(trigger: dictation.phase) { old, new in
                switch (old, new) {
                case (.rest, .starting): .impact(weight: .medium)
                case (.starting, .writing), (.listening, .writing): .impact(weight: .light)
                default: nil
                }
            }
            .sensoryFeedback(.success, trigger: dictation.landed)
            .sensoryFeedback(.error, trigger: dictation.problem) { _, new in new != nil }
            .onAppear {
                configure()
                restorePendingIfComposer()
                if listens { run.start(text: text, focused: focused) }
            }
            .onDisappear { run.suspend() }
            .onChange(of: resetKey) {
                run.suspend(clearProblem: true)
                configure()
                restorePendingIfComposer()
            }
            .onChange(of: recoveryTarget) {
                run.suspend(clearProblem: true)
                configure()
                restorePendingIfComposer()
            }
            .onChange(of: routingKey) {
                run.suspend(clearProblem: true)
                configure()
                restorePendingIfComposer()
            }
            .onChange(of: dictation.landed) { _, landed in
                if let landed {
                    run.land(landed, in: $text, target: effectiveTarget, send: send)
                }
            }
    }

    private func restorePendingIfComposer() {
        guard let targetKey = recoveryTargetKey else { return }
        if let pending = DictationRecoveryStore.shared.latestPending(
            forTarget: targetKey, matchingMode: mode, pairingScope: pairing?.scope),
            let pcm = try? DictationRecoveryStore.shared.loadPCM(id: pending.id), !pcm.isEmpty
        {
            run.dictation.restorePendingRecovery(id: pending.id, pcm: pcm)
        }
    }

    private func configure() {
        #if DEBUG && targetEnvironment(simulator)
            if target == .composer, let replay = E2EComposer.replay {
                run.dictation.route(to: .pairedHost, apple: replay, host: replay, remote: replay, target: target)
                return
            }
        #endif
        let store = DictationRecoveryStore.shared
        let targetKey = recoveryTargetKey
        let scope = pairing?.scope
        let currentMode = mode
        run.dictation.recoveryStore = targetKey != nil ? store : nil
        run.dictation.prepareRecoveredAudio = { pcm in
            currentMode == .appleOnDevice ? pcm : try DictationRecording.encodeOggOpus(pcm16kMono: pcm)
        }
        let appleRecovery = targetKey.map {
            (store: store, mode: PhoneDictationMode.appleOnDevice, target: $0, pairingScope: scope)
        }
        let hostRecovery = targetKey.map {
            (store: store, mode: PhoneDictationMode.pairedHost, target: $0, pairingScope: scope)
        }
        let remoteRecovery = targetKey.map {
            (store: store, mode: PhoneDictationMode.remote, target: $0, pairingScope: scope)
        }
        let appleBegin: Dictation.Begin = DictationCapture.run(
            library: library, sync: sync, encoding: .pcm16kMono,
            recovery: appleRecovery
        ) {
            try await AppleSpeechDictation.live.checkAvailability()
        }
        let appleWords: Dictation.Words = { try await AppleSpeechDictation.live.transcribe(pcm16kMono: $0) }
        let hostBegin: Dictation.Begin = DictationCapture.run(
            library: library, sync: sync, encoding: .oggOpus,
            recovery: hostRecovery,
            preflight: nil)
        let remoteBegin: Dictation.Begin = DictationCapture.run(
            library: library, sync: sync, encoding: .oggOpus,
            recovery: remoteRecovery,
            preflight: nil)
        // Pin both the previews and the final to the same pairing, including retries.
        let client: ServerClient = (mode == .pairedHost || mode == .remote) ? (sync.client ?? .unpaired) : .unpaired
        let hostTarget: ServerClient.DictationTarget = target == .field ? .field : .composer
        let remoteTarget: ServerClient.DictationTarget = target == .field ? .field : .composerRemote
        let hostWords: Dictation.Words = { try await client.dictationWords($0, target: hostTarget, isPreview: false) }
        let hostPreview: Dictation.Words = { try await client.dictationWords($0, target: hostTarget, isPreview: true) }
        let remoteWords: Dictation.Words = {
            try await client.dictationWords($0, target: remoteTarget, isPreview: false)
        }
        let remotePreview: Dictation.Words = {
            try await client.dictationWords($0, target: remoteTarget, isPreview: true)
        }
        run.dictation.route(
            to: mode,
            apple: DictationDestination(begin: appleBegin, words: appleWords),
            host: DictationDestination(begin: hostBegin, words: hostWords, previewWords: hostPreview),
            remote: DictationDestination(begin: remoteBegin, words: remoteWords, previewWords: remotePreview),
            target: effectiveTarget)
    }
}
