import Foundation
@testable import FieldDictation
import Synchronization
import Testing

@Suite
internal struct AppleSpeechDictationTests {
    internal struct StubState: Sendable {
        internal var speechAvailable: Bool = true
        internal var speechLocales: [String: Locale] = ["en-US": Locale(identifier: "en_US")]
        internal var dictationLocales: [String: Locale] = ["en-US": Locale(identifier: "en_US")]
        internal var speechResult: Result<String, any Error> = .success("hello from speech")
        internal var dictationResult: Result<String, any Error> = .success("hello from dictation")
        internal var speechCalls: [(Data, String)] = []
        internal var dictationCalls: [(Data, String)] = []
    }

    internal final class StubBackend: AppleSpeechDictation.Backend {
        private let state: Mutex<StubState>

        internal var snapshot: StubState { state.withLock { $0 } }

        internal var isSpeechTranscriberAvailable: Bool { state.withLock(\.speechAvailable) }

        internal init(_ configure: (inout StubState) -> Void) {
            var initial: StubState = .init()
            configure(&initial)
            state = Mutex(initial)
        }

        internal func speechTranscriberLocale(equivalentTo locale: Locale) async -> Locale? {
            await Task.yield()
            let key: String = locale.identifier(.bcp47)
            return state.withLock { $0.speechLocales[key] }
        }

        internal func dictationTranscriberLocale(equivalentTo locale: Locale) async -> Locale? {
            await Task.yield()
            let key: String = locale.identifier(.bcp47)
            return state.withLock { $0.dictationLocales[key] }
        }

        internal func hasAnyDictationLocale() async -> Bool {
            await Task.yield()
            return state.withLock { !$0.dictationLocales.isEmpty }
        }

        internal func transcribeWithSpeechTranscriber(pcm16kMono: Data, locale: Locale) async throws -> String {
            await Task.yield()
            let result: Result<String, any Error> = state.withLock { current -> Result<String, any Error> in
                current.speechCalls.append((pcm16kMono, locale.identifier(.bcp47)))
                return current.speechResult
            }
            return try result.get()
        }

        internal func transcribeWithDictationTranscriber(pcm16kMono: Data, locale: Locale) async throws -> String {
            await Task.yield()
            let result: Result<String, any Error> = state.withLock { current -> Result<String, any Error> in
                current.dictationCalls.append((pcm16kMono, locale.identifier(.bcp47)))
                return current.dictationResult
            }
            return try result.get()
        }

        deinit { _ = () }
    }

    @MainActor
    internal final class ManualWait {
        internal private(set) var waits: [AsyncStream<Void>.Continuation] = []
        internal private(set) var cancelled: Int = 0

        internal func wait() async throws {
            let (stream, release): (AsyncStream<Void>, AsyncStream<Void>.Continuation) = AsyncStream<Void>.makeStream()
            waits.append(release)
            for await _ in stream { _ = () }
            if Task.isCancelled { cancelled += 1 }
            try Task.checkCancellation()
        }

        deinit { _ = waits.count }
    }

    internal struct LocalSpy: Sendable {
        internal var hostCalls: Int = 0
        internal var localCalls: [Data] = []
        internal var nextLocalResult: Result<String, any Error> = .failure(AppleDictationError.modelUnavailable)
    }

    @Test
    internal func iosAppleLocalDictationPrefersSpeechTranscriberAndReturnsFinalTextOnly() async throws {
        let backend: StubBackend = .init { $0.speechResult = .success("Hello world.") }
        let engine: AppleSpeechDictation = .init(backend: backend)
        let pcm: Data = .init(repeating: 1, count: 64)
        try await engine.checkAvailability(locale: Locale(identifier: "en_US"))
        let words: String = try await engine.transcribe(pcm16kMono: pcm, locale: Locale(identifier: "en_US"))
        #expect(words == "Hello world.")
        #expect(backend.snapshot.speechCalls.count == 1)
        #expect(backend.snapshot.dictationCalls.isEmpty)
    }

    @Test
    internal func appleDictationFallsBackToOnDeviceDictationTranscriberForOlderDeviceOrExtraLocale() async throws {
        let olderDevice: StubBackend = .init { state in
            state.speechAvailable = false
            state.dictationLocales = ["en-US": Locale(identifier: "en_US")]
            state.dictationResult = .success("older device words")
        }
        let engineOlder: AppleSpeechDictation = .init(backend: olderDevice)
        #expect(
            try await engineOlder.transcribe(
                pcm16kMono: Data(repeating: 2, count: 32), locale: Locale(identifier: "en_US"))
                == "older device words")
        #expect(olderDevice.snapshot.speechCalls.isEmpty && olderDevice.snapshot.dictationCalls.count == 1)

        let thaiLocale: StubBackend = .init { state in
            state.speechAvailable = true
            state.speechLocales = ["en-US": Locale(identifier: "en_US")]
            state.dictationLocales = ["th-TH": Locale(identifier: "th_TH")]
            state.dictationResult = .success("สวัสดี")
        }
        let engineThai: AppleSpeechDictation = .init(backend: thaiLocale)
        #expect(
            try await engineThai.transcribe(
                pcm16kMono: Data(repeating: 3, count: 32), locale: Locale(identifier: "th_TH"))
                == "สวัสดี")
        #expect(thaiLocale.snapshot.speechCalls.isEmpty && thaiLocale.snapshot.dictationCalls.count == 1)
    }

    @Test
    internal func appleDictationReportsUnsupportedDeviceAndUnsupportedLanguageWithoutNetworkFallback() async {
        let unsupportedDevice: StubBackend = .init { state in
            state.speechAvailable = false
            state.speechLocales = [:]
            state.dictationLocales = [:]
        }
        await #expect(throws: AppleDictationError.unsupportedDevice) {
            try await AppleSpeechDictation(backend: unsupportedDevice).checkAvailability(
                locale: Locale(identifier: "en_US"))
        }

        let unsupportedLanguage: StubBackend = .init { state in
            state.speechAvailable = true
            state.speechLocales = ["en-US": Locale(identifier: "en_US")]
            state.dictationLocales = ["en-US": Locale(identifier: "en_US")]
        }
        await #expect(throws: AppleDictationError.unsupportedLanguage) {
            try await AppleSpeechDictation(backend: unsupportedLanguage).checkAvailability(
                locale: Locale(identifier: "xx_XX"))
        }

        let assetUnsupported: StubBackend = .init { state in
            state.speechAvailable = true
            state.speechLocales = ["en-US": Locale(identifier: "en_US")]
            state.dictationLocales = [:]
            state.speechResult = .failure(AppleDictationError.unsupportedLanguage)
        }
        await #expect(throws: AppleDictationError.unsupportedLanguage) {
            _ = try await AppleSpeechDictation(backend: assetUnsupported).transcribe(
                pcm16kMono: Data(repeating: 1, count: 16), locale: Locale(identifier: "en_US"))
        }
    }

    @Test
    internal func appleDictationEmptyPCMReturnsEmptyAndFinalPartsJoinWithoutDoubleSpaces() async throws {
        let backend: StubBackend = .init { _ in _ = () }
        let engine: AppleSpeechDictation = .init(backend: backend)
        let empty: String = try await engine.transcribe(pcm16kMono: Data(), locale: Locale(identifier: "en_US"))
        let singleByte: String = try await engine.transcribe(
            pcm16kMono: Data([0]), locale: Locale(identifier: "en_US"))
        #expect(empty.isEmpty && singleByte.isEmpty)
        #expect(backend.snapshot.speechCalls.isEmpty)

        #expect(
            AppleSpeechDictation.joinFinalParts(["Hello, world.", " Second sentence."])
                == "Hello, world. Second sentence.")
        #expect(AppleSpeechDictation.joinFinalParts(["  ", "Only one  "]) == "Only one")
        #expect(AppleSpeechDictation.joinFinalParts([]).isEmpty)
    }

    @Test
    internal func appleDictationLiveRejectsUnknownLocaleCleanly() async {
        await #expect(throws: AppleDictationError.unsupportedLanguage) {
            try await AppleSpeechDictation.live.checkAvailability(locale: Locale(identifier: "xx_XX"))
        }
    }

    @Test
    internal func phoneDictationModeDefaultsToAppleAndPersistsHostChoice() throws {
        let suiteName: String = "phoneDictationDefaults-\(UUID().uuidString)"
        let suite: UserDefaults = try #require(UserDefaults(suiteName: suiteName))
        defer { suite.removePersistentDomain(forName: suiteName) }
        #expect(PhoneDictationMode.kept(in: suite) == .appleOnDevice)
        suite.set("unknown", forKey: PhoneDictationMode.key)
        #expect(PhoneDictationMode.kept(in: suite) == .appleOnDevice)
        suite.set(PhoneDictationMode.pairedHost.rawValue, forKey: PhoneDictationMode.key)
        #expect(PhoneDictationMode.kept(in: suite) == .pairedHost)
    }

    /// Regression case: ios-apple-local-dictation.
    @MainActor
    @Test
    internal func localAppleModeStaysOnDeviceAcrossInterruptionAndLocalRetry() async throws {
        let spy: Mutex<LocalSpy> = .init(LocalSpy())
        var ended: (@MainActor () -> Void)?
        let dictation: Dictation = .init(
            begin: { onEnd in
                ended = onEnd
                return DictationRun(level: { 0.2 }, finish: { Data("pcm-audio".utf8) })
            },
            words: { audio in
                let result: Result<String, any Error> = spy.withLock { state -> Result<String, any Error> in
                    state.localCalls.append(audio)
                    return state.nextLocalResult
                }
                return try result.get()
            },
            refused: { false })
        dictation.isLocal = true

        dictation.tap()
        try await until { dictation.phase == .listening }
        #expect(dictation.landed == nil, "no live partial text while listening")
        ended?()
        try await until { dictation.phase == .rest && dictation.problem != nil }
        #expect(dictation.problem == .localUnavailable(Data("pcm-audio".utf8)))
        #expect(dictation.problem?.fix?.title == "Try again")
        #expect(dictation.problem?.line.contains("computer") == false)
        #expect(spy.withLock { $0.hostCalls == 0 && $0.localCalls.count == 1 })

        spy.withLock { $0.nextLocalResult = .success("local final text") }
        dictation.fix { _ = () }
        try await until { dictation.phase == .rest && dictation.landed != nil }
        #expect(dictation.landed?.words == "local final text")
        #expect(
            spy.withLock { $0.localCalls == [Data("pcm-audio".utf8), Data("pcm-audio".utf8)] && $0.hostCalls == 0 })
    }

    @MainActor
    @Test
    internal func localAppleModeHandlesTimeoutCancelAndUnsupportedStartFailures() async throws {
        let deadline: ManualWait = .init()
        let stalled: ManualWait = .init()
        let localTimeout: Dictation = .init(
            begin: { _ in DictationRun(level: { 0.1 }, finish: { Data("pcm-timeout".utf8) }) },
            words: { _ in
                try await stalled.wait()
                return "never"
            },
            refused: { false })
        localTimeout.isLocal = true
        localTimeout.waitForAnswerTimeout = deadline.wait
        localTimeout.tap()
        try await until { localTimeout.phase == .listening }
        localTimeout.tap()
        try await until { deadline.waits.count == 2 && stalled.waits.count == 1 }
        deadline.waits[1].finish()
        try await until { localTimeout.problem != nil }
        #expect(localTimeout.problem == .localUnavailable(Data("pcm-timeout".utf8)))
        #expect(stalled.cancelled == 1)

        localTimeout.cancel()
        #expect(localTimeout.problem == nil)
        localTimeout.fix { _ = () }
        #expect(localTimeout.phase == .rest)

        let spy: Mutex<LocalSpy> = .init(LocalSpy())
        for (failure, expected) in [
            (Dictation.StartFailure.unsupportedDevice, Dictation.Problem.unsupportedDevice),
            (.unsupportedLanguage, .unsupportedLanguage),
        ] {
            let blocked: Dictation = .init(
                begin: { _ in throw failure },
                words: { _ in
                    spy.withLock { $0.hostCalls += 1 }
                    return ""
                },
                refused: { false })
            blocked.isLocal = true
            blocked.start()
            try await until { blocked.phase == .rest && blocked.problem != nil }
            #expect(blocked.problem == expected && blocked.problem?.fix == nil)
        }
        #expect(spy.withLock(\.hostCalls) == 0)
    }
}
