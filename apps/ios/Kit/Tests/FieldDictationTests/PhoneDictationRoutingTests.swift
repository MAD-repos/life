import Foundation
@testable import FieldDictation
import Synchronization
import Testing

@Suite
internal struct PhoneDictationRoutingTests {
    internal struct RoutingSpy: Sendable {
        internal var appleBeginCalls: Int = 0
        internal var hostBeginCalls: Int = 0
        internal var appleWordsCalls: [Data] = []
        internal var hostWordsCalls: [Data] = []
        internal var nextAppleResult: Result<String, any Error> = .failure(AppleDictationError.modelUnavailable)
        internal var nextHostResult: Result<String, any Error> = .failure(URLError(.cannotConnectToHost))
    }

    internal final class SpyBox: Sendable {
        internal let mutex: Mutex<RoutingSpy> = .init(RoutingSpy())

        internal func withLock<R: Sendable>(_ body: (inout RoutingSpy) -> R) -> R {
            mutex.withLock { state in body(&state) }
        }

        deinit { _ = () }
    }

    internal struct Harness {
        internal let suiteName: String
        internal let suite: UserDefaults
        internal let pairingA: String
        internal let olderPairingB: String
        internal let spy: SpyBox
        internal let pcmAudio: Data
        internal let oggAudio: Data
        internal let dictation: Dictation
        internal let apple: DictationDestination
        internal let host: DictationDestination
        internal let takeEnded: @MainActor () -> (@MainActor () -> Void)?

        @MainActor
        internal static func make() throws -> Self {
            let name: String = "phoneDictationRouting-\(UUID().uuidString)"
            let defaults: UserDefaults = try #require(UserDefaults(suiteName: name))
            let scopeA: String = try #require(
                PhoneDictationMode.pairingScope(
                    lifeOrigin: "https://host-a.example", lifeClientID: "client-a",
                    voiceServerID: "https://voice-a.example"))
            let scopeB: String = try #require(
                PhoneDictationMode.pairingScope(
                    lifeOrigin: "https://host-b.example", lifeClientID: "client-b",
                    voiceServerID: "https://voice-b.example"))
            let recorder: SpyBox = .init()
            var ended: (@MainActor () -> Void)?
            let pcm: Data = .init("pcm-audio".utf8)
            let ogg: Data = .init("ogg-audio".utf8)
            let appleDest: DictationDestination = .init(
                begin: { onEnd in
                    recorder.withLock { state in state.appleBeginCalls += 1 }
                    ended = onEnd
                    return DictationRun(level: { 0.2 }, finish: { pcm })
                },
                words: { audio in
                    let result: Result<String, any Error> = recorder.withLock { state in
                        state.appleWordsCalls.append(audio)
                        return state.nextAppleResult
                    }
                    return try result.get()
                })
            let hostDest: DictationDestination = .init(
                begin: { onEnd in
                    recorder.withLock { state in state.hostBeginCalls += 1 }
                    ended = onEnd
                    return DictationRun(level: { 0.2 }, finish: { ogg })
                },
                words: { audio in
                    let result: Result<String, any Error> = recorder.withLock { state in
                        state.hostWordsCalls.append(audio)
                        return state.nextHostResult
                    }
                    return try result.get()
                })
            let field: Dictation = .init(
                begin: { _ in throw Dictation.StartFailure.notStarted },
                words: { _ in "" },
                refused: { false })
            let getEnded: @MainActor () -> (@MainActor () -> Void)? = { ended }
            return Self(
                suiteName: name, suite: defaults, pairingA: scopeA, olderPairingB: scopeB,
                spy: recorder, pcmAudio: pcm, oggAudio: ogg, dictation: field, apple: appleDest, host: hostDest,
                takeEnded: getEnded)
        }

        internal func cleanUp() { suite.removePersistentDomain(forName: suiteName) }

        @MainActor
        internal func route(for pairing: String?) {
            dictation.route(to: PhoneDictationMode.kept(for: pairing, in: suite), apple: apple, host: host)
        }
    }

    @Test
    internal func phoneDictationModeScopesHostOptInToActivePairingAndResetsOnOlderHost() throws {
        let suiteName: String = "phoneDictationDefaults-\(UUID().uuidString)"
        let suite: UserDefaults = try #require(UserDefaults(suiteName: suiteName))
        defer { suite.removePersistentDomain(forName: suiteName) }

        let pairingA: String = try #require(
            PhoneDictationMode.pairingScope(
                lifeOrigin: "https://host-a.example", lifeClientID: "client-a",
                voiceServerID: "https://voice-a.example"))
        let pairingB: String = try #require(
            PhoneDictationMode.pairingScope(
                lifeOrigin: "https://host-b.example", lifeClientID: "client-b",
                voiceServerID: "https://voice-b.example"))
        let repairedA: String = try #require(
            PhoneDictationMode.pairingScope(
                lifeOrigin: "https://host-a.example", lifeClientID: "client-a-2",
                voiceServerID: "https://voice-a.example"))
        let swappedVoice: String = try #require(
            PhoneDictationMode.pairingScope(
                lifeOrigin: "https://host-a.example", lifeClientID: "client-a",
                voiceServerID: "https://voice-b.example"))

        #expect(PhoneDictationMode.kept(for: pairingA, in: suite) == .appleOnDevice)
        suite.set("host", forKey: PhoneDictationMode.key)
        #expect(PhoneDictationMode.kept(for: pairingA, in: suite) == .appleOnDevice, "unscoped legacy value ignored")

        PhoneDictationMode.apply(.pairedHost, for: pairingA, in: suite)
        #expect(PhoneDictationMode.kept(for: pairingA, in: suite) == .pairedHost)
        #expect(PhoneDictationMode.kept(for: pairingB, in: suite) == .appleOnDevice)
        #expect(PhoneDictationMode.kept(for: repairedA, in: suite) == .appleOnDevice)
        #expect(PhoneDictationMode.kept(for: swappedVoice, in: suite) == .appleOnDevice)
        #expect(PhoneDictationMode.kept(for: nil, in: suite) == .appleOnDevice)
        #expect(
            PhoneDictationMode.pairingScope(
                lifeOrigin: nil, lifeClientID: "client-a", voiceServerID: "https://voice-a.example") == nil)
        #expect(
            PhoneDictationMode.pairingScope(
                lifeOrigin: "https://host-a.example", lifeClientID: "client-a", voiceServerID: nil) == nil)

        // Older host B omits `phone.dictation`: clears the previous host opt-in and defaults to Apple.
        PhoneDictationMode.apply(nil, for: pairingB, in: suite)
        #expect(PhoneDictationMode.kept(for: pairingB, in: suite) == .appleOnDevice)
        #expect(PhoneDictationMode.kept(for: pairingA, in: suite) == .appleOnDevice)

        // Unpaired cannot store a host opt-in.
        PhoneDictationMode.apply(.pairedHost, for: nil, in: suite)
        #expect(suite.object(forKey: PhoneDictationMode.key) == nil)

        // Newer host B opting in applies only to B and clears cleanly when switched back to Apple.
        PhoneDictationMode.apply(.pairedHost, for: pairingB, in: suite)
        #expect(PhoneDictationMode.kept(for: pairingB, in: suite) == .pairedHost)
        #expect(PhoneDictationMode.kept(for: pairingA, in: suite) == .appleOnDevice)
        PhoneDictationMode.apply(.appleOnDevice, for: pairingB, in: suite)
        #expect(PhoneDictationMode.kept(for: pairingB, in: suite) == .appleOnDevice)
    }

    /// Regression case: ios-apple-local-dictation.
    @MainActor
    @Test
    internal func productionRoutingDefaultsToAppleAcrossInterruptionAndLocalRetry() async throws {
        let harness: Harness = try Harness.make()
        defer { harness.cleanUp() }

        harness.route(for: harness.pairingA)
        harness.dictation.tap()
        try await until { harness.dictation.phase == .listening }
        #expect(harness.dictation.landed == nil, "no live partial text while listening")
        harness.takeEnded()?()
        try await until { harness.dictation.phase == .rest && harness.dictation.problem != nil }
        #expect(harness.dictation.problem == .localUnavailable(harness.pcmAudio))
        #expect(harness.dictation.problem?.fix?.title == "Try again")
        #expect(harness.dictation.problem?.line.contains("computer") == false)
        let afterFail: RoutingSpy = harness.spy.withLock { state in state }
        #expect(afterFail.appleBeginCalls == 1 && afterFail.hostBeginCalls == 0)
        #expect(afterFail.appleWordsCalls == [harness.pcmAudio] && afterFail.hostWordsCalls.isEmpty)

        harness.spy.withLock { state in state.nextAppleResult = .success("local final text") }
        harness.dictation.fix { _ = () }
        try await until { harness.dictation.phase == .rest && harness.dictation.landed?.words == "local final text" }
        let afterRetry: RoutingSpy = harness.spy.withLock { state in state }
        #expect(afterRetry.appleWordsCalls == [harness.pcmAudio, harness.pcmAudio])
        #expect(afterRetry.hostBeginCalls == 0 && afterRetry.hostWordsCalls.isEmpty)
    }

    @MainActor
    @Test
    internal func productionRoutingSwitchesBetweenHostAndAppleAndDropsRetainedAudioOnRePair() async throws {
        let harness: Harness = try Harness.make()
        defer { harness.cleanUp() }

        // Opting into Host for pairing A routes exclusively to Host.
        PhoneDictationMode.apply(.pairedHost, for: harness.pairingA, in: harness.suite)
        harness.route(for: harness.pairingA)
        harness.dictation.tap()
        try await until { harness.dictation.phase == .listening }
        harness.dictation.tap()
        try await until {
            harness.dictation.phase == .rest && harness.dictation.problem == .notReached(harness.oggAudio)
        }
        let afterHostFail: RoutingSpy = harness.spy.withLock { state in state }
        #expect(afterHostFail.hostBeginCalls == 1 && afterHostFail.appleBeginCalls == 0)
        #expect(afterHostFail.hostWordsCalls == [harness.oggAudio] && afterHostFail.appleWordsCalls.isEmpty)

        // Re-pairing to an older host (omits `phone.dictation`) drops Host opt-in and clears retained Host retry.
        PhoneDictationMode.apply(nil, for: harness.olderPairingB, in: harness.suite)
        harness.route(for: harness.olderPairingB)
        #expect(harness.dictation.problem == nil)
        harness.dictation.fix { _ = () }
        #expect(harness.dictation.phase == .rest)
        #expect(harness.spy.withLock { state in state.hostWordsCalls } == [harness.oggAudio])

        // Dictating on the older host runs on Apple only and retains local PCM on local failure.
        harness.dictation.tap()
        try await until { harness.dictation.phase == .listening }
        harness.dictation.tap()
        try await until {
            harness.dictation.phase == .rest && harness.dictation.problem == .localUnavailable(harness.pcmAudio)
        }
        let afterOlderHost: RoutingSpy = harness.spy.withLock { state in state }
        #expect(afterOlderHost.appleBeginCalls == 1 && afterOlderHost.appleWordsCalls == [harness.pcmAudio])
        #expect(afterOlderHost.hostBeginCalls == 1 && afterOlderHost.hostWordsCalls == [harness.oggAudio])

        // Switching to Host clears retained Apple PCM so it is never uploaded to Host, then routes new runs to Host.
        PhoneDictationMode.apply(.pairedHost, for: harness.pairingA, in: harness.suite)
        harness.spy.withLock { state in state.nextHostResult = .success("host final text") }
        harness.route(for: harness.pairingA)
        #expect(harness.dictation.problem == nil)
        harness.dictation.fix { _ = () }
        #expect(
            harness.spy.withLock { state in state.hostWordsCalls } == [harness.oggAudio],
            "Apple PCM must never retry on Host")

        harness.dictation.tap()
        try await until { harness.dictation.phase == .listening }
        harness.dictation.tap()
        try await until { harness.dictation.phase == .rest && harness.dictation.landed?.words == "host final text" }
        let afterHostWin: RoutingSpy = harness.spy.withLock { state in state }
        #expect(
            afterHostWin.hostBeginCalls == 2 && afterHostWin.hostWordsCalls == [harness.oggAudio, harness.oggAudio])
        #expect(afterHostWin.appleBeginCalls == 1 && afterHostWin.appleWordsCalls == [harness.pcmAudio])
    }
}
