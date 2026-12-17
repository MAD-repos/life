import AVFAudio
import Accessibility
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
                if listens { run.start(text: text, focused: focused) }
            }
            .onDisappear { run.cancel() }
            .onChange(of: resetKey) { run.cancel() }
            .onChange(of: routingKey) {
                run.cancel()
                configure()
            }
            .onChange(of: dictation.landed) { _, landed in
                if let landed {
                    run.land(landed, in: $text, target: target, send: send)
                }
            }
    }

    private func configure() {
        #if DEBUG && targetEnvironment(simulator)
            if target == .composer, let replay = E2EComposer.replay {
                run.dictation.route(to: mode, apple: replay, host: replay, target: target)
                return
            }
        #endif
        let appleBegin: Dictation.Begin = DictationCapture.run(
            library: library, sync: sync, encoding: .pcm16kMono
        ) {
            try await AppleSpeechDictation.live.checkAvailability()
        }
        let appleWords: Dictation.Words = { try await AppleSpeechDictation.live.transcribe(pcm16kMono: $0) }
        let hostBegin: Dictation.Begin = DictationCapture.run(
            library: library, sync: sync, encoding: .oggOpus, preflight: nil)
        // Pin both the previews and the final to the same pairing, including retries.
        let client: ServerClient = mode == .pairedHost ? (sync.client ?? .unpaired) : .unpaired
        let hostWords: Dictation.Words = { [target] in try await client.dictationWords($0, target: target) }
        run.dictation.route(
            to: mode,
            apple: DictationDestination(begin: appleBegin, words: appleWords),
            host: DictationDestination(begin: hostBegin, words: hostWords), target: target)
    }
}
