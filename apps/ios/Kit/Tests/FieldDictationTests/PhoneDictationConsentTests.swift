import Foundation
@testable import FieldDictation
import LifeWire
import Testing

@Suite
internal struct PhoneDictationConsentTests {
    @MainActor
    @Test
    internal func voiceOnlyRepairRefusesSilentHostTransferAcrossSettingsRefresh() async throws {
        let harness: PhoneDictationRoutingTests.Harness = try PhoneDictationRoutingTests.Harness.make()
        defer { harness.cleanUp() }
        var coordinator: PhoneSettingsCoordinator = harness.makeCoordinator()

        // 1. Life A + Voice A paired, Host enabled.
        _ = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .pairedHost),
            for: harness.pairingA, coordinator: &coordinator, in: harness.suite)
        #expect(PhoneDictationMode.kept(for: harness.pairingA, in: harness.suite) == .pairedHost)

        // 2. Pair Voice B alone (SyncStore + PairingCard) while Life A stays paired.
        PhoneDictationMode.noteVoiceServerChanged(in: harness.suite)
        PhoneDictationMode.requireFreshConsent(
            forLifeOrigin: "https://host-a.example", lifeClientID: "client-a", in: harness.suite)

        // 3. Life A refreshes settings and still returns Host -> must NOT transfer consent to Voice B.
        let refresh: PhoneDictationMode.ReadOutcome = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .pairedHost),
            for: harness.voiceOnlyB, coordinator: &coordinator, in: harness.suite)
        #expect(refresh.shouldResetHostOnLife)
        #expect(PhoneDictationMode.kept(for: harness.voiceOnlyB, in: harness.suite) == .appleOnDevice)

        harness.spy.withLock { state in state.nextAppleResult = .success("apple on voice b") }
        harness.route(for: harness.voiceOnlyB)
        harness.dictation.tap()
        try await until { harness.dictation.phase == .listening }
        harness.dictation.tap()
        try await until { harness.dictation.phase == .rest && harness.dictation.landed?.words == "apple on voice b" }
        let afterSwap: PhoneDictationRoutingTests.RoutingSpy = harness.spy.withLock { state in state }
        #expect(afterSwap.appleBeginCalls == 1 && afterSwap.appleWordsCalls == [harness.pcmAudio])
        #expect(afterSwap.hostBeginCalls == 0 && afterSwap.hostWordsCalls.isEmpty)

        // 4. After Life A resets to Apple and the user explicitly opts Voice B into Host, Host activates.
        let reset: PhoneDictationMode.ReadOutcome = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .appleOnDevice),
            for: harness.voiceOnlyB, coordinator: &coordinator, in: harness.suite)
        #expect(!reset.shouldResetHostOnLife)
        let freshConsent: PhoneDictationMode.ReadOutcome = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .pairedHost),
            for: harness.voiceOnlyB, coordinator: &coordinator, in: harness.suite)
        #expect(!freshConsent.shouldResetHostOnLife)
        #expect(PhoneDictationMode.kept(for: harness.voiceOnlyB, in: harness.suite) == .pairedHost)
    }

    @MainActor
    @Test
    internal func voiceSwapDefenseInDepthAndUnpairedRefreshPreserveAwaitingConsent() throws {
        let harness: PhoneDictationRoutingTests.Harness = try PhoneDictationRoutingTests.Harness.make()
        defer { harness.cleanUp() }
        var coordinator: PhoneSettingsCoordinator = harness.makeCoordinator()

        _ = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .pairedHost),
            for: harness.pairingA, coordinator: &coordinator, in: harness.suite)

        // Even without `noteVoiceServerChanged`, a refresh for a new Voice server under the same Life blocks transfer.
        let directSwap: PhoneDictationMode.ReadOutcome = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .pairedHost),
            for: harness.voiceOnlyB, coordinator: &coordinator, in: harness.suite)
        #expect(directSwap.shouldResetHostOnLife)
        #expect(PhoneDictationMode.kept(for: harness.voiceOnlyB, in: harness.suite) == .appleOnDevice)

        // Reset, re-enable Host on A, forget Voice A, receive an unpaired refresh, then pair Voice B -> still blocked.
        _ = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .appleOnDevice),
            for: harness.pairingA, coordinator: &coordinator, in: harness.suite)
        _ = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .pairedHost),
            for: harness.pairingA, coordinator: &coordinator, in: harness.suite)
        PhoneDictationMode.noteVoiceServerChanged(in: harness.suite)
        _ = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .pairedHost),
            for: nil, coordinator: &coordinator, in: harness.suite)
        let afterUnpaired: PhoneDictationMode.ReadOutcome = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .pairedHost),
            for: harness.voiceOnlyB, coordinator: &coordinator, in: harness.suite)
        #expect(afterUnpaired.shouldResetHostOnLife)
        #expect(PhoneDictationMode.kept(for: harness.voiceOnlyB, in: harness.suite) == .appleOnDevice)
    }

    @MainActor
    @Test
    internal func switchingBackToAppleRevokesHostImmediatelyDuringPendingAndFailedUploads() async throws {
        let harness: PhoneDictationRoutingTests.Harness = try PhoneDictationRoutingTests.Harness.make()
        defer { harness.cleanUp() }
        var coordinator: PhoneSettingsCoordinator = harness.makeCoordinator()

        // Enable Host on pairing A and confirm Host receives audio.
        _ = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .pairedHost),
            for: harness.pairingA, coordinator: &coordinator, in: harness.suite)
        harness.route(for: harness.pairingA)
        harness.dictation.tap()
        try await until { harness.dictation.phase == .listening }
        harness.dictation.tap()
        try await until {
            harness.dictation.phase == .rest && harness.dictation.problem == .notReached(harness.oggAudio)
        }
        #expect(harness.spy.withLock { state in state.hostWordsCalls == [harness.oggAudio] })

        // Start unrelated `noPendant` upload: coordinator defers carry-out, yet Apple revocation takes effect at once.
        #expect(coordinator.beginNoPendant(true) == true)
        let duringUpload: PhoneDictationMode.ReadOutcome = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .appleOnDevice),
            for: harness.pairingA, coordinator: &coordinator, in: harness.suite)
        #expect(duringUpload.action == .none)
        #expect(PhoneDictationMode.kept(for: harness.pairingA, in: harness.suite) == .appleOnDevice)

        // Re-routing drops retained Host retry audio and routes new runs exclusively to Apple.
        harness.spy.withLock { state in state.nextAppleResult = .success("revoked while uploading") }
        harness.route(for: harness.pairingA)
        #expect(harness.dictation.problem == nil)
        harness.dictation.fix { _ = () }
        harness.dictation.tap()
        try await until { harness.dictation.phase == .listening }
        harness.dictation.tap()
        try await until {
            harness.dictation.phase == .rest && harness.dictation.landed?.words == "revoked while uploading"
        }

        // Offline failure of `noPendant` upload leaves Apple active; zero extra Host uploads.
        #expect(coordinator.finishNoPendant(accepted: false) == .none)
        #expect(PhoneDictationMode.kept(for: harness.pairingA, in: harness.suite) == .appleOnDevice)
        let afterOffline: PhoneDictationRoutingTests.RoutingSpy = harness.spy.withLock { state in state }
        #expect(afterOffline.appleBeginCalls == 1 && afterOffline.appleWordsCalls == [harness.pcmAudio])
        #expect(afterOffline.hostBeginCalls == 1 && afterOffline.hostWordsCalls == [harness.oggAudio])
    }

    @Test
    internal func switchingBackToAppleRevokesHostDuringPendingAndFailedFirstMoveUpload() throws {
        let suiteName: String = "phoneDictationFirstMove-\(UUID().uuidString)"
        let suite: UserDefaults = try #require(UserDefaults(suiteName: suiteName))
        defer { suite.removePersistentDomain(forName: suiteName) }
        let pairingA: PhoneDictationMode.Pairing = try #require(
            PhoneDictationMode.Pairing(
                lifeOrigin: "https://host-a.example", lifeClientID: "client-a",
                voiceServerID: "https://voice-a.example"))
        var coordinator: PhoneSettingsCoordinator = .init(movedKeys: [], noPendantUnsent: false)

        let firstRead: PhoneDictationMode.ReadOutcome = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .pairedHost),
            for: pairingA, coordinator: &coordinator, in: suite)
        if case .uploadFirstMove = firstRead.action { _ = () } else { Issue.record("expected uploadFirstMove") }
        #expect(PhoneDictationMode.kept(for: pairingA, in: suite) == .pairedHost)

        let revokeRead: PhoneDictationMode.ReadOutcome = PhoneDictationMode.applyRead(
            holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .appleOnDevice),
            for: pairingA, coordinator: &coordinator, in: suite)
        #expect(revokeRead.action == .none)
        #expect(PhoneDictationMode.kept(for: pairingA, in: suite) == .appleOnDevice)
        #expect(coordinator.finishFirstMove(accepted: false) == .none)
        #expect(PhoneDictationMode.kept(for: pairingA, in: suite) == .appleOnDevice)
    }
}
