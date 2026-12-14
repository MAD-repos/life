import LifeTransport
import DeviceCheck
import Foundation

extension LifeStore {
    /// The pairings whose Mac has its web address: never asked again.
    private static let webAddressDone = "webAddressDone"
    /// Per-pairing timestamp of when Apple App Attest was last called, so re-pairing to a second Mac is not blocked.
    private static let webAddressTried = "webAddressTried"
    /// Pairings currently running `proveWebAddress()` so `pair()` and foreground opens never overlap.
    private static var webAddressProofInFlight: Set<String> = []
    private static let attestationCooldownSeconds: TimeInterval = 86_400

    /// Proves this install to the paired Mac with App Attest, so it gets its web address (`WebAddressProof`). Silent:
    /// checks the Mac on open to learn `.done` promptly, guards against `pair()`/foreground overlap, and caps Apple
    /// attestation calls to once per day per pairing.
    func proveWebAddress() async {
        let service = DCAppAttestService.shared
        guard let life = pairedLife, service.isSupported else { return }
        let pairing = "\(life.origin.absoluteString) \(life.clientID ?? "")"
        let defaults = UserDefaults.standard
        let done: [String] = defaults.stringArray(forKey: Self.webAddressDone) ?? []
        guard !done.contains(pairing), !Self.webAddressProofInFlight.contains(pairing) else { return }
        Self.webAddressProofInFlight.insert(pairing)
        defer { Self.webAddressProofInFlight.remove(pairing) }

        var answer: WebAddressProof.Answer? = try? await api.webAddressProof(nil, for: life.target)
        var triedByPairing: [String: Date] =
            defaults.dictionary(forKey: Self.webAddressTried) as? [String: Date] ?? [:]
        let lastTried: Date = triedByPairing[pairing] ?? .distantPast
        let now: Date = .now
        if case .prove(let asked) = answer, let hash = asked.clientDataHash,
            now.timeIntervalSince(lastTried) > Self.attestationCooldownSeconds
        {
            // Before Apple is asked: a failed key or attestation waits a day for this pairing too.
            triedByPairing[pairing] = now
            defaults.set(triedByPairing, forKey: Self.webAddressTried)
            if let keyId = try? await service.generateKey(),
                let attestation = try? await service.attestKey(keyId, clientDataHash: hash)
            {
                let proof = WebAddressProof.Proof(
                    attestation: attestation, keyId: keyId, challenge: asked.challenge)
                answer = try? await api.webAddressProof(proof, for: life.target)
            }
        }
        guard answer == .done else { return }
        defaults.set(done + [pairing], forKey: Self.webAddressDone)
    }
}
