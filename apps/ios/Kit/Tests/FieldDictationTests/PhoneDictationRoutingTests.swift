import Foundation
@testable import FieldDictation
import LifeWire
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
        internal let pairingA: PhoneDictationMode.Pairing
        internal let olderPairingB: PhoneDictationMode.Pairing
        internal let voiceOnlyB: PhoneDictationMode.Pairing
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
            let scopeA: PhoneDictationMode.Pairing = try Self.makePairing("a", "client-a", "a")
            let scopeB: PhoneDictationMode.Pairing = try Self.makePairing("b", "client-b", "b")
            let swappedVoice: PhoneDictationMode.Pairing = try Self.makePairing("a", "client-a", "b")
            let recorder: SpyBox = .init()
            var ended: (@MainActor () -> Void)?
            let pcm: Data = .init("pcm-audio".utf8)
            let ogg: Data = .init("ogg-audio".utf8)
            let appleDest: DictationDestination = Self.makeDestination(recorder: recorder, audio: pcm, isApple: true) {
                handler in ended = handler
            }
            let hostDest: DictationDestination = Self.makeDestination(recorder: recorder, audio: ogg, isApple: false) {
                handler in ended = handler
            }
            let field: Dictation = .init(
                begin: { _ in throw Dictation.StartFailure.notStarted }, words: { _ in "" }, refused: { false })
            let getEnded: @MainActor () -> (@MainActor () -> Void)? = { ended }
            return Self(
                suiteName: name, suite: defaults, pairingA: scopeA, olderPairingB: scopeB, voiceOnlyB: swappedVoice,
                spy: recorder, pcmAudio: pcm, oggAudio: ogg, dictation: field, apple: appleDest, host: hostDest,
                takeEnded: getEnded)
        }

        private static func makePairing(
            _ hostName: String, _ clientID: String, _ voiceName: String
        ) throws -> PhoneDictationMode.Pairing {
            try #require(
                PhoneDictationMode.Pairing(
                    lifeOrigin: "https://host-\(hostName).example", lifeClientID: clientID,
                    voiceServerID: "https://voice-\(voiceName).example"))
        }

        private static func makeDestination(
            recorder: SpyBox, audio: Data, isApple: Bool,
            onEnded: @escaping @MainActor (@escaping @MainActor () -> Void) -> Void
        ) -> DictationDestination {
            DictationDestination(
                begin: { onEnd in
                    recorder.withLock { state in
                        if isApple { state.appleBeginCalls += 1 } else { state.hostBeginCalls += 1 }
                    }
                    onEnded(onEnd)
                    return DictationRun(level: { 0.2 }, finish: { audio })
                },
                words: { data in
                    let result: Result<String, any Error> = recorder.withLock { state in
                        if isApple {
                            state.appleWordsCalls.append(data)
                            return state.nextAppleResult
                        }
                        state.hostWordsCalls.append(data)
                        return state.nextHostResult
                    }
                    return try result.get()
                })
        }

        internal func cleanUp() { suite.removePersistentDomain(forName: suiteName) }

        @MainActor
        internal func route(for pairing: PhoneDictationMode.Pairing?) {
            dictation.route(to: PhoneDictationMode.kept(for: pairing, in: suite), apple: apple, host: host)
        }

        internal func makeCoordinator() -> PhoneSettingsCoordinator {
            PhoneSettingsCoordinator(movedKeys: Set(PhoneSettingValues.keys), noPendantUnsent: false)
        }
    }

    @MainActor
    @Test
    internal func phoneDictationModeScopesHostOptInToActivePairingAndResetsOnOlderHost() throws {
        let harness: Harness = try Harness.make()
        defer { harness.cleanUp() }
        var coordinator: PhoneSettingsCoordinator = harness.makeCoordinator()
        let repairedA: PhoneDictationMode.Pairing = try #require(
            PhoneDictationMode.Pairing(
                lifeOrigin: "https://host-a.example", lifeClientID: "client-a-2",
                voiceServerID: "https://voice-a.example"))

        #expect(PhoneDictationMode.kept(for: harness.pairingA, in: harness.suite) == .appleOnDevice)
        harness.suite.set("host", forKey: PhoneDictationMode.key)
        #expect(
            PhoneDictationMode.kept(for: harness.pairingA, in: harness.suite) == .appleOnDevice,
            "unscoped legacy value ignored")

        _ = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .pairedHost),
            for: harness.pairingA, coordinator: &coordinator, in: harness.suite)
        #expect(PhoneDictationMode.kept(for: harness.pairingA, in: harness.suite) == .pairedHost)
        #expect(PhoneDictationMode.kept(for: harness.olderPairingB, in: harness.suite) == .appleOnDevice)
        #expect(PhoneDictationMode.kept(for: repairedA, in: harness.suite) == .appleOnDevice)
        #expect(PhoneDictationMode.kept(for: nil, in: harness.suite) == .appleOnDevice)
        #expect(PhoneDictationMode.Pairing(lifeOrigin: nil, lifeClientID: "c", voiceServerID: "v") == nil)
        #expect(
            PhoneDictationMode.Pairing(lifeOrigin: "https://a.example", lifeClientID: "c", voiceServerID: nil) == nil)

        // Older host B omits `phone.dictation`: clears previous Host opt-in and defaults to Apple.
        let olderOutcome: PhoneDictationMode.ReadOutcome = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: nil),
            for: harness.olderPairingB, coordinator: &coordinator, in: harness.suite)
        #expect(!olderOutcome.shouldResetHostOnLife)
        #expect(PhoneDictationMode.kept(for: harness.olderPairingB, in: harness.suite) == .appleOnDevice)
        #expect(PhoneDictationMode.kept(for: harness.pairingA, in: harness.suite) == .appleOnDevice)

        // Newer host B (different Life pairing) applies its own choice; very old host (`holdsPhoneSettings == false`) clears it.
        _ = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .pairedHost),
            for: harness.olderPairingB, coordinator: &coordinator, in: harness.suite)
        #expect(PhoneDictationMode.kept(for: harness.olderPairingB, in: harness.suite) == .pairedHost)
        _ = PhoneDictationMode.applyRead(
            holdsPhoneSettings: false, phone: PhoneSettingValues(),
            for: harness.pairingA, coordinator: &coordinator, in: harness.suite)
        #expect(PhoneDictationMode.kept(for: harness.olderPairingB, in: harness.suite) == .appleOnDevice)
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
        #expect(harness.dictation.landed == nil, "no provisional words enter the draft")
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
    internal func switchingToHostDropsRetainedLocalPCMAndRoutesNewRunsToHost() async throws {
        let harness: Harness = try Harness.make()
        defer { harness.cleanUp() }
        var coordinator: PhoneSettingsCoordinator = harness.makeCoordinator()

        harness.route(for: harness.pairingA)
        harness.dictation.tap()
        try await until { harness.dictation.phase == .listening }
        harness.dictation.tap()
        try await until {
            harness.dictation.phase == .rest && harness.dictation.problem == .localUnavailable(harness.pcmAudio)
        }

        _ = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .pairedHost),
            for: harness.pairingA, coordinator: &coordinator, in: harness.suite)
        harness.spy.withLock { state in state.nextHostResult = .success("host final text") }
        harness.route(for: harness.pairingA)
        #expect(harness.dictation.problem == nil)
        harness.dictation.fix { _ = () }
        #expect(harness.spy.withLock { state in state.hostWordsCalls.isEmpty })

        harness.dictation.tap()
        try await until { harness.dictation.phase == .listening }
        harness.dictation.tap()
        try await until { harness.dictation.phase == .rest && harness.dictation.landed?.words == "host final text" }
        let afterHost: RoutingSpy = harness.spy.withLock { state in state }
        #expect(afterHost.hostBeginCalls == 1 && afterHost.hostWordsCalls == [harness.oggAudio])
        #expect(afterHost.appleBeginCalls == 1 && afterHost.appleWordsCalls == [harness.pcmAudio])
    }

    @MainActor
    @Test
    internal func queuedRetryFollowedImmediatelyByRerouteNeverInvokesReplacementDestination() async throws {
        let harness: Harness = try Harness.make()
        defer { harness.cleanUp() }

        harness.route(for: harness.pairingA)
        harness.dictation.tap()
        try await until { harness.dictation.phase == .listening }
        harness.dictation.tap()
        try await until {
            harness.dictation.phase == .rest && harness.dictation.problem == .localUnavailable(harness.pcmAudio)
        }

        // Queue a local retry and immediately reroute to Host on the same MainActor turn before yielding.
        harness.spy.withLock { state in state.nextHostResult = .success("host should never see pcm") }
        harness.dictation.fix { _ = () }
        harness.dictation.route(to: .pairedHost, apple: harness.apple, host: harness.host)

        await Task.yield()
        await Task.yield()
        try await Task.sleep(for: .milliseconds(20))

        #expect(harness.dictation.phase == .rest)
        #expect(harness.dictation.landed == nil)
        let afterCancel: RoutingSpy = harness.spy.withLock { state in state }
        #expect(afterCancel.hostWordsCalls.isEmpty, "cancelled local retry must never invoke Host closure")
        #expect(afterCancel.appleWordsCalls == [harness.pcmAudio])
    }
}
