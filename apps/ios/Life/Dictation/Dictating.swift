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
    let send: (() -> Void)?

    @AppStorage(PhoneDictationMode.key) private var mode: PhoneDictationMode = .appleOnDevice
    @Environment(\.library) private var library
    @Environment(SyncStore.self) private var sync

    func body(content: Content) -> some View {
        let dictation = run.dictation
        content
            .motion(Motion.standard, value: dictation.phase)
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
            .onDisappear { dictation.cancel() }
            .onChange(of: resetKey) { run.cancel() }
            .onChange(of: mode) {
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
        let dictation: Dictation = run.dictation
        switch mode {
        case .appleOnDevice:
            dictation.isLocal = true
            dictation.begin = DictationCapture.run(library: library, sync: sync, encoding: .pcm16kMono) {
                try await AppleSpeechDictation.live.checkAvailability()
            }
            dictation.words = { try await AppleSpeechDictation.live.transcribe(pcm16kMono: $0) }
        case .pairedHost:
            dictation.isLocal = false
            dictation.begin = DictationCapture.run(library: library, sync: sync, encoding: .oggOpus, preflight: nil)
            dictation.words = { [sync, target] in try await sync.dictationWords($0, target: target) }
        }
    }
}
