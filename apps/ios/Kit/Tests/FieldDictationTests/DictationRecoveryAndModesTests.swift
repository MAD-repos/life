import Foundation
@testable import FieldDictation
import LifeWire
@testable import ServerAPI
import Testing

@Test func remoteModeConsentIsPairingScopedAndRevokedWhenNarrowedToHostOrApple() throws {
    let suite = "PhoneDictationModeRemote.\(UUID().uuidString)"
    let defaults = try #require(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }

    let pairA = try #require(
        PhoneDictationMode.Pairing(lifeOrigin: "https://a.test", lifeClientID: "c1", voiceServerID: "v1"))
    let pairB = try #require(
        PhoneDictationMode.Pairing(lifeOrigin: "https://a.test", lifeClientID: "c1", voiceServerID: "v2"))

    var coordinator = PhoneSettingsCoordinator(movedKeys: Set(PhoneSettingValues.keys), noPendantUnsent: false)
    let first = PhoneDictationMode.applyRead(
        holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .remote), for: pairA,
        coordinator: &coordinator, in: defaults)
    #expect(!first.shouldResetHostOnLife)
    #expect(PhoneDictationMode.kept(for: pairA, in: defaults) == .remote)
    #expect(PhoneDictationMode.kept(for: pairB, in: defaults) == .appleOnDevice)

    // Narrowing remote -> host blocks stale read_settings returning remote.
    PhoneDictationMode.applyOwnerSelection(
        settingKey: PhoneDictationMode.settingKey, value: .string("host"),
        lifeOrigin: "https://a.test", lifeClientID: "c1", in: defaults)
    #expect(PhoneDictationMode.kept(for: pairA, in: defaults) == .pairedHost)
    let staleRemote = PhoneDictationMode.applyRead(
        holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .remote), for: pairA,
        coordinator: &coordinator, in: defaults)
    #expect(!staleRemote.shouldResetHostOnLife)
    #expect(PhoneDictationMode.kept(for: pairA, in: defaults) == .pairedHost)

    // Voice server swap revokes consent and asks Life to reset.
    PhoneDictationMode.noteVoiceServerChanged(in: defaults)
    let afterSwap = PhoneDictationMode.applyRead(
        holdsPhoneSettings: true, phone: PhoneSettingValues(dictation: .remote), for: pairB,
        coordinator: &coordinator, in: defaults)
    #expect(afterSwap.shouldResetHostOnLife)
    #expect(PhoneDictationMode.kept(for: pairB, in: defaults) == .appleOnDevice)
}

@MainActor @Test func recoveryStorePreservesAudioAcrossFailuresSuspendAndRestartUntilConfirmedLandOrDiscard()
    async throws
{
    let dir = FileManager.default.temporaryDirectory.appending(path: "dictation-recovery-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = DictationRecoveryStore(directory: dir)
    let (entry, pcmURL) = try store.begin(mode: .pairedHost, target: "composer", pairingScope: "scope")
    let pcm = Data([10, 20, 30, 40])
    try pcm.write(to: pcmURL)

    // Failure keeps audio on disk and offers Try again.
    let run = Dictation(
        begin: { _ in
            DictationRun(level: { 0.2 }, recoveryID: entry.id, finish: { Data([9, 9]) })
        },
        words: { _ in "" },
        refused: { false })
    run.target = .composer
    run.recoveryStore = store
    run.start()
    try await until { run.phase == .listening }
    run.pause()
    try await until { run.phase == .rest }
    #expect(run.problem == .notWrittenRetry(Data([9, 9])))
    #expect(store.latestPending(forTarget: "composer")?.id == entry.id)

    // Suspend (navigation / routing change) never deletes the recovery file.
    run.suspend()
    #expect(store.latestPending(forTarget: "composer")?.id == entry.id)

    // Simulate relaunch with a fresh Dictation instance restoring the pending recovery file without auto-uploading.
    let relaunched = Dictation(
        begin: { _ in throw Dictation.StartFailure.notStarted },
        words: { _ in "recovered prompt" },
        refused: { false })
    relaunched.target = .composer
    relaunched.recoveryStore = store
    relaunched.prepareRecoveredAudio = { $0 }
    let pending = try #require(store.latestPending(forTarget: "composer"))
    relaunched.restorePendingRecovery(id: pending.id, pcm: try store.loadPCM(id: pending.id))
    #expect(relaunched.problem == .notWrittenRetry(pcm))
    #expect(relaunched.landed == nil)

    // Explicit Try again succeeds, and recovery file stays until confirmLanded is called.
    relaunched.fix(openSettings: {})
    try await until { relaunched.landed != nil }
    #expect(relaunched.landed?.words == "recovered prompt")
    #expect(store.latestPending(forTarget: "composer")?.id == entry.id)
    relaunched.confirmLanded(relaunched.landed?.recoveryID)
    #expect(store.latestPending(forTarget: "composer") == nil)

    // Explicit cancel deletes a pending recording.
    let (second, secondURL) = try store.begin(mode: .remote, target: "composer", pairingScope: "scope")
    try pcm.write(to: secondURL)
    relaunched.restorePendingRecovery(id: second.id, pcm: pcm)
    relaunched.cancel()
    #expect(store.latestPending(forTarget: "composer") == nil)
}

@Test func recoveryStoreIsolatesByChatModeAndPairingScope() throws {
    let dir = FileManager.default.temporaryDirectory.appending(path: "dictation-isolation-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = DictationRecoveryStore(directory: dir)
    let pcm = Data([1, 2, 3, 4])

    // Chat A recording recorded on Apple never appears in Chat B or under Host/Remote.
    let (chatA, urlA) = try store.begin(mode: .appleOnDevice, target: "composer:chatA", pairingScope: "pair1")
    try pcm.write(to: urlA)
    #expect(
        store.latestPending(forTarget: "composer:chatB", matchingMode: .appleOnDevice, pairingScope: "pair1") == nil)
    #expect(store.latestPending(forTarget: "composer:chatA", matchingMode: .pairedHost, pairingScope: "pair1") == nil)
    #expect(store.latestPending(forTarget: "composer:chatA", matchingMode: .remote, pairingScope: "pair1") == nil)
    #expect(
        store.latestPending(forTarget: "composer:chatA", matchingMode: .appleOnDevice, pairingScope: "pair1")?.id
            == chatA.id)

    // Host recording bound to pair1 never appears under pair2.
    let (hostA, urlH) = try store.begin(mode: .pairedHost, target: "composer:ask", pairingScope: "pair1")
    try pcm.write(to: urlH)
    #expect(store.latestPending(forTarget: "composer:ask", matchingMode: .pairedHost, pairingScope: "pair2") == nil)
    #expect(
        store.latestPending(forTarget: "composer:ask", matchingMode: .pairedHost, pairingScope: "pair1")?.id == hostA.id
    )
}

@MainActor @Test func suspendClearsProblemWithoutDeletingSavedAudioAndEmptyFieldLandLeavesDirectoryEmpty()
    async throws
{
    let dir = FileManager.default.temporaryDirectory.appending(path: "dictation-empty-field-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: dir) }
    let store = DictationRecoveryStore(directory: dir)
    let pcm = Data([10, 20, 30, 40])
    let noopBegin: Dictation.Begin = { _ in DictationRun(level: { 0 }, finish: { Data() }) }

    // 1. Composer failure followed by navigation/chat switch clears the visible problem but keeps saved audio on disk.
    let (entry, url) = try store.begin(mode: .appleOnDevice, target: "composer:chat:whatsapp|alice", pairingScope: nil)
    try pcm.write(to: url)
    let composer = Dictation(begin: noopBegin, words: { _ in "" }, refused: { false })
    composer.recoveryStore = store
    composer.restorePendingRecovery(id: entry.id, pcm: pcm)
    #expect(composer.problem?.hasSavedAudio == true)
    composer.suspend(clearProblem: true)
    #expect(composer.problem == nil)
    #expect(
        store.latestPending(
            forTarget: "composer:chat:whatsapp|alice", matchingMode: .appleOnDevice, pairingScope: nil)?.id == entry.id)

    // 2. Confirming an empty field land cleans up any recovery entry so nothing orphans on disk.
    let (fieldEntry, fieldURL) = try store.begin(mode: .appleOnDevice, target: "field", pairingScope: nil)
    try pcm.write(to: fieldURL)
    let field = Dictation(begin: noopBegin, words: { _ in "" }, refused: { false })
    field.recoveryStore = store
    field.confirmLanded(fieldEntry.id)
    #expect(store.pending(forTarget: "field").isEmpty)
}

@Test func liveWordMergeKeepsExistingTimestampsAndSweepsNewWordsLeftToRight() {
    let t0 = Date(timeIntervalSince1970: 1000)
    let first = LiveWord.merged([], with: "hello world", at: t0)
    #expect(first.map(\.text) == ["hello", "world"])
    #expect(first[0].at == t0)
    #expect(first[1].at == t0.addingTimeInterval(LiveWord.stagger))

    let t1 = t0.addingTimeInterval(0.5)
    let revised = LiveWord.merged(first, with: "hello brave new world", at: t1)
    #expect(revised[0].at == t0)
    #expect(revised[1].at == first[1].at)
    #expect(revised[2].at == t1)
    #expect(revised[3].at == t1.addingTimeInterval(LiveWord.stagger))

    let appended = LiveWord.appended(first, chunk: "more words", at: t1)
    #expect(appended.map(\.text) == ["hello", "world", "more", "words"])
    #expect(appended[2].at == t1)

    // Left-to-right glyph opacity: glyph 0 leads glyph 3.
    let sampleTime = t0.addingTimeInterval(0.05)
    #expect(
        LiveWord.opacity(of: first[0], glyph: 0, at: sampleTime)
            > LiveWord.opacity(of: first[0], glyph: 3, at: sampleTime))
    #expect(LiveWord.opacity(of: first[0], glyph: 4, at: LiveWord.settledAt(first)) == 1)
}
